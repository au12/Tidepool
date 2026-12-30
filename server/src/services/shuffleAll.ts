import { shuffleList } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import type { NdCreds, NdSong } from '../integrations/navidrome.js';
import type { UserRow } from '../security/sessions.js';

const AT_ONCE = 20;

/**
 * Shuffle all, the iPod's way: the person's whole library is shuffled and played from the top,
 * instead of asking Navidrome for some random songs. The clients all ask with `getRandomSongs`.
 * Null hands the call to Navidrome: modern shuffle, a filtered request, or no copy of the library yet.
 */
export async function shuffledLibrary(ctx: Ctx, user: UserRow, creds: NdCreds, query: URLSearchParams): Promise<NdSong[] | null> {
  if (ctx.users.prefs(user).shuffleStyle !== 'classic') return null;
  if (['genre', 'fromYear', 'toYear'].some((k) => query.has(k))) return null;
  const size = Math.min(500, Math.max(1, Number(query.get('size') ?? 10) || 10));
  const folder = query.has('musicFolderId') ? Number(query.get('musicFolderId')) : undefined;
  if (folder !== undefined && !Number.isFinite(folder)) return null;

  const order = shuffleList(ctx.library.withUser(user.id, () => ctx.library.songIds(folder)), 'classic');
  if (!order.length) return null;
  const songs: NdSong[] = [];
  let gone = 0;
  for (let i = 0; i < order.length && songs.length < size; ) {
    const ids = order.slice(i, i + Math.min(AT_ONCE, size - songs.length));
    i += ids.length;
    const got = await Promise.all(ids.map((id) => ctx.navidrome.call<{ song?: NdSong }>(creds, 'getSong', { id }).catch(() => null)));
    for (const r of got) {
      if (r?.song) songs.push(r.song);
      // A few songs may have left the library since the last sync; many missing means it's out of date.
      else if (++gone > AT_ONCE) return null;
    }
  }
  return songs.length ? songs : null;
}
