import type { Ctx } from '../context.js';
import type { NdCreds } from '../integrations/navidrome.js';
import { normArtist } from '../lib/normalize.js';
import type { UserRow } from '../security/sessions.js';

type Song = { id: string; artist?: string; artistId?: string; title?: string };

/**
 * Navidrome 0.65 no longer asks Last.fm by default, so getSimilarSongs often comes back empty, and
 * with it Radio, Mix and Autoplay. When it does, build the list from Tidal's similar artists that
 * are in the person's library (plus a few songs of the artist itself), the same source as Fans also like.
 */
export async function similarFromTidal(ctx: Ctx, user: UserRow, creds: NdCreds, id: string, count: number): Promise<Song[]> {
  const nd = ctx.navidrome;
  let artist = '';
  const song = await nd.call<{ song?: Song }>(creds, 'getSong', { id }).catch(() => null);
  if (song?.song?.artist) artist = song.song.artist;
  if (!artist) {
    const album = await nd.call<{ album?: { artist?: string } }>(creds, 'getAlbum', { id }).catch(() => null);
    artist = album?.album?.artist ?? '';
  }
  if (!artist) {
    const ar = await nd.call<{ artist?: { name?: string } }>(creds, 'getArtist', { id }).catch(() => null);
    artist = ar?.artist?.name ?? '';
  }
  if (!artist) return [];
  return ctx.library.withUser(user.id, async () => {
    const tidalArtist = await ctx.discovery.resolveArtist(artist);
    const similar = tidalArtist ? await ctx.tidal.similarArtists(tidalArtist.id, 30).catch(() => []) : [];
    const names = [artist, ...similar.filter((a) => ctx.library.hasArtist(a.name)).map((a) => a.name)].slice(0, 14);
    const out: Song[] = [];
    const seen = new Set<string>();
    for (const [i, name] of names.entries()) {
      const r = await nd.call<{ searchResult3?: { song?: Song[] } }>(creds, 'search3', { query: name, songCount: 30, albumCount: 0, artistCount: 0 }).catch(() => null);
      const want = normArtist(name);
      const songs = (r?.searchResult3?.song ?? []).filter((s) => normArtist(s.artist) === want && !seen.has(s.id) && s.id !== id);
      songs.sort(() => Math.random() - 0.5);
      for (const s of songs.slice(0, i === 0 ? 3 : 5)) {
        seen.add(s.id);
        out.push(s);
      }
    }
    // Interleave artists: shuffle, then avoid two songs by the same artist in a row where possible.
    out.sort(() => Math.random() - 0.5);
    for (let i = 1; i < out.length; i++) {
      if (out[i]!.artist !== out[i - 1]!.artist) continue;
      const j = out.findIndex((s, k) => k > i && s.artist !== out[i - 1]!.artist);
      if (j > 0) [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out.slice(0, count);
  });
}
