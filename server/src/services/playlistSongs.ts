import type { AlbumLink, PlaylistMembership, PlaylistRemoval, SongPlaylist } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { AppError } from '../lib/errors.js';
import { normArtist, normText } from '../lib/normalize.js';
import { NavidromeAuthError, type NdCreds, type NdPlaylist } from '../integrations/navidrome.js';
import type { UserRow } from '../security/sessions.js';

interface Cached {
  key: string;
  ids: string[];
  at: number;
}

/** Navidrome refills a smart playlist when someone opens it, so its songs are read again after this long. */
const SMART_TTL = 5 * 60_000;

const LINK_TTL = 30 * 24 * 3600_000;

function needCreds(): AppError {
  return new AppError(401, 'navidrome_auth', 'Sign in again with your Navidrome password.');
}

/** A playlist this person can add songs to: their own, not a smart playlist. */
export function editable(p: NdPlaylist, username: string): boolean {
  return (!p.owner || p.owner.toLowerCase() === username.toLowerCase()) && !p.readonly && !p.validUntil;
}

const isSmart = (p: NdPlaylist): boolean => !!p.validUntil;

/** Runs `fn` for every item, four at a time. */
async function eachOf<T>(items: T[], fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const worker = async () => {
    for (let x = queue.shift(); x !== undefined; x = queue.shift()) await fn(x);
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

/**
 * Which of your playlists already hold a song, and the rule that a playlist never holds the same
 * song twice. Every Tidepool client adds songs through the Subsonic passthrough, so the check
 * lives there and covers the web, the apps, CarPlay and Android Auto alike.
 */
export class PlaylistSongs {
  /** user id → playlist id → song ids, refreshed when Navidrome's `changed` or the count moves. */
  private cache = new Map<string, Map<string, Cached>>();

  constructor(private ctx: Ctx) {}

  private creds(user: UserRow): NdCreds {
    const c = this.ctx.users.creds(user);
    if (!c) throw needCreds();
    return c;
  }

  private async guard<T>(user: UserRow, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof NavidromeAuthError) {
        this.ctx.users.markCredsInvalid(user.id);
        throw needCreds();
      }
      throw err;
    }
  }

  private async contents(user: UserRow, creds: NdCreds, p: NdPlaylist): Promise<string[]> {
    const mine = this.cache.get(user.id) ?? new Map<string, Cached>();
    this.cache.set(user.id, mine);
    const key = `${p.changed ?? ''}|${p.songCount ?? 0}`;
    const hit = mine.get(p.id);
    if (hit && hit.key === key && p.changed && (!isSmart(p) || Date.now() - hit.at < SMART_TTL)) return hit.ids;
    const full = await this.ctx.navidrome.playlist(creds, p.id);
    const ids = (full?.entry ?? []).map((e) => e.id);
    mine.set(p.id, { key, ids, at: Date.now() });
    return ids;
  }

  forget(userId: string, playlistId?: string): void {
    if (!playlistId) this.cache.delete(userId);
    else this.cache.get(userId)?.delete(playlistId);
  }

  /** Your playlists, each with which of `songIds` it already has. */
  async membership(user: UserRow, songIds: string[]): Promise<PlaylistMembership[]> {
    const creds = this.creds(user);
    return this.guard(user, async () => {
      const all = (await this.ctx.navidrome.playlists(creds)).filter((p) => editable(p, creds.username) && !p.name.startsWith('⏳'));
      const want = new Set(songIds);
      const out: PlaylistMembership[] = [];
      await eachOf(all, async (p) => {
        const ids = want.size ? await this.contents(user, creds, p) : [];
        const has = [...new Set(ids.filter((id) => want.has(id)))];
        out.push({ id: p.id, name: p.name, songCount: p.songCount ?? ids.length, coverArt: p.coverArt ?? null, changed: p.changed ?? null, contains: has });
      });
      // Playlists that already hold the songs first, then the most recently changed.
      return out.sort((a, b) => b.contains.length - a.contains.length || (b.changed ?? '').localeCompare(a.changed ?? '') || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    });
  }

  /** Every playlist this person can see with the songs in it, by name: Show in playlist and Remove from playlist. */
  async all(user: UserRow): Promise<SongPlaylist[]> {
    const creds = this.creds(user);
    return this.guard(user, async () => {
      const lists = (await this.ctx.navidrome.playlists(creds)).filter((p) => !p.name.startsWith('⏳'));
      const family = this.ctx.household.playlistIds();
      const out: SongPlaylist[] = [];
      await eachOf(lists, async (p) => {
        const songIds = [...new Set(await this.contents(user, creds, p))];
        const mine = !p.owner || p.owner.toLowerCase() === creds.username.toLowerCase();
        const kind = family.has(p.id) ? 'family' : !mine ? 'shared' : isSmart(p) ? 'smart' : 'own';
        out.push({
          id: p.id,
          name: p.name,
          kind,
          owner: kind === 'shared' ? (p.owner ?? null) : null,
          coverArt: p.coverArt ?? null,
          songCount: p.songCount ?? songIds.length,
          removable: kind === 'family' || editable(p, creds.username),
          songIds,
        });
      });
      return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    });
  }

  /**
   * Takes songs out of playlists: your own, or family ones. Goes by song, not position, so it's
   * right even when the playlist changed since the client loaded it. One playlist failing doesn't
   * stop the others.
   */
  async remove(user: UserRow, songIds: string[], playlistIds: string[]): Promise<PlaylistRemoval> {
    const creds = this.creds(user);
    const gone = new Set(songIds);
    const family = this.ctx.household.playlistIds();
    const out: PlaylistRemoval = { removed: [], failed: [] };
    let firstError: unknown = null;
    await this.guard(user, async () => {
      for (const id of new Set(playlistIds)) {
        let name = '';
        try {
          const pl = await this.ctx.navidrome.playlist(creds, id);
          if (!pl) throw new AppError(404, 'not_found', 'That playlist is gone.');
          name = pl.name;
          let count: number;
          if (family.has(id)) count = await this.ctx.household.removeSongs(id, songIds);
          else {
            if (!editable(pl, creds.username)) throw new AppError(403, 'forbidden', 'Only the owner can change this playlist.');
            const idx = (pl.entry ?? []).map((e, i) => (gone.has(e.id) ? String(i) : null)).filter((i): i is string => i !== null);
            if (idx.length) await this.ctx.navidrome.call(creds, 'updatePlaylist', { playlistId: id, songIndexToRemove: idx });
            this.ctx.mirrors.songsRemoved(id, songIds);
            count = idx.length;
          }
          out.removed.push({ id, name, count });
        } catch (err) {
          if (err instanceof NavidromeAuthError) throw err;
          this.ctx.log.debug({ err, playlist: id }, 'removing songs from a playlist failed');
          firstError ??= err;
          out.failed.push({ id, name });
        } finally {
          this.forget(user.id, id);
        }
      }
    });
    if (!out.removed.length && firstError) throw firstError;
    return out;
  }

  /**
   * Rewrites a playlist write so it can't create duplicates. `params` is changed in place:
   * - createPlaylist: the song list keeps the first copy of each song.
   * - updatePlaylist: songs to add that the playlist (after any removals) already has are dropped.
   * Returns how many songs were left out.
   */
  async dedupe(user: UserRow, creds: NdCreds, method: string, params: Map<string, string[]>): Promise<number> {
    if (method === 'createPlaylist') {
      const ids = params.get('songId') ?? [];
      const unique = [...new Set(ids)];
      if (unique.length !== ids.length) params.set('songId', unique);
      const pid = params.get('playlistId')?.[0];
      if (pid) this.forget(user.id, pid);
      return ids.length - unique.length;
    }
    if (method !== 'updatePlaylist') return 0;
    const pid = params.get('playlistId')?.[0];
    const add = params.get('songIdToAdd') ?? [];
    if (!pid) return 0;
    this.forget(user.id, pid);
    if (!add.length) return 0;
    const pl = await this.ctx.navidrome.playlist(creds, pid);
    const current = (pl?.entry ?? []).map((e) => e.id);
    const drop = new Set((params.get('songIndexToRemove') ?? []).map(Number));
    const have = new Set(current.filter((_, i) => !drop.has(i)));
    const keep: string[] = [];
    for (const id of add) {
      if (have.has(id)) continue;
      have.add(id);
      keep.push(id);
    }
    if (keep.length) params.set('songIdToAdd', keep);
    else params.delete('songIdToAdd');
    return add.length - keep.length;
  }

  /**
   * The car playlist works like an inbox: once one of its songs is added to another playlist,
   * it leaves the car playlist. Called after a successful add; never throws.
   */
  async afterAdd(user: UserRow, creds: NdCreds, playlistId: string | undefined, added: string[]): Promise<void> {
    if (playlistId && added.length) this.ctx.mirrors.songsAdded(playlistId, added);
    const car = this.ctx.users.prefs(user).carPlaylistId;
    if (!car || !playlistId || playlistId === car || !added.length) return;
    try {
      const pl = await this.ctx.navidrome.playlist(creds, car);
      if (!pl) return;
      const moved = new Set(added);
      const idx = (pl.entry ?? []).map((e, i) => (moved.has(e.id) ? String(i) : null)).filter((i): i is string => i !== null);
      if (!idx.length) return;
      await this.ctx.navidrome.call(creds, 'updatePlaylist', { playlistId: car, songIndexToRemove: idx });
      this.forget(user.id, car);
    } catch (err) {
      this.ctx.log.debug({ err }, 'car playlist tidy-up failed');
    }
  }

  /** Remove second and later copies of any song. Returns how many were removed. */
  async removeDuplicates(user: UserRow, playlistId: string): Promise<number> {
    const creds = this.creds(user);
    return this.guard(user, async () => {
      const pl = await this.ctx.navidrome.playlist(creds, playlistId);
      if (!pl) throw new AppError(404, 'not_found', 'That playlist is gone.');
      if (!editable(pl, creds.username)) throw new AppError(403, 'forbidden', 'Only the owner can change this playlist.');
      const seen = new Set<string>();
      const extra: string[] = [];
      (pl.entry ?? []).forEach((e, i) => {
        if (seen.has(e.id)) extra.push(String(i));
        seen.add(e.id);
      });
      if (extra.length) await this.ctx.navidrome.call(creds, 'updatePlaylist', { playlistId, songIndexToRemove: extra });
      this.forget(user.id, playlistId);
      return extra.length;
    });
  }

  /* ---------------------------------------------------------------- library ↔ Tidal */

  /** The Tidal release for a library album (same title and main artist), cached for 30 days. */
  async tidalAlbum(user: UserRow, albumId: string): Promise<AlbumLink> {
    const cached = this.ctx.kv.get<{ tidalId: string | null; total: number; at: number }>(`lt:tidal:${albumId}`);
    if (cached && Date.now() - cached.at < LINK_TTL) return { tidalId: cached.tidalId, total: cached.total };
    const creds = this.creds(user);
    const { album, songs } = await this.guard(user, () => this.ctx.navidrome.album(creds, albumId));
    const artist = album.artist ?? songs[0]?.displayAlbumArtist ?? songs[0]?.artist ?? '';
    const res = await this.ctx.tidal.search(`${artist} ${album.name}`, 10);
    const wantT = normText(album.name);
    const wantA = normArtist(artist);
    const count = album.songCount ?? songs.length;
    let cands = res.albums.filter((x) => normText(x.title) === wantT && x.artists.some((a) => normArtist(a.name) === wantA));
    // Looser second pass: the title alone, when the artist is spelled differently ("&" vs "and").
    if (!cands.length) cands = res.albums.filter((x) => normText(x.title) === wantT);
    cands.sort((x, y) => {
      const xo = x.numberOfTracks >= count ? 0 : 1;
      const yo = y.numberOfTracks >= count ? 0 : 1;
      return xo - yo || x.numberOfTracks - y.numberOfTracks;
    });
    const best = cands[0];
    const link = { tidalId: best?.id ?? null, total: best?.numberOfTracks ?? 0, at: Date.now() };
    this.ctx.kv.set(`lt:tidal:${albumId}`, link, LINK_TTL * 2);
    return { tidalId: link.tidalId, total: link.total };
  }

  /** The Tidal artist for a library artist, by name. */
  async tidalArtist(user: UserRow, artistId: string): Promise<{ tidalId: string | null }> {
    const cached = this.ctx.kv.get<{ tidalId: string | null }>(`tidal-artist:${artistId}`);
    if (cached) return cached;
    const creds = this.creds(user);
    const r = await this.guard(user, () => this.ctx.navidrome.call<{ artist?: { name?: string } }>(creds, 'getArtist', { id: artistId }));
    const name = r.artist?.name ?? '';
    if (!name) return { tidalId: null };
    const res = await this.ctx.tidal.search(name, 10);
    const want = normArtist(name);
    const hit = res.artists.find((a) => normArtist(a.name) === want);
    const out = { tidalId: hit?.id ?? null };
    this.ctx.kv.set(`tidal-artist:${artistId}`, out, LINK_TTL);
    return out;
  }
}
