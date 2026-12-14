import type { Track } from '@tidepool/shared';
import { nd, ndWrite, rawId } from './subsonic';

/** Songs at least this long remember where you stopped (mixes, live sets, audiobooks). */
export const LONG_TRACK_SEC = 10 * 60;

function songId(t: Track): string | null {
  if (t.nd) return t.nd.songId;
  if (t.lib?.state === 'full' && t.lib.navidromeId) return t.lib.navidromeId;
  return t.id.startsWith('nd:') ? rawId(t.id) : null;
}

export const isLongTrack = (t: Track) => (t.duration ?? 0) >= LONG_TRACK_SEC && !!songId(t);

let lastSaved = 0;
let lastPos = -1;

/** Saves the spot in Navidrome (a bookmark), so other devices and apps can pick up there too. */
export function saveBookmark(t: Track, position: number, duration: number, now = false): void {
  const id = songId(t);
  if (!id || position < 30) return;
  if (Number.isFinite(duration) && duration - position < 30) return;
  if (!now && (Date.now() - lastSaved < 30_000 || Math.abs(position - lastPos) < 5)) return;
  lastSaved = Date.now();
  lastPos = position;
  void ndWrite('createBookmark', { id, position: Math.round(position * 1000) }).catch(() => {});
}

export function forgetBookmark(t: Track): void {
  const id = songId(t);
  if (id) void ndWrite('deleteBookmark', { id }).catch(() => {});
}

/** Where to pick up, in seconds, or null to start at the top. */
export async function resumePoint(t: Track): Promise<number | null> {
  const id = songId(t);
  if (!id) return null;
  try {
    const r = await nd<{ bookmarks?: { bookmark?: { entry?: { id: string }; position: number }[] } }>('getBookmarks');
    const b = (r.bookmarks?.bookmark ?? []).find((x) => x.entry?.id === id);
    if (!b) return null;
    const sec = b.position / 1000;
    return sec > 30 && sec < (t.duration ?? Infinity) - 30 ? sec : null;
  } catch {
    return null;
  }
}
