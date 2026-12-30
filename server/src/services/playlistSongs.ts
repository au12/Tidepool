import { randomUUID } from 'node:crypto';
import type { AlbumLink, PlaylistChange, PlaylistMembership, SongPlaylist } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { TtlCache } from '../lib/cache.js';
import { AppError } from '../lib/errors.js';
import { normArtist, normText } from '../lib/normalize.js';
import { NavidromeAuthError, type NdCreds, type NdPlaylist } from '../integrations/navidrome.js';
import type { UserRow } from '../security/sessions.js';
import type { FamilyAdded } from './household.js';

interface Cached {
  key: string;
  ids: string[];
  at: number;
}

/** What was taken out of one playlist, so it can be put back where it was. */
interface Taken {
  playlistId: string;
  name: string;
  family: boolean;
  songs: { id: string; index: number }[];
  added: FamilyAdded[];
}

/** Navidrome refills a smart playlist when someone opens it, so its songs are read again after this long. */
const SMART_TTL = 5 * 60_000;
/** Song lists are kept in the database this long, so they're ready right after a restart. */
const KEEP = 30 * 24 * 3600_000;
const UNDO_FOR = 30 * 60_000;

const LINK_TTL = 30 * 24 * 3600_000;

function needCreds(): AppError {
  return new AppError(401, 'navidrome_auth', 'Sign in again with your Navidrome password.');
}

/** A playlist this person can add songs to: their own, not a smart playlist. */
export function editable(p: NdPlaylist, username: string): boolean {
  return (!p.owner || p.owner.toLowerCase() === username.toLowerCase()) && !p.readonly && !p.validUntil;
}

/** Navidrome gives `validUntil` once a smart playlist has been filled; before that, your own read-only one is smart. */
const isSmart = (p: NdPlaylist, username?: string): boolean => !!p.validUntil || (!!p.readonly && !!p.owner && p.owner.toLowerCase() === username?.toLowerCase());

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
  /** `user/playlist` → its song ids, refreshed when Navidrome's `changed` or the count moves. Also kept in the database. */
  private cache = new Map<string, Cached>();
  /** Playlists being read right now, so a second menu doesn't ask Navidrome again. */
  private reading = new Map<string, Promise<string[]>>();
  /** The last change to each playlist. Changes go by position, so they have to happen one after another. */
  private busy = new Map<string, Promise<unknown>>();
  private undos = new TtlCache<{ userId: string; lists: Taken[] }>(500, UNDO_FOR);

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

  private known(user: UserRow, playlistId: string): Cached | undefined {
    const k = `${user.id}/${playlistId}`;
    const hit = this.cache.get(k) ?? this.ctx.kv.get<Cached>(`playlist-songs:${k}`);
    if (hit) this.cache.set(k, hit);
    return hit;
  }

  private read(user: UserRow, creds: NdCreds, p: NdPlaylist, key: string): Promise<string[]> {
    const k = `${user.id}/${p.id}`;
    const running = this.reading.get(`${k}|${key}`);
    if (running) return running;
    const job = this.ctx.navidrome
      .playlist(creds, p.id)
      .then((full) => {
        const c: Cached = { key, ids: (full?.entry ?? []).map((e) => e.id), at: Date.now() };
        this.cache.set(k, c);
        this.ctx.kv.set(`playlist-songs:${k}`, c, KEEP);
        return c.ids;
      })
      .finally(() => this.reading.delete(`${k}|${key}`));
    this.reading.set(`${k}|${key}`, job);
    return job;
  }

  /**
   * The songs on a playlist. When Navidrome doesn't answer, the last known ones; null when there are
   * none, never an empty list that looks like the truth.
   */
  private async contents(user: UserRow, creds: NdCreds, p: NdPlaylist): Promise<string[] | null> {
    const key = `${p.changed ?? ''}|${p.songCount ?? 0}`;
    const hit = this.known(user, p.id);
    if (hit && p.changed && isSmart(p, creds.username)) {
      // Refilling one can be slow in a big library: answer with what's known and look again meanwhile.
      if (hit.key !== key || Date.now() - hit.at >= SMART_TTL) void this.read(user, creds, p, key).catch(() => {});
      return hit.ids;
    }
    if (hit && hit.key === key && p.changed) return hit.ids;
    try {
      return await this.read(user, creds, p, key);
    } catch (err) {
      if (err instanceof NavidromeAuthError) throw err;
      this.ctx.log.warn({ err, playlist: p.name }, 'could not read the songs of a playlist');
      return hit?.ids ?? null;
    }
  }

  forget(userId: string, playlistId?: string): void {
    for (const k of [...this.cache.keys()]) {
      if (k === `${userId}/${playlistId}` || (!playlistId && k.startsWith(`${userId}/`))) this.stale(k);
    }
  }

  /** Read it again next time, but keep the songs in case Navidrome doesn't answer then. */
  private stale(k: string): void {
    const c = this.cache.get(k);
    if (!c) return;
    c.key = '';
    this.ctx.kv.set(`playlist-songs:${k}`, c, KEEP);
  }

  /** Runs changes to one playlist one after another. */
  private async queued<T>(playlistId: string, fn: () => Promise<T>): Promise<T> {
    const before = this.busy.get(playlistId) ?? Promise.resolve();
    const run = before.catch(() => {}).then(fn);
    this.busy.set(playlistId, run);
    try {
      return await run;
    } finally {
      if (this.busy.get(playlistId) === run) this.busy.delete(playlistId);
    }
  }

  /** Your playlists, each with which of `songIds` it already has. */
  async membership(user: UserRow, songIds: string[]): Promise<PlaylistMembership[]> {
    const creds = this.creds(user);
    return this.guard(user, async () => {
      const all = (await this.ctx.navidrome.playlists(creds)).filter((p) => editable(p, creds.username) && !p.name.startsWith('⏳'));
      const want = [...new Set(songIds)];
      const copies = this.ctx.library.otherCopies(want);
      const out: PlaylistMembership[] = [];
      await eachOf(all, async (p) => {
        const ids = new Set(want.length ? await this.contents(user, creds, p) : []);
        const has = want.filter((id) => ids.has(id) || copies.get(id)?.some((c) => ids.has(c)));
        out.push({ id: p.id, name: p.name, songCount: p.songCount ?? ids.size, coverArt: p.coverArt ?? null, changed: p.changed ?? null, contains: has });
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
        const known = await this.contents(user, creds, p);
        const songs = new Set(known);
        const copies: Record<string, string> = {};
        for (const [id, others] of this.ctx.library.otherCopies(songs)) for (const c of others) if (!songs.has(c)) copies[c] ??= id;
        const mine = !p.owner || p.owner.toLowerCase() === creds.username.toLowerCase();
        const kind = family.has(p.id) ? 'family' : !mine ? 'shared' : isSmart(p, creds.username) ? 'smart' : 'own';
        out.push({
          id: p.id,
          name: p.name,
          kind,
          owner: kind === 'shared' ? (p.owner ?? null) : null,
          coverArt: p.coverArt ?? null,
          songCount: p.songCount ?? songs.size,
          removable: kind === 'family' || editable(p, creds.username),
          changed: p.changed ?? null,
          songIds: [...songs, ...Object.keys(copies)],
          copies,
          ...(known ? {} : { problem: true }),
        });
      });
      return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    });
  }

  /** A playlist this person may change, read fresh, with the account to change it with. */
  private async open(user: UserRow, id: string): Promise<{ pl: NdPlaylist; creds: NdCreds; family: boolean }> {
    const family = this.ctx.household.playlistIds().has(id);
    const mine = this.creds(user);
    const creds = family ? this.ctx.household.creds(id) : mine;
    const pl = await this.ctx.navidrome.playlist(creds, id);
    if (!pl) throw new AppError(404, 'not_found', 'That playlist is gone.');
    if (!family && !editable(pl, mine.username)) {
      const own = !pl.owner || pl.owner.toLowerCase() === mine.username.toLowerCase();
      throw new AppError(403, 'forbidden', own ? 'A smart playlist fills itself, so its songs can’t be changed by hand.' : 'Only the owner can change this playlist.');
    }
    return { pl, creds, family };
  }

  /** Takes the songs at these positions out of an open playlist. */
  private async takeOut(o: { pl: NdPlaylist; creds: NdCreds; family: boolean }, at: number[]): Promise<Taken> {
    const entry = o.pl.entry ?? [];
    const songs = [...new Set(at)].sort((a, b) => a - b).map((index) => ({ id: entry[index]!.id, index }));
    const taken: Taken = { playlistId: o.pl.id, name: o.pl.name, family: o.family, songs, added: [] };
    if (!songs.length) return taken;
    await this.ctx.navidrome.call(o.creds, 'updatePlaylist', { playlistId: o.pl.id, songIndexToRemove: songs.map((s) => String(s.index)) });
    const drop = new Set(at);
    const left = new Set(entry.filter((_, i) => !drop.has(i)).map((e) => e.id));
    const gone = songs.map((s) => s.id).filter((id) => !left.has(id));
    if (o.family) taken.added = this.ctx.household.forgetAdded(o.pl.id, gone);
    else this.ctx.mirrors.songsRemoved(o.pl.id, this.withCopies(gone));
    return taken;
  }

  private withCopies(songIds: string[]): string[] {
    return [...new Set([...songIds, ...[...this.ctx.library.otherCopies(songIds).values()].flat()])];
  }

  /**
   * Puts songs on playlists and takes them off others: your own, or family ones. Goes by song, not
   * position, and counts another copy of a song as the same song. A playlist never gets a song it
   * has. One playlist failing doesn't stop the rest.
   */
  async change(user: UserRow, songIds: string[], add: string[], remove: string[]): Promise<PlaylistChange> {
    const mine = this.creds(user);
    const songs = [...new Set(songIds)];
    const copies = this.ctx.library.otherCopies(songs);
    const same = (id: string) => [id, ...(copies.get(id) ?? [])];
    const out: PlaylistChange = { added: [], removed: [], failed: [], undo: null };
    const lists: Taken[] = [];
    let firstError: unknown = null;
    const each = (ids: string[], fn: (id: string) => Promise<void>) =>
      eachOf([...new Set(ids)], async (id) => {
        try {
          await this.queued(id, () => fn(id));
        } catch (err) {
          if (err instanceof NavidromeAuthError) throw err;
          this.ctx.log.warn({ err, playlist: id }, 'changing a playlist failed');
          firstError ??= err;
          out.failed.push({ id, name: '', message: err instanceof AppError ? err.message : 'Something went wrong.' });
        } finally {
          this.forget(user.id, id);
        }
      });
    await this.guard(user, async () => {
      await each(remove, async (id) => {
        const o = await this.open(user, id);
        const gone = new Set(songs.flatMap(same));
        const taken = await this.takeOut(o, (o.pl.entry ?? []).flatMap((e, i) => (gone.has(e.id) ? [i] : [])));
        if (taken.songs.length) lists.push(taken);
        out.removed.push({ id, name: o.pl.name, count: taken.songs.length });
      });
      await each(add, async (id) => {
        const o = await this.open(user, id);
        const have = new Set((o.pl.entry ?? []).map((e) => e.id));
        const fresh = songs.filter((s) => !same(s).some((c) => have.has(c)));
        if (fresh.length) {
          if (o.family) await this.ctx.household.add(user, id, fresh);
          else {
            await this.ctx.navidrome.appendToPlaylist(mine, id, fresh);
            await this.afterAdd(user, mine, id, fresh);
          }
        }
        out.added.push({ id, name: o.pl.name, count: fresh.length });
      });
    });
    if (!out.removed.length && !out.added.length && firstError) throw firstError;
    out.undo = this.remember(user, lists);
    return out;
  }

  /**
   * Takes songs out of one playlist by their place in it, so another copy of a song stays. `songId`
   * guards against a playlist that changed since the client loaded it: then the nearest one goes.
   */
  async removeAt(user: UserRow, playlistId: string, items: { index: number; songId: string }[]): Promise<PlaylistChange> {
    return this.guard(user, () =>
      this.queued(playlistId, async () => {
        const o = await this.open(user, playlistId);
        const entry = o.pl.entry ?? [];
        const at = new Set<number>();
        for (const { index, songId } of items) {
          const places = entry.flatMap((e, i) => (e.id === songId && !at.has(i) ? [i] : []));
          places.sort((a, b) => Math.abs(a - index) - Math.abs(b - index));
          if (places.length) at.add(places[0]!);
        }
        try {
          const taken = await this.takeOut(o, [...at]);
          return {
            added: [],
            removed: [{ id: playlistId, name: o.pl.name, count: taken.songs.length }],
            failed: [],
            undo: this.remember(user, taken.songs.length ? [taken] : []),
          };
        } finally {
          this.forget(user.id, playlistId);
        }
      }),
    );
  }

  private remember(user: UserRow, lists: Taken[]): string | null {
    if (!lists.length) return null;
    const id = randomUUID();
    this.undos.set(id, { userId: user.id, lists });
    return id;
  }

  /** Puts removed songs back where they were. */
  async undo(user: UserRow, id: string): Promise<PlaylistChange> {
    const u = this.undos.get(id);
    if (!u || u.userId !== user.id) throw new AppError(410, 'expired', 'It’s too late to undo that. Add the song again instead.');
    this.undos.delete(id);
    const out: PlaylistChange = { added: [], removed: [], failed: [], undo: null };
    await this.guard(user, async () => {
      for (const t of u.lists) {
        await this.queued(t.playlistId, async () => {
          const o = await this.open(user, t.playlistId);
          const ids = (o.pl.entry ?? []).map((e) => e.id);
          const end = ids.length;
          for (const s of t.songs) ids.splice(Math.min(s.index, ids.length), 0, s.id);
          // Back at the end: just add them. Otherwise write the list again in the right order, unless
          // Navidrome is hiding songs in it (a missing file, a library this person can't see): those
          // would be lost, so then they go at the end.
          const total = (await this.ctx.navidrome.playlists(o.creds)).find((p) => p.id === t.playlistId)?.songCount ?? 0;
          if (total > end || t.songs.every((s) => s.index >= end)) await this.ctx.navidrome.appendToPlaylist(o.creds, t.playlistId, t.songs.map((s) => s.id));
          else await this.ctx.navidrome.savePlaylist(o.creds, { playlistId: t.playlistId, name: o.pl.name, songIds: ids });
          if (t.family) this.ctx.household.restoreAdded(t.playlistId, t.added);
          else this.ctx.mirrors.songsAdded(t.playlistId, this.withCopies(t.songs.map((s) => s.id)));
          this.forget(user.id, t.playlistId);
          out.added.push({ id: t.playlistId, name: o.pl.name, count: t.songs.length });
        });
      }
    });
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
