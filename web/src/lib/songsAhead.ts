/**
 * Keeps the next songs in the queue on this device, so they start right away and play on where
 * there's no signal. Whole songs only: the browser itself streams the one playing. One song at a
 * time, in order; a dropped connection carries on from the byte where it stopped.
 */

/** Browsers keep these in memory or on disk as they see fit, so stay modest. */
const MAX_BYTES = 600 * 1024 * 1024;
const STALL_MS = 8_000;

interface Song {
  /** Finished: an address the audio element can play without the network. */
  local: string | null;
  size: number;
  parts: Uint8Array<ArrayBuffer>[];
  type: string;
  used: number;
  failed: boolean;
}

const songs = new Map<string, Song>();
let wanted: string[] = [];
let playing: string | null = null;
let inUse: () => (string | null)[] = () => [];
let connection: () => 'yes' | 'keep' | 'no' = () => 'yes';
let running: { url: string; ctrl: AbortController } | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let misses = 0;

const COUNT_KEY = 'tidepool:songsAhead';
export const AHEAD_CHOICES = [0, 1, 2, 3, 5, 10] as const;

/** How many songs to keep ready on this device. */
export function songsAhead(): number {
  const v = Number(localStorage.getItem(COUNT_KEY) ?? 3);
  return Number.isFinite(v) ? v : 3;
}
export const setSongsAhead = (n: number) => localStorage.setItem(COUNT_KEY, String(n));

/**
 * `use`: addresses the audio elements hold now. `free`: whether the song playing can spare the
 * connection ("keep": enough to finish what's running, not to start something new).
 */
export function connectSongsAhead(use: () => (string | null)[], free: () => 'yes' | 'keep' | 'no'): void {
  inUse = use;
  connection = free;
  window.addEventListener('online', () => {
    misses = 0;
    pump();
  });
}

/** The song's copy on this device, if all of it is here. */
export function localCopy(url: string): string | null {
  const s = songs.get(url);
  if (!s?.local) return null;
  s.used = Date.now();
  return s.local;
}

/** The songs to have ready, next one first. Fetching for any other song stops. `current` is kept, not fetched. */
export function wantAhead(urls: string[], current: string | null = null): void {
  playing = current;
  wanted = [...new Set(urls)];
  if (running && !wanted.includes(running.url)) running.ctrl.abort();
  for (const u of wanted) {
    const s = songs.get(u);
    if (s) s.used = Date.now();
  }
  tidy();
  pump();
}

const total = () => [...songs.values()].reduce((n, s) => n + s.size, 0);

function tidy(): void {
  const busy = inUse();
  const old = [...songs.entries()].filter(([url, s]) => !wanted.includes(url) && !(s.local && url === playing) && !(s.local && busy.includes(s.local))).sort((a, b) => a[1].used - b[1].used);
  for (const [url, s] of old) {
    // Unfinished songs nobody waits for go; finished ones stay while there's room, for Back.
    if (s.local && total() <= MAX_BYTES / 2) continue;
    if (s.local) URL.revokeObjectURL(s.local);
    songs.delete(url);
  }
}

function later(ms: number): void {
  if (retry) clearTimeout(retry);
  retry = setTimeout(() => {
    retry = null;
    pump();
  }, ms);
}

function pump(): void {
  if (running || !wanted.length) return;
  const next = wanted.find((u) => !songs.get(u)?.local && !songs.get(u)?.failed);
  if (!next || (next !== wanted[0] && total() > MAX_BYTES)) return;
  if (!navigator.onLine) return;
  if (connection() !== 'yes') return later(1000);
  const ctrl = new AbortController();
  running = { url: next, ctrl };
  void fetchSong(next, ctrl)
    .then(() => {
      misses = 0;
    })
    .catch(() => {
      // Made way for the song playing: nothing's wrong with the connection.
      if (wanted.includes(next) && !ctrl.signal.reason?.makeWay) misses++;
    })
    .finally(() => {
      running = null;
      if (misses) later(Math.min(15_000, 500 * 2 ** misses));
      else pump();
    });
}

async function fetchSong(url: string, ctrl: AbortController): Promise<void> {
  const song = songs.get(url) ?? { local: null, size: 0, parts: [], type: 'audio/mpeg', used: Date.now(), failed: false };
  songs.set(url, song);
  // An estimated length would make a whole song look cut off.
  const u = new URL(url, location.origin);
  u.searchParams.delete('estimateContentLength');
  let stall: ReturnType<typeof setTimeout> | undefined;
  const alive = (ms: number) => {
    clearTimeout(stall);
    stall = setTimeout(() => ctrl.abort(), ms);
  };
  try {
    // Navidrome may first have to wait for a free converter.
    alive(40_000);
    const headers: Record<string, string> = { 'x-tidepool-purpose': 'download' };
    if (song.size) headers.range = `bytes=${song.size}-`;
    const res = await fetch(u, { headers, signal: ctrl.signal, credentials: 'same-origin', cache: 'no-store' });
    const type = res.headers.get('content-type') ?? '';
    if (res.status === 416 || (res.ok && !type.startsWith('audio/') && !type.startsWith('application/o'))) {
      song.parts = [];
      song.size = 0;
      song.failed = res.status !== 416;
      throw new Error('Not a song');
    }
    if (!res.ok || !res.body) {
      if (res.status < 500 && res.status !== 429 && res.status !== 408) song.failed = true;
      throw new Error(`HTTP ${res.status}`);
    }
    if (res.status !== 206) {
      song.parts = [];
      song.size = 0;
    }
    song.type = type;
    const reader = res.body.getReader();
    for (;;) {
      alive(STALL_MS);
      const { done, value } = await reader.read();
      if (done) break;
      song.parts.push(value);
      song.size += value.byteLength;
      misses = 0;
      if (connection() === 'no') ctrl.abort({ makeWay: true });
    }
    song.local = URL.createObjectURL(new Blob(song.parts, { type: song.type }));
    song.parts = [];
    tidy();
  } finally {
    clearTimeout(stall);
  }
}
