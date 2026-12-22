import { create } from 'zustand';
import { note, setStateProvider } from '../lib/diagnostics';
import type { RadioStation, Track, UserPrefs } from '@tidepool/shared';
import { artistNames, imageUrl } from '@tidepool/shared';
import { load, save } from '../lib/storage';
import { nd, ndWrite, similarSongs, songsToTracks, streamUrl, type NdSong } from '../lib/subsonic';
import { forgetBookmark, resumePoint, saveBookmark, isLongTrack } from '../lib/bookmarks';
import { toast } from './toast';
import { connectSongsAhead, localCopy, localCover, songsAhead, wantAhead } from '../lib/songsAhead';

/**
 * Two audio elements: the one playing, and a spare that loads the next song near the end of
 * this one, so the next song starts the moment this one ends (gapless). On iOS a media element
 * only plays from a tap, so play() is always called synchronously inside the click handler and
 * the spare is unlocked in the same tap; the stream URL is our own same-origin endpoint.
 *
 * Songs from the Navidrome library (track.nd) stream in full through /api/subsonic/stream.
 * Tidal songs that are already in the library do too; everything else plays Tidal's preview.
 */
let audio: HTMLAudioElement | null = null;
let spare: HTMLAudioElement | null = null;
let lastTick = 0;

/* ------------------------------------------------------------------ casting */

/**
 * Something else is playing the queue: a speaker Tidepool drives (UPnP/DLNA) or a Chromecast.
 * The queue still lives here; the remote plays it and reports back through `remoteUpdate`.
 */
export interface Remote {
  kind: 'upnp' | 'chromecast';
  id: string;
  name: string;
  /** Take over: play `queue` from `index` at `position`. */
  load: (queue: Track[], index: number, position: number) => Promise<void>;
  /** The queue changed around the current song (added, removed, reordered). */
  syncQueue: (queue: Track[], index: number) => void;
  playIndex: (index: number) => void;
  resume: () => void;
  pause: () => void;
  seek: (sec: number) => void;
  /** 0–1 */
  setVolume: (v: number) => void;
  /** Stop playing there and let go. */
  disconnect: () => void;
}

let remote: Remote | null = null;
export const currentRemote = () => remote;

/** Songs a remote can play (they come from Navidrome; Tidal previews stay on this device). */
export const castable = (t: Track) => !!navidromeSongId(t);

type Quality = UserPrefs['streamQuality'];
const playback = { quality: 'original' as Quality, cellular: '192' as Quality, replayGain: 'off' as UserPrefs['replayGain'], scrobble: true, gapless: true, autoplay: true };

/** Called when the signed-in person's preferences load or change. */
export function setPlaybackPrefs(p: Pick<UserPrefs, 'streamQuality' | 'streamQualityCellular' | 'replayGain' | 'scrobble' | 'gapless' | 'autoplay'>): void {
  playback.autoplay = p.autoplay ?? true;
  playback.quality = p.streamQuality;
  playback.cellular = p.streamQualityCellular;
  playback.replayGain = p.replayGain;
  playback.scrobble = p.scrobble;
  playback.gapless = p.gapless;
  if (!p.gapless) clearSpare();
  applyVolume();
}

/** The quality songs stream at right now (Wi-Fi or mobile data setting). */
export function currentStreamQuality(): Quality {
  return onCellular() ? playback.cellular : playback.quality;
}

/** The ReplayGain mode in use. */
export const replayGainMode = () => playback.replayGain;

function onCellular(): boolean {
  const c = (navigator as Navigator & { connection?: { type?: string } }).connection;
  return c?.type === 'cellular';
}

/** The Navidrome song behind a track, if there is one. */
export function navidromeSongId(t: Track): string | null {
  if (t.nd) return t.nd.songId;
  if (t.lib?.state === 'full' && t.lib.navidromeId) return t.lib.navidromeId;
  return null;
}

/* ------------------------------------------------------------------ internet radio */

export const isRadio = (t: Track | null | undefined): boolean => !!t && t.id.startsWith('radio:');

/** A station as something the player can play: a live stream with no length. */
export function radioTrack(s: RadioStation): Track {
  return {
    id: `radio:${s.id}`,
    title: s.name,
    duration: 0,
    explicit: false,
    artists: [{ id: '', name: [s.country, ...s.tags.slice(0, 2)].filter(Boolean).join(' · ') || 'Internet radio' }],
    album: { id: '', title: 'Internet radio', cover: `radio:${s.id}` },
    quality: null,
    streamable: true,
  };
}

function srcFor(t: Track): string {
  if (isRadio(t)) return `/api/radio/${encodeURIComponent(t.id.slice(6))}/stream`;
  const songId = navidromeSongId(t);
  if (songId) return streamUrl(songId, onCellular() ? playback.cellular : playback.quality);
  return `/api/preview/play/${encodeURIComponent(t.id)}`;
}

/** What the audio element gets: the copy on this device when the song was fetched ahead, else the stream. */
function sourceFor(t: Track): string {
  const src = srcFor(t);
  // An AirPlay receiver may fetch the address itself, and it can't reach a copy in this browser.
  return (!airplayOn && localCopy(src)) || src;
}

/* ------------------------------------------------------------------ scrobbling */

let scrobbled = false;
let nowPlayingSent = false;

function scrobbleNow(t: Track, submission: boolean): void {
  const id = navidromeSongId(t);
  if (!id || !playback.scrobble) return;
  void ndWrite('scrobble', { id, submission, time: submission ? Date.now() : undefined }).catch(() => {});
}

/* ------------------------------------------------------------------ volume + ReplayGain */

function gainFactor(t: Track | null): number {
  const m = t?.nd;
  if (!m || playback.replayGain === 'off') return 1;
  const gain = playback.replayGain === 'album' ? (m.albumGain ?? m.trackGain) : (m.trackGain ?? m.albumGain);
  if (gain === undefined) return 1;
  const peak = playback.replayGain === 'album' ? (m.albumPeak ?? m.trackPeak) : (m.trackPeak ?? m.albumPeak);
  let f = Math.pow(10, gain / 20);
  if (peak && peak > 0) f = Math.min(f, 1 / peak);
  return f;
}

function applyVolume(): void {
  if (!audio) return;
  const s = usePlayer.getState();
  // iOS ignores element volume (the hardware buttons own it), so this only matters on desktop and Android.
  audio.volume = s.muted ? 0 : Math.max(0, Math.min(1, s.volume * gainFactor(s.current)));
}

/* ------------------------------------------------------------------ the element */

/*
 * iOS only lets a media element start from a tap. When a tap has to fetch songs first (an album's
 * play button on a grid), the element is "primed" with a moment of silence inside the tap, and the
 * real song starts once the fetch returns.
 */
let primed = false;
let silentUrl: string | null = null;

function silence(): string {
  if (silentUrl) return silentUrl;
  const rate = 8000;
  const samples = 800;
  const buf = new ArrayBuffer(44 + samples);
  const v = new DataView(buf);
  const w = (o: number, str: string) => [...str].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  w(0, 'RIFF');
  v.setUint32(4, 36 + samples, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  w(36, 'data');
  v.setUint32(40, samples, true);
  for (let i = 0; i < samples; i++) v.setUint8(44 + i, 128);
  silentUrl = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  return silentUrl;
}

const isSilent = () => !!audio && !!silentUrl && audio.src === silentUrl;

/** Call synchronously inside a tap that will start playback after an await. */
export function primeAudio(): void {
  if (primed) return;
  const a = el();
  if (a.getAttribute('src') && !isSilent()) return;
  a.src = silence();
  void a.play().catch(() => {});
  unlockSpare();
  primed = true;
}

/** Fetch songs, then play them. Prime first so iOS still counts it as the tap's playback. */
export async function playFrom(load: () => Promise<Track[]>, opts: { context?: string; shuffle?: boolean; start?: number } = {}): Promise<void> {
  primeAudio();
  const tracks = await load();
  if (!tracks.length) return;
  usePlayer.getState().playList(tracks, opts);
}

function el(): HTMLAudioElement {
  if (audio) return audio;
  audio = makeElement();
  spare = makeElement();
  return audio;
}

function makeElement(): HTMLAudioElement {
  const a = new Audio();
  a.preload = 'auto';
  a.setAttribute('playsinline', '');
  a.setAttribute('x-webkit-airplay', 'allow');
  a.addEventListener('webkitplaybacktargetavailabilitychanged', (ev) => {
    const available = (ev as Event & { availability?: string }).availability === 'available';
    if (usePlayer.getState().airplayAvailable !== available) usePlayer.setState({ airplayAvailable: available });
  });
  a.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', () => {
    if (a !== audio) return;
    airplayOn = !!(a as HTMLAudioElement & { webkitCurrentPlaybackTargetIsWireless?: boolean }).webkitCurrentPlaybackTargetIsWireless;
    usePlayer.setState({ airplayOn });
    if (airplayOn) {
      clearSpare();
      if (a.src.startsWith('blob:')) reloadCurrent(!a.paused);
    }
  });
  // Every handler only listens to the element that is playing right now; the spare stays quiet.
  const on = (type: string, fn: () => void) => a.addEventListener(type, () => a === audio && fn());
  on('timeupdate', () => {
    if (isSilent()) return;
    const s = usePlayer.getState();
    const position = a.currentTime;
    const duration = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : s.duration;
    gapless(position, duration);
    const now = performance.now();
    if (now - lastTick < 250) return;
    lastTick = now;
    usePlayer.setState({ position, duration });
    if (s.current && isLongTrack(s.current)) saveBookmark(s.current, position, duration);
    if (s.current && !scrobbled && duration > 30 && (position >= duration / 2 || position >= 240)) {
      scrobbled = true;
      scrobbleNow(s.current, true);
    }
    if (s.sleepAt && Date.now() >= s.sleepAt) {
      usePlayer.setState({ sleepAt: null });
      s.pause();
    }
    if ('mediaSession' in navigator && duration) {
      try {
        navigator.mediaSession.setPositionState({ duration, position: Math.min(position, duration), playbackRate: 1 });
      } catch {
        /* not supported */
      }
    }
    persistSoon();
  });
  on('playing', () => {
    if (isSilent()) return;
    clearStall();
    usePlayer.setState({ isPlaying: true, isLoading: false });
    const t = usePlayer.getState().current;
    if (t && !nowPlayingSent) {
      nowPlayingSent = true;
      scrobbleNow(t, false);
    }
  });
  on('pause', () => {
    if (isSilent()) return;
    cancelHandoff();
    clearStall();
    const cur = usePlayer.getState().current;
    if (cur && isLongTrack(cur)) saveBookmark(cur, a.currentTime, a.duration, true);
    usePlayer.setState({ isPlaying: false });
    persistSoon(0);
  });
  on('seeking', cancelHandoff);
  on('waiting', () => {
    if (isSilent()) return;
    usePlayer.setState({ isLoading: true });
    watchStall();
  });
  on('progress', () => stallTimer && watchStall());
  on('canplay', () => usePlayer.setState({ isLoading: false }));
  on('ended', () => {
    if (isSilent()) return;
    cancelHandoff();
    const s = usePlayer.getState();
    if (s.current && isLongTrack(s.current)) forgetBookmark(s.current);
    if (s.sleepAfterTrack) {
      usePlayer.setState({ sleepAfterTrack: false, isPlaying: false });
      return;
    }
    // The timed hand-off didn't happen (a background tab, say): the spare is still the fastest way on.
    if (handoff(true)) return;
    if (s.repeat === 'one') {
      a.currentTime = 0;
      scrobbled = false;
      nowPlayingSent = false;
      void a.play().catch(() => {});
      return;
    }
    s.next(true);
  });
  a.addEventListener('error', () => {
    if (a !== audio) {
      if (a.getAttribute('src') && !isSpareSilent()) spareKey = null;
      return;
    }
    const s = usePlayer.getState();
    if (s.current && a.getAttribute('src') && !isSilent()) {
      if (recover(a.error?.code)) return;
      note('playback', 'A song wouldn’t play', { song: s.current.id, title: s.current.title, code: a.error?.code ?? null, message: a.error?.message ?? null, src: (a.getAttribute('src') ?? '').split('?')[0] });
      usePlayer.setState({ isPlaying: false, isLoading: false, error: 'This song won’t play right now.' });
    }
  });
  return a;
}

/* ------------------------------------------------------------------ bad connections */

const STALL_MS = 10_000;
/** Tries in a row that didn't get the song at least a few seconds further. */
let recoveries = 0;
let recoveredAt = 0;
let recoverTimer: ReturnType<typeof setTimeout> | null = null;
let stallTimer: ReturnType<typeof setTimeout> | null = null;

function clearStall(): void {
  if (stallTimer) clearTimeout(stallTimer);
  stallTimer = null;
}

/** Playback ran dry. When nothing at all arrives for a while the connection is dead, not slow. */
function watchStall(): void {
  clearStall();
  stallTimer = setTimeout(() => {
    stallTimer = null;
    if (audio && !audio.paused && audio.readyState < 3) recover(MediaError.MEDIA_ERR_NETWORK);
  }, STALL_MS);
}

/** Load the song again (from this device, if it's here by now) and carry on where it was. */
function reloadCurrent(play: boolean): void {
  const a = audio;
  const s = usePlayer.getState();
  if (!a || !s.current || remote) return;
  const at = s.position;
  const src = sourceFor(s.current);
  a.addEventListener('loadedmetadata', () => at > 0.5 && a.getAttribute('src') === src && (a.currentTime = at), { once: true });
  a.src = src;
  if (play) {
    void a.play().catch(() => {});
    watchStall();
  }
}

/** The connection dropped mid-song: try again for a while before giving up. True while trying. */
function recover(code: number | undefined): boolean {
  const s = usePlayer.getState();
  if (!s.current || !navidromeSongId(s.current) || remote) return false;
  if (Math.abs(s.position - recoveredAt) > 5) recoveries = 0;
  recoveredAt = s.position;
  // "Not supported" is also what a failed first request looks like; two more tries tell them apart.
  if (code !== MediaError.MEDIA_ERR_NETWORK && navigator.onLine && recoveries >= 2) return false;
  if (recoveries >= 3) {
    // No use waiting in silence when the next song is already on this device.
    const up = upcoming();
    if (up && navidromeSongId(up.track) && localCopy(srcFor(up.track))) {
      toast.info('No signal. Playing the next song that’s ready.');
      s.next(true);
      return true;
    }
    if (recoveries >= 8) return false;
  }
  const key = queueKey(s.current);
  usePlayer.setState({ isLoading: true });
  const again = () => {
    if (recoverTimer) clearTimeout(recoverTimer);
    recoverTimer = null;
    window.removeEventListener('online', again);
    const cur = usePlayer.getState().current;
    if (audio && cur && queueKey(cur) === key && (audio.error || audio.readyState < 3)) reloadCurrent(true);
  };
  if (recoverTimer) clearTimeout(recoverTimer);
  recoverTimer = setTimeout(again, Math.min(10_000, 500 * 2 ** recoveries++));
  window.addEventListener('online', again);
  return true;
}

/** Whether the song playing can spare the connection: it always comes first. */
function connectionFree(): 'yes' | 'keep' | 'no' {
  const a = audio;
  if (!a || a.paused || a.src.startsWith('blob:')) return 'yes';
  let ahead = 0;
  for (let i = 0; i < a.buffered.length; i++) {
    if (a.buffered.start(i) > a.currentTime + 0.5 || a.buffered.end(i) < a.currentTime) continue;
    if (Number.isFinite(a.duration) && a.buffered.end(i) >= a.duration - 1) return 'yes';
    ahead = a.buffered.end(i) - a.currentTime;
  }
  // Browsers stop at their own limit, which for large files can be well under half a minute.
  if (ahead >= 30 || (ahead >= 8 && a.networkState === a.NETWORK_IDLE)) return 'yes';
  return ahead >= 8 ? 'keep' : 'no';
}

/** Tells the fetcher which songs come next. */
function planAhead(): void {
  const s = usePlayer.getState();
  const n = songsAhead();
  if (!s.current || remote || !n) return wantAhead([]);
  const song = (t: Track) => ({ url: srcFor(t), cover: t.album?.cover ?? null });
  const cur = navidromeSongId(s.current) ? song(s.current) : null;
  const rest = s.queue.slice(s.index + 1);
  if (s.repeat === 'all') rest.push(...s.queue.slice(0, s.index));
  wantAhead(rest.slice(0, n).filter((t) => navidromeSongId(t)).map(song), cur);
}

/* ------------------------------------------------------------------ gapless */

let airplayOn = false;

/** Safari: open the AirPlay picker for the playing element. */
export function showAirPlayPicker(): void {
  const a = el() as HTMLAudioElement & { webkitShowPlaybackTargetPicker?: () => void };
  a.webkitShowPlaybackTargetPicker?.();
}

/** Start loading the next song this many seconds before the current one ends. */
const PRELOAD_AHEAD = 30;
/** Hand over this early, to cover the time a started element takes to make sound. Learned as we go. */
let lead = 0.03;
let spareKey: string | null = null;
let spareUnlocked = false;
let handoffTimer: ReturnType<typeof setTimeout> | null = null;
let fineTimer: ReturnType<typeof setInterval> | null = null;

const isSpareSilent = () => !!spare && !!silentUrl && spare.src === silentUrl;

/** iOS only lets an element play after a tap has started it once. Call inside a tap. */
function unlockSpare(): void {
  if (spareUnlocked || !spare || spareKey) return;
  spareUnlocked = true;
  const sp = spare;
  sp.src = silence();
  void sp
    .play()
    .then(() => sp === spare && isSpareSilent() && sp.pause())
    .catch(() => (spareUnlocked = false));
}

/** What plays after the current song, if anything. */
function upcoming(): { track: Track; index: number } | null {
  const s = usePlayer.getState();
  if (!s.current || s.sleepAfterTrack || isRadio(s.current)) return null;
  if (s.repeat === 'one') return { track: s.current, index: s.index };
  const n = s.index + 1;
  if (n < s.queue.length) return { track: s.queue[n]!, index: n };
  if (s.repeat === 'all' && s.queue.length) return { track: s.queue[0]!, index: 0 };
  return null;
}

const keyFor = (t: Track) => `${queueKey(t)}|${srcFor(t)}`;

function clearSpare(): void {
  cancelHandoff();
  spareKey = null;
  if (spare && spare.getAttribute('src') && !isSpareSilent()) {
    spare.pause();
    spare.removeAttribute('src');
    spare.load();
  }
}

function cancelHandoff(): void {
  if (handoffTimer) clearTimeout(handoffTimer);
  if (fineTimer) clearInterval(fineTimer);
  handoffTimer = null;
  fineTimer = null;
}

/** Runs on every timeupdate: load the next song in the spare, then time the hand-over. */
function gapless(position: number, duration: number): void {
  // AirPlay follows one media element, so while it's on, songs change in that element.
  if (!playback.gapless || airplayOn || !spare || !audio || !duration || audio.paused) return;
  const remaining = duration - position;
  if (remaining > PRELOAD_AHEAD) return;
  const up = upcoming();
  if (!up) {
    if (spareKey) clearSpare();
    // Nothing left: line up similar songs now, so autoplay can still start without a gap.
    void extendWithSimilar();
    return;
  }
  const key = keyFor(up.track);
  if (spareKey !== key) {
    // The spare may still be playing out the last moment of the song before this one.
    if (!spare.paused && !spare.ended && !isSpareSilent()) return;
    cancelHandoff();
    spareKey = key;
    spare.src = sourceFor(up.track);
    spare.load();
  }
  // timeupdate only fires a few times a second, so the last stretch is timed more finely.
  if (remaining < 1.5 && !handoffTimer && !fineTimer) {
    handoffTimer = setTimeout(
      () => {
        handoffTimer = null;
        fineTimer = setInterval(() => {
          const a = audio;
          if (!a || a.paused) return cancelHandoff();
          const d = Number.isFinite(a.duration) ? a.duration : duration;
          if (d - a.currentTime <= lead) {
            cancelHandoff();
            handoff(false);
          }
        }, 4);
      },
      Math.max(0, (remaining - 0.35) * 1000),
    );
  }
}

/**
 * Start the spare (already holding the next song) and make it the playing element.
 * Returns false when the spare isn't ready, so the caller falls back to loading the next song.
 */
function handoff(afterEnd: boolean): boolean {
  if (!playback.gapless || airplayOn || !audio || !spare || !spareKey) return false;
  const up = upcoming();
  if (!up || spareKey !== keyFor(up.track)) return false;
  if (spare.readyState < 3) return false;
  const old = audio;
  const next = spare;
  audio = next;
  spare = old;
  spareKey = null;
  const asked = performance.now();
  const started = () => {
    next.removeEventListener('playing', started);
    // Learn how long this browser takes to start, so the next hand-over lands on time.
    const took = (performance.now() - asked) / 1000;
    if (!afterEnd && took < 0.3) lead = Math.min(0.12, Math.max(0.005, lead * 0.6 + took * 0.4));
  };
  next.addEventListener('playing', started);
  if (next.currentTime > 0) next.currentTime = 0;
  advanceTo(up.index);
  void next.play().catch(() => {
    // Not allowed to start this element (iOS in the background): load the song the old way.
    next.removeEventListener('playing', started);
    audio = old;
    spare = next;
    old.src = sourceFor(up.track);
    void old.play().catch(() => usePlayer.setState({ isPlaying: false, isLoading: false }));
  });
  return true;
}

/** The queue moved on by itself: update what's playing without touching the element. */
function advanceTo(index: number): void {
  const s = usePlayer.getState();
  const t = s.queue[index];
  if (!t) return;
  scrobbled = false;
  nowPlayingSent = false;
  usePlayer.setState({ current: t, index, position: 0, duration: t.duration, error: null, isLoading: false });
  applyVolume();
  mediaSession(t);
  persistSoon(0);
}

function mediaSession(t: Track): void {
  if (!('mediaSession' in navigator)) return;
  const art = localCover(t.album?.cover) ?? imageUrl(t.album?.cover, 640);
  navigator.mediaSession.metadata = new MediaMetadata({
    title: t.version ? `${t.title} (${t.version})` : t.title,
    artist: artistNames(t.artists),
    album: t.album?.title ?? '',
    artwork: art ? [{ src: art, sizes: '640x640', type: 'image/jpeg' }] : [],
  });
  const p = () => usePlayer.getState();
  navigator.mediaSession.setActionHandler('play', () => p().resume());
  navigator.mediaSession.setActionHandler('pause', () => p().pause());
  navigator.mediaSession.setActionHandler('nexttrack', () => p().next());
  navigator.mediaSession.setActionHandler('previoustrack', () => p().prev());
  try {
    navigator.mediaSession.setActionHandler('seekto', (d) => {
      if (d.seekTime !== undefined) p().seek(d.seekTime);
    });
    navigator.mediaSession.setActionHandler('seekbackward', (d) => p().seek(p().position - (d.seekOffset ?? 10)));
    navigator.mediaSession.setActionHandler('seekforward', (d) => p().seek(p().position + (d.seekOffset ?? 10)));
  } catch {
    /* not supported */
  }
}

/* ------------------------------------------------------------------ state */

export type Repeat = 'off' | 'all' | 'one';
export type SidePanel = 'queue' | 'lyrics' | 'about';

interface PlayOpts {
  queue?: Track[];
  context?: string;
  startAt?: number;
}

interface PlayerState {
  current: Track | null;
  queue: Track[];
  index: number;
  /** The queue in its original order while shuffle is on. */
  unshuffled: Track[] | null;
  context: string | null;
  isPlaying: boolean;
  isLoading: boolean;
  position: number;
  duration: number;
  error: string | null;
  expanded: boolean;
  repeat: Repeat;
  volume: number;
  muted: boolean;
  sleepAt: number | null;
  sleepAfterTrack: boolean;
  panel: SidePanel | null;
  /** What the full-screen player opens on (art, or a panel). */
  fullView: SidePanel | null;
  /** Where the music is playing when it isn't this device. */
  castTarget: { kind: Remote['kind']; id: string; name: string } | null;
  airplayAvailable: boolean;
  airplayOn: boolean;
  /** Where autoplay's similar songs start in the queue (null when there are none). */
  autoFrom: number | null;
  /** The queue was built by hand (Play next, Add to queue, dragging), so replacing it asks first. */
  queueEdited: boolean;
  /** A list waiting for "Replace your queue?" to be answered. */
  pendingReplace: { tracks: Track[]; opts: { start?: number; context?: string; shuffle?: boolean } } | null;

  play: (track: Track, opts?: PlayOpts) => void;
  /** Play a list from one song (or from the top), optionally shuffled. */
  playList: (tracks: Track[], opts?: { start?: number; context?: string; shuffle?: boolean; force?: boolean }) => void;
  toggle: (track?: Track, opts?: PlayOpts) => void;
  pause: () => void;
  resume: () => void;
  next: (auto?: boolean) => void;
  prev: () => void;
  seek: (sec: number) => void;
  jump: (index: number) => void;
  playNext: (tracks: Track[]) => void;
  addToQueue: (tracks: Track[]) => void;
  removeAt: (index: number) => void;
  move: (from: number, to: number) => void;
  clearUpcoming: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  setSleep: (minutes: number | 'track' | null) => void;
  stop: () => void;
  setExpanded: (v: boolean, view?: SidePanel | null) => void;
  setPanel: (p: SidePanel | null) => void;
}

/** "Start at the good part": skip into the song a bit when previewing. */
export function goodPart(t: Track): number {
  if (!t.duration || t.duration < 90) return 0;
  return Math.min(60, Math.max(20, Math.round(t.duration * 0.3)));
}

function shuffled<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Each queue entry gets its own key so the same song can be queued twice. */
let seq = 0;
const keyed = (t: Track): Track => ({ ...t, qk: `${t.id}#${++seq}` }) as Track;
export const queueKey = (t: Track) => (t as Track & { qk?: string }).qk ?? t.id;

interface Saved {
  queue: Track[];
  index: number;
  position: number;
  context: string | null;
  repeat: Repeat;
  volume: number;
  panel: SidePanel | null;
}

const saved = load<Partial<Saved>>('player', {});
const restoredQueue = (saved.queue ?? []).slice(0, 1000).map(keyed);
const restoredIndex = Math.min(Math.max(0, saved.index ?? 0), Math.max(0, restoredQueue.length - 1));

export const usePlayer = create<PlayerState>((set, get) => ({
  current: restoredQueue[restoredIndex] ?? null,
  queue: restoredQueue,
  index: restoredIndex,
  unshuffled: null,
  context: saved.context ?? null,
  isPlaying: false,
  isLoading: false,
  position: saved.position ?? 0,
  duration: restoredQueue[restoredIndex]?.duration ?? 0,
  error: null,
  expanded: false,
  repeat: saved.repeat ?? 'off',
  volume: saved.volume ?? 1,
  muted: false,
  sleepAt: null,
  sleepAfterTrack: false,
  panel: saved.panel === undefined ? 'queue' : saved.panel,
  fullView: null,
  castTarget: null,
  airplayAvailable: false,
  airplayOn: false,
  autoFrom: null,
  queueEdited: false,
  pendingReplace: null,

  play: (track, opts = {}) => {
    const a = el();
    const s = get();
    let queue = s.queue;
    let index = s.queue.findIndex((t) => queueKey(t) === queueKey(track));
    if (opts.queue && opts.queue.length) {
      // Songs Tidal won't stream are left out, so a list of previews plays straight through.
      const list = opts.queue.filter((t) => t.streamable !== false || t.id === track.id);
      queue = list.map(keyed);
      index = Math.max(0, list.findIndex((t) => t.id === track.id));
      set({ unshuffled: null, autoFrom: null, queueEdited: false });
    } else if (index < 0) {
      queue = [keyed(track)];
      index = 0;
      set({ unshuffled: null, autoFrom: null, queueEdited: false });
    }
    const t = queue[index]!;
    const startAt = opts.startAt ?? 0;
    if (remote) {
      set({ current: t, queue, index, context: opts.context ?? s.context ?? null, isLoading: true, position: startAt, duration: t.duration, error: null });
      void remote.load(queue, index, startAt);
      persistSoon(0);
      return;
    }
    cancelHandoff();
    unlockSpare();
    recoveries = 0;
    a.src = sourceFor(t);
    if (startAt) {
      const onMeta = () => {
        try {
          a.currentTime = startAt;
        } catch {
          /* ignore */
        }
        a.removeEventListener('loadedmetadata', onMeta);
      };
      a.addEventListener('loadedmetadata', onMeta);
    }
    scrobbled = false;
    nowPlayingSent = false;
    set({ current: t, queue, index, context: opts.context ?? s.context ?? null, isLoading: true, position: startAt, duration: t.duration, error: null });
    applyVolume();
    void a.play().then(() => (primed = true)).catch(() => set({ isPlaying: false, isLoading: false }));
    mediaSession(t);
    persistSoon(0);
    // Long tracks (mixes, live sets, audiobooks) pick up where you left off.
    if (!startAt && isLongTrack(t)) {
      void resumePoint(t).then((at) => {
        const cur = get().current;
        if (!at || !cur || queueKey(cur) !== queueKey(t) || el().currentTime > 5) return;
        get().seek(at);
        toast.info(`Picked up where you left off (${fmtTime(at)})`);
      });
    }
  },

  playList: (tracks, opts = {}) => {
    if (!tracks.length) return;
    const now = get();
    if (!opts.force && now.queueEdited && now.queue.length - now.index - 1 >= 3 && warnOnReplace()) {
      set({ pendingReplace: { tracks, opts } });
      return;
    }
    set({ pendingReplace: null, autoFrom: null, queueEdited: false });
    let list = tracks.map(keyed);
    let start = Math.max(0, Math.min(opts.start ?? 0, list.length - 1));
    let unshuffled: Track[] | null = null;
    if (opts.shuffle) {
      unshuffled = list;
      list = shuffled(list);
      start = 0;
    }
    set({ queue: list, unshuffled });
    get().play(list[start]!, { context: opts.context });
    set({ context: opts.context ?? null });
  },

  toggle: (track, opts) => {
    const s = get();
    if (track && s.current?.id !== track.id) return s.play(track, opts);
    if (!s.current) return;
    if (s.isPlaying) s.pause();
    else s.resume();
  },

  pause: () => {
    if (remote) {
      remote.pause();
      set({ isPlaying: false });
      return;
    }
    el().pause();
    set({ isPlaying: false });
  },

  resume: () => {
    const s = get();
    if (!s.current) return;
    if (remote) {
      remote.resume();
      set({ isPlaying: true, error: null });
      return;
    }
    const a = el();
    // After a reload the element is empty: load the remembered song at the remembered spot.
    if (!a.getAttribute('src') || isSilent()) {
      a.src = sourceFor(s.current);
      const at = s.position;
      if (at > 1) {
        const onMeta = () => {
          try {
            a.currentTime = at;
          } catch {
            /* ignore */
          }
          a.removeEventListener('loadedmetadata', onMeta);
        };
        a.addEventListener('loadedmetadata', onMeta);
      }
      scrobbled = false;
      nowPlayingSent = false;
      mediaSession(s.current);
      applyVolume();
    }
    set({ error: null });
    void a.play().catch(() => set({ isPlaying: false }));
  },

  next: (auto = false) => {
    const s = get();
    const n = s.index + 1;
    if (n < s.queue.length) s.play(s.queue[n]!);
    else if (s.repeat === 'all' && s.queue.length) s.play(s.queue[0]!);
    else if (auto) {
      // The queue ran out: keep going with similar songs (Settings → Autoplay).
      void extendWithSimilar().then((ok) => {
        const st = get();
        if (ok && st.queue[n]) st.play(st.queue[n]!);
        else set({ isPlaying: false, position: 0 });
      });
    }
  },

  prev: () => {
    const s = get();
    if (remote) {
      if (s.position > 4 || s.index === 0) remote.seek(0);
      else s.play(s.queue[s.index - 1]!);
      return;
    }
    const a = el();
    if (a.currentTime > 4 || s.index === 0) {
      a.currentTime = 0;
      set({ position: 0 });
      return;
    }
    s.play(s.queue[s.index - 1]!);
  },

  seek: (sec) => {
    if (remote) {
      const d = get().duration;
      const to = Math.max(0, d ? Math.min(sec, d - 0.5) : sec);
      remote.seek(to);
      set({ position: to });
      return;
    }
    const a = el();
    try {
      a.currentTime = Math.max(0, Math.min(sec, Number.isFinite(a.duration) ? a.duration - 0.25 : sec));
      set({ position: a.currentTime });
    } catch {
      /* not seekable yet */
    }
  },

  jump: (index) => {
    const s = get();
    const t = s.queue[index];
    if (t) s.play(t);
  },

  playNext: (tracks) => {
    const s = get();
    if (!tracks.length) return;
    if (!s.current) return s.playList(tracks);
    const add = tracks.map(keyed);
    const queue = [...s.queue.slice(0, s.index + 1), ...add, ...s.queue.slice(s.index + 1)];
    set({ queue, unshuffled: s.unshuffled ? [...s.unshuffled, ...add] : null, queueEdited: true, autoFrom: s.autoFrom !== null ? s.autoFrom + add.length : null });
    syncRemote();
    persistSoon(0);
  },

  addToQueue: (tracks) => {
    const s = get();
    if (!tracks.length) return;
    if (!s.current) return s.playList(tracks);
    const add = tracks.map(keyed);
    set({ queue: [...s.queue, ...add], unshuffled: s.unshuffled ? [...s.unshuffled, ...add] : null, queueEdited: true });
    syncRemote();
    persistSoon(0);
  },

  removeAt: (index) => {
    const s = get();
    if (index === s.index || index < 0 || index >= s.queue.length) return;
    const gone = s.queue[index]!;
    const queue = s.queue.filter((_, i) => i !== index);
    set({
      queue,
      index: index < s.index ? s.index - 1 : s.index,
      unshuffled: s.unshuffled ? s.unshuffled.filter((t) => queueKey(t) !== queueKey(gone)) : null,
      autoFrom: s.autoFrom !== null && index < s.autoFrom ? s.autoFrom - 1 : s.autoFrom,
      queueEdited: true,
    });
    syncRemote();
    persistSoon(0);
  },

  move: (from, to) => {
    const s = get();
    if (from === to || from < 0 || to < 0 || from >= s.queue.length || to >= s.queue.length) return;
    const queue = [...s.queue];
    const [item] = queue.splice(from, 1);
    queue.splice(to, 0, item!);
    const index = queue.findIndex((t) => s.current && queueKey(t) === queueKey(s.current));
    set({ queue, index: Math.max(0, index), queueEdited: true });
    syncRemote();
    persistSoon(0);
  },

  clearUpcoming: () => {
    const s = get();
    set({ queue: s.queue.slice(0, s.index + 1), unshuffled: null, autoFrom: null });
    syncRemote();
    persistSoon(0);
  },

  toggleShuffle: () => {
    const s = get();
    if (!s.current) return;
    if (s.unshuffled) {
      const index = Math.max(0, s.unshuffled.findIndex((t) => queueKey(t) === queueKey(s.current!)));
      set({ queue: s.unshuffled, index, unshuffled: null });
    } else {
      const rest = s.queue.filter((_, i) => i !== s.index);
      set({ unshuffled: s.queue, queue: [s.current, ...shuffled(rest)], index: 0 });
    }
    syncRemote();
    persistSoon(0);
  },

  cycleRepeat: () => {
    const order: Repeat[] = ['off', 'all', 'one'];
    set({ repeat: order[(order.indexOf(get().repeat) + 1) % 3]! });
    persistSoon(0);
  },

  setVolume: (v) => {
    set({ volume: Math.max(0, Math.min(1, v)), muted: false });
    if (remote) {
      remote.setVolume(Math.max(0, Math.min(1, v)));
      return;
    }
    applyVolume();
    persistSoon();
  },

  toggleMute: () => {
    set({ muted: !get().muted });
    applyVolume();
  },

  setSleep: (minutes) => {
    if (minutes === null) set({ sleepAt: null, sleepAfterTrack: false });
    else if (minutes === 'track') set({ sleepAt: null, sleepAfterTrack: true });
    else set({ sleepAt: Date.now() + minutes * 60_000, sleepAfterTrack: false });
  },

  stop: () => {
    if (remote) endCast(true);
    const a = el();
    a.pause();
    a.removeAttribute('src');
    a.load();
    clearSpare();
    set({ current: null, isPlaying: false, position: 0, queue: [], unshuffled: null, expanded: false });
    save('player', {});
  },

  setExpanded: (v, view = null) => set({ expanded: v, fullView: v ? view : null }),
  setPanel: (p) => {
    set({ panel: p });
    persistSoon(0);
  },
}));

/* ------------------------------------------------------------------ autoplay + replacing the queue */

let autoplayFor: string | null = null;

/** Add similar songs after the last one, once per song. Returns whether any were added. */
async function extendWithSimilar(): Promise<boolean> {
  const s = usePlayer.getState();
  const cur = s.current;
  if (!playback.autoplay || !cur || isRadio(cur) || s.repeat !== 'off' || s.sleepAfterTrack) return false;
  if (s.index < s.queue.length - 1) return true;
  const seed = navidromeSongId(cur);
  if (!seed || autoplayFor === queueKey(cur)) return false;
  autoplayFor = queueKey(cur);
  try {
    const have = new Set(s.queue.map(navidromeSongId));
    const more = (await similarSongs(seed, 40)).filter((t) => !have.has(navidromeSongId(t))).slice(0, 20);
    if (!more.length) return false;
    const st = usePlayer.getState();
    if (st.current && queueKey(st.current) !== queueKey(cur)) return false;
    usePlayer.setState({ queue: [...st.queue, ...more.map(keyed)], autoFrom: st.autoFrom ?? st.queue.length, unshuffled: st.unshuffled ? [...st.unshuffled, ...more] : null });
    syncRemote();
    persistSoon(0);
    return true;
  } catch {
    return false;
  }
}

const REPLACE_KEY = 'tidepool:warnReplaceQueue';
export const warnOnReplace = () => localStorage.getItem(REPLACE_KEY) !== 'off';
export const setWarnOnReplace = (on: boolean) => localStorage.setItem(REPLACE_KEY, on ? 'on' : 'off');

function fmtTime(sec: number): string {
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

function syncRemote(): void {
  if (!remote) return;
  const s = usePlayer.getState();
  remote.syncQueue(s.queue, s.index);
}

/** This device's own volume, kept while a speaker's volume is on the slider. */
let localVolume: number | null = null;

/** Hand the queue to a remote. Local playback pauses where it is. */
export async function startCast(r: Remote): Promise<void> {
  const s = usePlayer.getState();
  if (remote && remote !== r) endCast(true);
  const position = audio && !isSilent() && audio.getAttribute('src') ? audio.currentTime : s.position;
  if (audio && !audio.paused) audio.pause();
  clearSpare();
  remote = r;
  // While casting, the volume slider is the speaker's; this one comes back afterwards.
  if (localVolume === null) localVolume = s.volume;
  usePlayer.setState({ castTarget: { kind: r.kind, id: r.id, name: r.name }, isLoading: !!s.current });
  if (s.current) await r.load(s.queue, s.index, position);
}

/** Re-join a remote that is already playing (after a reload). */
export function attachRemote(r: Remote): void {
  if (remote) return;
  if (audio && !audio.paused) audio.pause();
  remote = r;
  if (localVolume === null) localVolume = usePlayer.getState().volume;
  usePlayer.setState({ castTarget: { kind: r.kind, id: r.id, name: r.name } });
}

/** Stop casting. With `stopThere`, the speaker stops too; otherwise it was already gone. */
export function endCast(stopThere: boolean): void {
  const r = remote;
  if (!r) return;
  remote = null;
  if (stopThere) r.disconnect();
  // Pick up here, paused, from where the speaker was.
  const s = usePlayer.getState();
  const a = el();
  if (s.current) {
    a.src = sourceFor(s.current);
    const at = s.position;
    const onMeta = () => {
      try {
        a.currentTime = at;
      } catch {
        /* ignore */
      }
      a.removeEventListener('loadedmetadata', onMeta);
    };
    a.addEventListener('loadedmetadata', onMeta);
    a.load();
  }
  const back = localVolume ?? s.volume;
  localVolume = null;
  usePlayer.setState({ castTarget: null, isPlaying: false, isLoading: false, volume: back });
  applyVolume();
}

/** A remote reports what it is doing. `index` is a position in the local queue. */
export function remoteUpdate(p: { index?: number; position?: number; duration?: number; isPlaying?: boolean; isLoading?: boolean; volume?: number; error?: string | null }): void {
  if (!remote) return;
  const s = usePlayer.getState();
  const next: Partial<PlayerState> = {};
  if (p.index !== undefined && p.index !== s.index && s.queue[p.index]) {
    next.index = p.index;
    next.current = s.queue[p.index]!;
    next.duration = s.queue[p.index]!.duration;
    mediaSession(s.queue[p.index]!);
  }
  if (p.position !== undefined) next.position = p.position;
  if (p.duration) next.duration = p.duration;
  if (p.isPlaying !== undefined) next.isPlaying = p.isPlaying;
  if (p.isLoading !== undefined) next.isLoading = p.isLoading;
  if (p.volume !== undefined) next.volume = p.volume;
  if (p.error !== undefined) next.error = p.error;
  usePlayer.setState(next);
  if (next.index !== undefined) persistSoon(0);
}

export function useIsCurrent(trackId: string): { current: boolean; playing: boolean } {
  const current = usePlayer((s) => s.current?.id === trackId);
  const playing = usePlayer((s) => s.current?.id === trackId && s.isPlaying);
  return { current, playing };
}

/* ------------------------------------------------------------------ remembering the queue */

let persistTimer: ReturnType<typeof setTimeout> | null = null;
let serverTimer: ReturnType<typeof setTimeout> | null = null;
let lastServerSave = '';

function persistSoon(delay = 2000): void {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const s = usePlayer.getState();
    const strip = (t: Track) => {
      const { qk: _qk, ...rest } = t as Track & { qk?: string };
      return rest;
    };
    save('player', {
      queue: s.queue.slice(0, 1000).map(strip),
      index: s.index,
      position: s.position,
      context: s.context,
      repeat: s.repeat,
      volume: localVolume ?? s.volume,
      panel: s.panel,
    } satisfies Saved);
  }, delay);
  // Navidrome's saved play queue lets another device (or the phone app) pick up where this left off.
  if (serverTimer) clearTimeout(serverTimer);
  serverTimer = setTimeout(saveToServer, Math.max(delay, 8000));
}

function saveToServer(): void {
  const s = usePlayer.getState();
  const ids = s.queue.map(navidromeSongId).filter((x): x is string => !!x);
  const current = s.current ? navidromeSongId(s.current) : null;
  if (!ids.length || !current) return;
  const body = { id: ids.slice(0, 1000), current, position: Math.round(s.position * 1000) };
  const sig = JSON.stringify(body);
  if (sig === lastServerSave) return;
  lastServerSave = sig;
  void ndWrite('savePlayQueue', body).catch(() => {});
}

/** On a fresh device, pick up the queue saved by another one. Never starts playback by itself. */
export async function restoreQueueFromServer(): Promise<void> {
  if (usePlayer.getState().queue.length) return;
  try {
    const r = await nd<{ playQueue?: { entry?: NdSong[]; current?: string; position?: number } }>('getPlayQueue');
    const entries = r.playQueue?.entry ?? [];
    if (!entries.length || usePlayer.getState().queue.length) return;
    const queue = songsToTracks(entries).map(keyed);
    const index = Math.max(0, entries.findIndex((e) => e.id === r.playQueue?.current));
    usePlayer.setState({ queue, index, current: queue[index] ?? null, position: (r.playQueue?.position ?? 0) / 1000, duration: queue[index]?.duration ?? 0, context: 'Picked up from your last session' });
  } catch {
    /* nothing saved, or Navidrome is down */
  }
}

connectSongsAhead(
  () => [audio?.src ?? null, spare?.src ?? null],
  connectionFree,
);
usePlayer.subscribe((s, before) => {
  if (!s.isPlaying && !before.isPlaying) return;
  if (s.isPlaying !== before.isPlaying || s.queue !== before.queue || s.index !== before.index || s.repeat !== before.repeat || s.castTarget !== before.castTarget) planAhead();
});
/** The setting changed. */
export const songsAheadChanged = planAhead;

setStateProvider(() => {
  const s = usePlayer.getState();
  return {
    playing: s.current ? { id: s.current.id, title: s.current.title, library: !!s.current.nd } : null,
    isPlaying: s.isPlaying,
    isLoading: s.isLoading,
    position: Math.round(s.position),
    duration: Math.round(s.duration),
    queue: s.queue.length,
    index: s.index,
    repeat: s.repeat,
    error: s.error,
    castTarget: s.castTarget ? { kind: s.castTarget.kind, name: s.castTarget.name } : null,
    airplay: s.airplayOn,
  };
});
