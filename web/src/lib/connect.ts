import { create } from 'zustand';
import type { ConnectCommand, ConnectDevice, ConnectState, SubsonicSong, Track } from '@tidepool/shared';
import { post } from './api';
import { rawId, songToTrack, type NdSong } from './subsonic';
import { isRadio, navidromeSongId, queueKey, usePlayer } from '../state/player';
import { toast } from '../state/toast';

/**
 * Tidepool Connect for the web player: this tab shows up as a device on your other players,
 * reports what it's playing, and does what they ask (play, pause, skip, take over a queue).
 */

const KEY = 'tidepool:device';
export const deviceId: string = (() => {
  let id = localStorage.getItem(KEY);
  if (!id || !/^[\w-]{6,64}$/.test(id)) {
    id = `web-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    localStorage.setItem(KEY, id);
  }
  return id;
})();

export const eventsUrl = () => `/api/events?${new URLSearchParams({ device: deviceId, kind: 'web' })}`;

interface ConnectStore {
  devices: ConnectDevice[];
  /** Other devices, newest first. */
  others: () => ConnectDevice[];
}

export const useConnect = create<ConnectStore>((_, get) => ({
  devices: [],
  others: () => get().devices.filter((d) => d.id !== deviceId),
}));

export function onConnectDevices(devices: ConnectDevice[]): void {
  useConnect.setState({ devices });
}

/* ------------------------------------------------------------------ songs on the wire */

export function toSubsonic(t: Track): SubsonicSong | null {
  const id = navidromeSongId(t);
  if (!id) return null;
  const cover = t.album?.cover;
  return {
    id,
    title: t.title,
    artist: t.artists.map((a) => a.name).join(', '),
    artistId: t.nd?.artistId,
    artists: t.artists.filter((a) => a.id).map((a) => ({ id: rawId(a.id), name: a.name })),
    album: t.album?.title,
    albumId: t.nd?.albumId,
    coverArt: cover && cover.startsWith('nd:') ? cover.slice(3) : undefined,
    duration: t.duration,
    track: t.trackNumber,
    discNumber: t.volumeNumber,
    year: t.nd?.year,
    genre: t.nd?.genre,
    suffix: t.nd?.suffix,
    bitRate: t.nd?.bitRate,
    bitDepth: t.nd?.bitDepth,
    samplingRate: t.nd?.samplingRate,
  };
}

export const fromSubsonic = (s: SubsonicSong): Track => songToTrack(s as unknown as NdSong);

/* ------------------------------------------------------------------ reporting */

let queueVersion = 0;
let queueSig = '';
/** Reported queue position -> local queue position (songs that can't travel are left out). */
let reportedMap: number[] = [];
let lastSent = 0;
let lastSig = '';
let timer: ReturnType<typeof setTimeout> | null = null;

function snapshot(): { state: ConnectState; queue?: SubsonicSong[]; sig: string } {
  const s = usePlayer.getState();
  const sig = s.queue.map(queueKey).join('|');
  let queue: SubsonicSong[] | undefined;
  if (sig !== queueSig) {
    queueSig = sig;
    queueVersion++;
    reportedMap = [];
    queue = [];
    s.queue.forEach((t, i) => {
      const song = toSubsonic(t);
      if (song) {
        reportedMap.push(i);
        queue!.push(song);
      }
    });
  }
  const index = Math.max(0, reportedMap.indexOf(s.index));
  const song = s.current && !isRadio(s.current) ? toSubsonic(s.current) : null;
  const state: ConnectState = {
    playing: s.isPlaying,
    song,
    positionMs: Math.round(s.position * 1000),
    durationMs: Math.round((s.duration || 0) * 1000),
    volume: s.volume,
    index,
    shuffle: !!s.unshuffled,
    repeat: s.repeat,
    queueVersion,
    at: Date.now(),
  };
  return { state, queue, sig: [song?.id, s.isPlaying, index, s.repeat, !!s.unshuffled, Math.round(s.volume * 20)].join(':') };
}

async function send(): Promise<void> {
  timer = null;
  const snap = snapshot();
  lastSent = Date.now();
  lastSig = snap.sig;
  try {
    const r = await post<{ commands: ConnectCommand[] }>('/api/connect/state', { device: deviceId, kind: 'web', state: snap.state, ...(snap.queue ? { queue: snap.queue } : {}) });
    for (const c of r.commands) applyCommand(c);
  } catch {
    // Send the queue again next time, in case this one never arrived.
    queueSig = '';
  }
}

function soon(ms: number): void {
  if (timer) return;
  timer = setTimeout(() => void send(), ms);
}

let lastPos = 0;
let started = false;

/** Start reporting this tab's playback. Call once after sign-in. */
export function startConnect(): () => void {
  if (started) return () => {};
  started = true;
  const unsub = usePlayer.subscribe((s, prev) => {
    if (!s.current && !prev.current) return;
    const snap = [s.current && queueKey(s.current), s.isPlaying, s.index, s.repeat, !!s.unshuffled, Math.round(s.volume * 20), s.queue.length].join(':');
    const before = [prev.current && queueKey(prev.current), prev.isPlaying, prev.index, prev.repeat, !!prev.unshuffled, Math.round(prev.volume * 20), prev.queue.length].join(':');
    // A seek: the position jumped further than time alone would move it.
    const jumped = Math.abs(s.position - lastPos) > 3;
    lastPos = s.position;
    if (snap !== before || s.queue !== prev.queue || jumped) soon(300);
  });
  const beat = setInterval(() => {
    const s = usePlayer.getState();
    if (s.isPlaying && Date.now() - lastSent > 15_000) soon(0);
    else if (!s.isPlaying && Date.now() - lastSent > 60_000 && s.current) soon(0);
  }, 5000);
  soon(1500);
  return () => {
    unsub();
    clearInterval(beat);
    started = false;
  };
}

/* ------------------------------------------------------------------ doing what other devices ask */

export function applyCommand(c: ConnectCommand): void {
  const p = usePlayer.getState();
  const tryPlay = () => {
    // Browsers only start sound after someone has used the page; say so instead of failing quietly.
    setTimeout(() => {
      if (!usePlayer.getState().isPlaying) toast.info('Tap play to start here (the browser needs a tap first).');
    }, 1500);
  };
  switch (c.action) {
    case 'play':
      p.resume();
      tryPlay();
      break;
    case 'pause':
      p.pause();
      break;
    case 'toggle':
      if (p.isPlaying) p.pause();
      else {
        p.resume();
        tryPlay();
      }
      break;
    case 'next':
      p.next();
      break;
    case 'previous':
      p.prev();
      break;
    case 'seek':
      if (c.positionMs !== undefined) p.seek(c.positionMs / 1000);
      break;
    case 'volume':
      if (c.volume !== undefined) p.setVolume(c.volume);
      break;
    case 'jump': {
      const local = c.index !== undefined ? reportedMap[c.index] : undefined;
      if (local !== undefined) p.jump(local);
      break;
    }
    case 'load': {
      const tracks = (c.queue ?? []).map(fromSubsonic);
      if (!tracks.length) return;
      const i = Math.max(0, Math.min(c.index ?? 0, tracks.length - 1));
      usePlayer.setState({ repeat: c.repeat ?? p.repeat, pendingReplace: null });
      if (c.volume !== undefined) p.setVolume(c.volume);
      p.play(tracks[i]!, { queue: tracks, startAt: (c.positionMs ?? 0) / 1000, context: 'Moved from another device' });
      if (c.autoplay === false) setTimeout(() => usePlayer.getState().pause(), 300);
      else tryPlay();
      break;
    }
  }
  soon(400);
}

/* ------------------------------------------------------------------ controlling other devices */

export const command = (target: string, cmd: Omit<ConnectCommand, 'id' | 'from'>) => post('/api/connect/command', { target, from: deviceId, ...cmd });

/** Move what's playing there to here (or here to there). */
export async function transfer(from: string, to: string): Promise<void> {
  if (from === deviceId) {
    // Make sure the server has this tab's latest queue and spot first.
    queueSig = '';
    await send();
  }
  await post('/api/connect/transfer', { from, to, by: deviceId });
}

/** Where a device is now, counting the time since it last reported. */
export function livePosition(d: ConnectDevice): number {
  const s = d.state;
  if (!s) return 0;
  const ms = s.positionMs + (s.playing ? Date.now() - s.at : 0);
  return Math.min(ms, s.durationMs || ms) / 1000;
}
