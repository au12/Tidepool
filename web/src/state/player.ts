import { create } from 'zustand';
import type { Track } from '@tidepool/shared';
import { artistNames, imageUrl } from '@tidepool/shared';

/**
 * One audio element for the whole app. On iOS a media element only plays from a tap, so
 * play() is always called synchronously inside the click handler; the stream URL is our own
 * same-origin endpoint, which needs no extra round-trip.
 */
let audio: HTMLAudioElement | null = null;
let lastTick = 0;

function el(): HTMLAudioElement {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = 'auto';
  audio.setAttribute('playsinline', '');
  audio.addEventListener('timeupdate', () => {
    const now = performance.now();
    if (now - lastTick < 250) return;
    lastTick = now;
    usePlayer.setState({ position: audio!.currentTime, duration: Number.isFinite(audio!.duration) ? audio!.duration : usePlayer.getState().duration });
  });
  audio.addEventListener('playing', () => usePlayer.setState({ isPlaying: true, isLoading: false }));
  audio.addEventListener('pause', () => usePlayer.setState({ isPlaying: false }));
  audio.addEventListener('waiting', () => usePlayer.setState({ isLoading: true }));
  audio.addEventListener('canplay', () => usePlayer.setState({ isLoading: false }));
  audio.addEventListener('ended', () => usePlayer.getState().next(true));
  audio.addEventListener('error', () => {
    const s = usePlayer.getState();
    if (s.current) usePlayer.setState({ isPlaying: false, isLoading: false, error: 'This song won’t play right now.' });
  });
  return audio;
}

function mediaSession(t: Track): void {
  if (!('mediaSession' in navigator)) return;
  const art = imageUrl(t.album?.cover, 640);
  navigator.mediaSession.metadata = new MediaMetadata({
    title: t.version ? `${t.title} (${t.version})` : t.title,
    artist: artistNames(t.artists),
    album: t.album?.title ?? '',
    artwork: art ? [{ src: art, sizes: '640x640', type: 'image/jpeg' }] : [],
  });
  const p = usePlayer.getState();
  navigator.mediaSession.setActionHandler('play', () => p.resume());
  navigator.mediaSession.setActionHandler('pause', () => p.pause());
  navigator.mediaSession.setActionHandler('nexttrack', () => usePlayer.getState().next());
  navigator.mediaSession.setActionHandler('previoustrack', () => usePlayer.getState().prev());
  try {
    navigator.mediaSession.setActionHandler('seekto', (d) => {
      if (d.seekTime !== undefined) usePlayer.getState().seek(d.seekTime);
    });
  } catch {
    /* not supported */
  }
}

interface PlayerState {
  current: Track | null;
  queue: Track[];
  index: number;
  context: string | null;
  isPlaying: boolean;
  isLoading: boolean;
  position: number;
  duration: number;
  error: string | null;
  expanded: boolean;
  play: (track: Track, opts?: { queue?: Track[]; context?: string; startAt?: number }) => void;
  toggle: (track?: Track, opts?: { queue?: Track[]; context?: string; startAt?: number }) => void;
  pause: () => void;
  resume: () => void;
  next: (auto?: boolean) => void;
  prev: () => void;
  seek: (sec: number) => void;
  stop: () => void;
  setExpanded: (v: boolean) => void;
}

/** "Start at the good part": skip into the song a bit when previewing. */
export function goodPart(t: Track): number {
  if (!t.duration || t.duration < 90) return 0;
  return Math.min(60, Math.max(20, Math.round(t.duration * 0.3)));
}

export const usePlayer = create<PlayerState>((set, get) => ({
  current: null,
  queue: [],
  index: 0,
  context: null,
  isPlaying: false,
  isLoading: false,
  position: 0,
  duration: 0,
  error: null,
  expanded: false,

  play: (track, opts = {}) => {
    const a = el();
    const queue = opts.queue && opts.queue.length ? opts.queue : [track];
    const index = Math.max(0, queue.findIndex((t) => t.id === track.id));
    a.src = `/api/preview/play/${encodeURIComponent(track.id)}`;
    if (opts.startAt) {
      const startAt = opts.startAt;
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
    set({ current: track, queue, index, context: opts.context ?? null, isLoading: true, position: opts.startAt ?? 0, duration: track.duration, error: null });
    void a.play().catch(() => set({ isPlaying: false, isLoading: false }));
    mediaSession(track);
  },

  toggle: (track, opts) => {
    const s = get();
    if (track && s.current?.id !== track.id) return s.play(track, opts);
    if (!s.current) return;
    if (s.isPlaying) s.pause();
    else s.resume();
  },

  pause: () => {
    el().pause();
    set({ isPlaying: false });
  },

  resume: () => {
    const a = el();
    if (!get().current) return;
    void a.play().catch(() => set({ isPlaying: false }));
  },

  next: (auto = false) => {
    const s = get();
    const n = s.index + 1;
    if (n < s.queue.length) s.play(s.queue[n]!, { queue: s.queue, context: s.context ?? undefined });
    else if (auto) set({ isPlaying: false, position: 0 });
  },

  prev: () => {
    const s = get();
    const a = el();
    if (a.currentTime > 4 || s.index === 0) {
      a.currentTime = 0;
      return;
    }
    s.play(s.queue[s.index - 1]!, { queue: s.queue, context: s.context ?? undefined });
  },

  seek: (sec) => {
    const a = el();
    try {
      a.currentTime = Math.max(0, sec);
      set({ position: a.currentTime });
    } catch {
      /* not seekable yet */
    }
  },

  stop: () => {
    const a = el();
    a.pause();
    a.removeAttribute('src');
    a.load();
    set({ current: null, isPlaying: false, position: 0, queue: [], expanded: false });
  },

  setExpanded: (v) => set({ expanded: v }),
}));

export function useIsCurrent(trackId: string): { current: boolean; playing: boolean } {
  const current = usePlayer((s) => s.current?.id === trackId);
  const playing = usePlayer((s) => s.current?.id === trackId && s.isPlaying);
  return { current, playing };
}
