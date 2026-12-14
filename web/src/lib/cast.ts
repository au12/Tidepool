import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { CastDevice, CastState, Track } from '@tidepool/shared';
import { artistNames } from '@tidepool/shared';
import { get, post } from './api';
import { attachRemote, castable, currentRemote, endCast, navidromeSongId, queueKey, remoteUpdate, startCast, usePlayer, type Remote } from '../state/player';
import { nd, songsToTracks, type NdSong } from './subsonic';
import { toast } from '../state/toast';

/* ------------------------------------------------------------------ speakers Tidepool drives (UPnP / DLNA) */

export function useCastDevices(enabled = true) {
  return useQuery({ queryKey: ['cast', 'devices'], queryFn: () => get<CastDevice[]>('/api/cast/devices'), enabled, staleTime: 15_000 });
}

/** Map between the local queue and the list of songs a remote plays (Tidal previews are skipped). */
function castList(queue: Track[], index: number): { ids: string[]; local: number[]; at: number } {
  const ids: string[] = [];
  const local: number[] = [];
  let at = 0;
  queue.forEach((t, i) => {
    if (!castable(t)) return;
    if (i <= index) at = ids.length;
    ids.push(navidromeSongId(t)!);
    local.push(i);
  });
  // The current song itself might not be castable: start from the next one that is.
  if (queue[index] && !castable(queue[index]!)) at = Math.max(0, local.findIndex((i) => i > index));
  return { ids, local, at };
}

const upnpSessions = new Map<string, ReturnType<typeof makeUpnp>>();

function makeUpnp(device: CastDevice) {
  let local: number[] = [];
  let lastSent = '';
  const call = async (path: string, body: unknown) => {
    try {
      const r = await post<{ state: CastState | null }>(`/api/cast/devices/${device.id}/${path}`, body);
      if (r.state) apply(r.state);
      else if (path === 'control') endCast(false);
    } catch (err) {
      remoteUpdate({ isLoading: false, error: (err as Error).message });
      toast.error((err as Error).message);
    }
  };
  const control = (action: string, value?: number) => void call('control', value === undefined ? { action } : { action, value });

  function apply(s: CastState): void {
    const li = local[s.index];
    remoteUpdate({
      index: li,
      position: s.position,
      duration: s.duration || undefined,
      isPlaying: s.state === 'playing',
      isLoading: s.state === 'loading',
      volume: s.volume === null ? undefined : s.volume / 100,
      error: s.error,
    });
  }

  const remote: Remote = {
    kind: 'upnp',
    id: device.id,
    name: device.name,
    load: async (queue, index, position) => {
      const l = castList(queue, index);
      if (!l.ids.length) {
        toast.info('Only songs in your library can play on speakers.');
        return;
      }
      local = l.local;
      lastSent = l.ids.join(',');
      await call('play', { queue: l.ids, index: l.at, position: castable(queue[index]!) ? Math.floor(position) : 0 });
    },
    syncQueue: (queue, index) => {
      const l = castList(queue, index);
      if (!l.ids.length) return;
      local = l.local;
      const sig = l.ids.join(',');
      if (sig === lastSent) return;
      lastSent = sig;
      void call('queue', { queue: l.ids, index: l.at });
    },
    playIndex: (i) => {
      const r = local.indexOf(i);
      if (r >= 0) control('index', r);
    },
    resume: () => control('play'),
    pause: () => control('pause'),
    seek: (sec) => control('seek', Math.floor(sec)),
    setVolume: (v) => control('volume', Math.round(v * 100)),
    disconnect: () => void post(`/api/cast/devices/${device.id}/control`, { action: 'stop' }).catch(() => {}),
  };
  const setLocal = (queue: Track[], index: number) => {
    const l = castList(queue, index);
    local = l.local;
    lastSent = l.ids.join(',');
  };
  return { remote, apply, setLocal };
}

export async function castToSpeaker(device: CastDevice): Promise<void> {
  const s = makeUpnp(device);
  upnpSessions.set(device.id, s);
  await startCast(s.remote);
}

/**
 * After a reload: if this person is still playing on a speaker, pick that up again
 * (the speaker's queue becomes the queue here).
 */
export async function reattachCast(): Promise<void> {
  try {
    const devices = await get<CastDevice[]>('/api/cast/devices');
    const mine = devices.find((d) => d.busy?.mine);
    if (!mine || currentRemote()) return;
    const { state } = await get<{ state: CastState | null }>(`/api/cast/devices/${mine.id}/state`);
    if (!state || !state.queue.length) return;
    const songs: NdSong[] = [];
    for (const id of state.queue.slice(0, 300)) {
      const r = await nd<{ song?: NdSong }>('getSong', { id }).catch(() => null);
      if (r?.song) songs.push(r.song);
    }
    const tracks = songsToTracks(songs);
    const s = makeUpnp(mine);
    upnpSessions.set(mine.id, s);
    const index = Math.max(0, tracks.findIndex((t) => navidromeSongId(t) === state.songId));
    const { queue } = usePlayer.getState();
    if (!queue.length || navidromeSongId(queue[usePlayer.getState().index] ?? tracks[0]!) !== state.songId) {
      usePlayer.setState({ queue: tracks, index, current: tracks[index] ?? null, context: `Playing on ${mine.name}` });
    }
    s.setLocal(usePlayer.getState().queue, usePlayer.getState().index);
    attachRemote(s.remote);
    s.apply(state);
  } catch {
    /* nothing to pick up */
  }
}

/** Server-sent state for a speaker (from /api/events). */
export function onCastEvent(deviceId: string, state: CastState | null): void {
  const r = currentRemote();
  if (!r || r.kind !== 'upnp' || r.id !== deviceId) return;
  if (!state) {
    endCast(false);
    toast.info(`Stopped playing on ${r.name}.`);
    return;
  }
  upnpSessions.get(deviceId)?.apply(state);
}

/* ------------------------------------------------------------------ cast key (media URLs for Chromecast) */

let keyCache: { key: string; base: string; until: number } | null = null;

async function castKey(): Promise<{ key: string; base: string }> {
  if (keyCache && keyCache.until > Date.now()) return keyCache;
  const r = await get<{ key: string; base: string; expiresIn: number }>('/api/cast/key');
  keyCache = { key: r.key, base: r.base, until: Date.now() + (r.expiresIn - 3600) * 1000 };
  return keyCache;
}

const MIME: Record<string, string> = { flac: 'audio/flac', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav' };

/* ------------------------------------------------------------------ Google Cast (Chrome) */

/* The Cast SDK has no types in this project; these are the few pieces we use. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
declare global {
  interface Window {
    __onGCastApiAvailable?: (available: boolean) => void;
    cast?: Any;
    chrome?: Any;
  }
}

type CastAvail = 'unsupported' | 'loading' | 'none' | 'available' | 'connected';
let gcState: CastAvail = 'unsupported';
const gcListeners = new Set<(s: CastAvail) => void>();
const setGc = (s: CastAvail) => {
  gcState = s;
  gcListeners.forEach((f) => f(s));
};

/** Chrome (desktop and Android) can cast; load Google's sender library once. */
export function loadGoogleCast(): void {
  if (gcState !== 'unsupported') return;
  const isChrome = /Chrome\//.test(navigator.userAgent) && !/Edg\/|OPR\//.test(navigator.userAgent) && !/iPhone|iPad/.test(navigator.userAgent);
  if (!isChrome) return;
  setGc('loading');
  window.__onGCastApiAvailable = (ok) => {
    if (!ok || !window.cast?.framework) return setGc('unsupported');
    const { cast, chrome } = window;
    const ctx = cast.framework.CastContext.getInstance();
    ctx.setOptions({ receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID, autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED });
    const map = (cs: string): CastAvail => (cs === 'NO_DEVICES_AVAILABLE' ? 'none' : cs === 'CONNECTED' ? 'connected' : 'available');
    setGc(map(ctx.getCastState()));
    ctx.addEventListener(cast.framework.CastContextEventType.CAST_STATE_CHANGED, (e: Any) => setGc(map(e.castState)));
    ctx.addEventListener(cast.framework.CastContextEventType.SESSION_STATE_CHANGED, (e: Any) => {
      const st = e.sessionState;
      if (st === 'SESSION_STARTED' || st === 'SESSION_RESUMED') void attachChromecast();
      if (st === 'SESSION_ENDED') {
        const r = currentRemote();
        if (r?.kind === 'chromecast') endCast(false);
      }
    });
  };
  const sc = document.createElement('script');
  sc.src = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
  sc.async = true;
  sc.onerror = () => setGc('unsupported');
  document.head.appendChild(sc);
}

export function useGoogleCast(): CastAvail {
  const [s, setS] = useState(gcState);
  useEffect(() => {
    gcListeners.add(setS);
    setS(gcState);
    return () => void gcListeners.delete(setS);
  }, []);
  return s;
}

/** Chrome's own device picker; the session events take it from there. */
export async function pickChromecast(): Promise<void> {
  const ctx = window.cast?.framework?.CastContext.getInstance();
  if (!ctx) return;
  try {
    await ctx.requestSession();
  } catch {
    /* closed the picker */
  }
}

async function attachChromecast(): Promise<void> {
  const { cast, chrome } = window;
  const ctx = cast.framework.CastContext.getInstance();
  const session = ctx.getCurrentSession();
  if (!session) return;
  const existing = currentRemote();
  if (existing?.kind === 'chromecast') return;
  const player = new cast.framework.RemotePlayer();
  const controller = new cast.framework.RemotePlayerController(player);
  const name = session.getCastDevice()?.friendlyName ?? 'Chromecast';
  let base = '';
  let key = '';

  const item = (t: Track) => {
    const id = navidromeSongId(t)!;
    const suffix = (t.nd?.suffix ?? '').toLowerCase();
    const original = suffix in MIME;
    const url = `${base}/api/cast/s/${encodeURIComponent(key)}/${encodeURIComponent(id)}/${original ? 'original' : '320'}.${original ? suffix : 'mp3'}`;
    const mi = new chrome.cast.media.MediaInfo(url, original ? MIME[suffix] : 'audio/mpeg');
    mi.streamType = chrome.cast.media.StreamType.BUFFERED;
    mi.duration = t.duration || null;
    const md = new chrome.cast.media.MusicTrackMediaMetadata();
    md.title = t.title;
    md.artist = artistNames(t.artists);
    md.albumName = t.album?.title ?? '';
    const cover = t.album?.cover?.startsWith('nd:') ? t.album.cover.slice(3) : null;
    if (cover) md.images = [new chrome.cast.Image(`${base}/api/cast/a/${encodeURIComponent(key)}/${encodeURIComponent(cover)}/600.jpg`)];
    mi.metadata = md;
    const qi = new chrome.cast.media.QueueItem(mi);
    qi.customData = { qk: queueKey(t) };
    qi.preloadTime = 15;
    return qi;
  };

  const upcoming = (queue: Track[], from: number) => queue.slice(from, from + 100).filter(castable);

  const localIndexOf = (qk: string | undefined) => (qk ? usePlayer.getState().queue.findIndex((t) => queueKey(t) === qk) : -1);

  controller.addEventListener(cast.framework.RemotePlayerEventType.ANY_CHANGE, () => {
    if (currentRemote()?.kind !== 'chromecast') return;
    const media = session.getMediaSession();
    const cur = media?.items?.find((x: Any) => x.itemId === media.currentItemId);
    const li = localIndexOf(cur?.customData?.qk);
    remoteUpdate({
      index: li >= 0 ? li : undefined,
      position: player.currentTime || 0,
      duration: player.duration || undefined,
      isPlaying: player.playerState === 'PLAYING' || player.playerState === 'BUFFERING',
      isLoading: player.playerState === 'BUFFERING',
      volume: player.volumeLevel,
    });
  });

  const remote: Remote = {
    kind: 'chromecast',
    id: session.getSessionId(),
    name,
    load: async (queue, index, position) => {
      ({ base, key } = await castKey());
      const items = upcoming(queue, index);
      if (!items.length) {
        toast.info('Only songs in your library can play on a Chromecast.');
        return;
      }
      const qd = new chrome.cast.media.QueueData();
      qd.items = items.map(item);
      qd.startIndex = 0;
      qd.startTime = castable(queue[index]!) ? position : 0;
      const req = new chrome.cast.media.LoadRequest(qd.items[0].media);
      req.queueData = qd;
      req.autoplay = true;
      try {
        await session.loadMedia(req);
      } catch (err) {
        toast.error(`Couldn’t play on ${name}.`);
        remoteUpdate({ isLoading: false, error: String((err as Error)?.message ?? err) });
      }
    },
    syncQueue: (queue, index) => {
      const media = session.getMediaSession();
      if (!media) return;
      // Replace everything after the current song; the song playing now isn't interrupted.
      const curPos = media.items?.findIndex((x: Any) => x.itemId === media.currentItemId) ?? -1;
      const after = (media.items ?? []).slice(curPos + 1).map((x: Any) => x.itemId);
      const add = upcoming(queue, index + 1).map(item);
      const insert = () => {
        if (add.length) media.queueInsertItems(new chrome.cast.media.QueueInsertItemsRequest(add), () => {}, () => {});
      };
      if (after.length) media.queueRemoveItems(new chrome.cast.media.QueueRemoveItemsRequest(after), insert, insert);
      else insert();
    },
    playIndex: (i) => {
      const s = usePlayer.getState();
      const media = session.getMediaSession();
      const qk = s.queue[i] ? queueKey(s.queue[i]!) : null;
      const target = media?.items?.find((x: Any) => x.customData?.qk === qk);
      if (target) media.queueJumpToItem(target.itemId, () => {}, () => {});
      else void remote.load(s.queue, i, 0);
    },
    resume: () => {
      if (player.isPaused) controller.playOrPause();
    },
    pause: () => {
      if (!player.isPaused) controller.playOrPause();
    },
    seek: (sec) => {
      player.currentTime = sec;
      controller.seek();
    },
    setVolume: (v) => {
      player.volumeLevel = v;
      controller.setVolumeLevel();
    },
    disconnect: () => ctx.endCurrentSession(true),
  };
  await startCast(remote);
}

/* ------------------------------------------------------------------ stopping */

export function stopCasting(): void {
  const r = currentRemote();
  if (!r) return;
  endCast(true);
}
