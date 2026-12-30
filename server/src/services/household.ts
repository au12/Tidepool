import type { BlendMix, FamilyMember, FamilyPlaylist, FamilyPlaylistDetail, NowPlayingEntry, SubsonicSong } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { nowIso } from '../db/index.js';
import type { NdCreds } from '../integrations/navidrome.js';
import { badRequest, forbidden, notFound, unavailable } from '../lib/errors.js';
import type { UserRow } from '../security/sessions.js';

/** Who added a song to a family playlist. */
export interface FamilyAdded {
  song_id: string;
  user_id: string | null;
  added_at: string;
}

interface PlaylistRow {
  id: string;
  name: string;
  created_by: string | null;
  created_at: string;
}

/** Per-person fields that shouldn't leak from one person's view of a song into another's. */
const PERSONAL = ['starred', 'userRating', 'playCount', 'played', 'bookmarkPosition'];

function clean(song: SubsonicSong): SubsonicSong {
  const out = { ...song };
  for (const k of PERSONAL) delete out[k];
  return out;
}

function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/**
 * Things for the whole household:
 * - Family playlists: owned by the service account and public, so they show up in every
 *   Navidrome app too. Anyone can add; Tidepool remembers who added each song.
 * - Blend: one mix from the favorites of everyone who chose to share their listening.
 * - Playing now: what those people are listening to right now.
 */
export class HouseholdService {
  constructor(private ctx: Ctx) {}

  private service(): NdCreds {
    const c = this.ctx.users.serviceCreds('admin');
    if (!c) throw unavailable('Family playlists need the Navidrome service account (Admin → Settings).');
    return c;
  }

  private member(id: string | null): FamilyMember | null {
    if (!id) return null;
    const u = this.ctx.users.get(id);
    return u ? { id: u.id, name: u.name || u.username } : null;
  }

  private sharing(): UserRow[] {
    return this.ctx.db.all<UserRow>('SELECT * FROM users ORDER BY name').filter((u) => this.ctx.users.prefs(u).shareListening);
  }

  /* ------------------------------------------------------------ family playlists */

  private dto(row: PlaylistRow, songCount: number): FamilyPlaylist {
    const people = this.ctx.db.all<{ user_id: string }>(
      'SELECT user_id FROM family_playlist_items WHERE playlist_id = ? AND user_id IS NOT NULL GROUP BY user_id ORDER BY MIN(added_at)',
      row.id,
    );
    const last = this.ctx.db.get<{ t: string | null }>('SELECT MAX(added_at) AS t FROM family_playlist_items WHERE playlist_id = ?', row.id)?.t ?? null;
    return {
      id: row.id,
      name: row.name,
      songCount,
      createdBy: this.member(row.created_by),
      contributors: people.map((p) => this.member(p.user_id)).filter((m): m is FamilyMember => !!m),
      createdAt: row.created_at,
      updatedAt: last,
    };
  }

  async list(): Promise<FamilyPlaylist[]> {
    const rows = this.ctx.db.all<PlaylistRow>('SELECT * FROM family_playlists ORDER BY created_at DESC');
    if (!rows.length) return [];
    let counts = new Map<string, number>();
    try {
      counts = new Map((await this.ctx.navidrome.playlists(this.service())).map((p) => [p.id, p.songCount ?? 0]));
      // Deleted in Navidrome directly: forget it here too.
      for (const r of rows) if (!counts.has(r.id)) this.ctx.db.run('DELETE FROM family_playlists WHERE id = ?', r.id);
    } catch (err) {
      this.ctx.log.debug({ err }, 'family playlist counts unavailable');
      return rows.map((r) => this.dto(r, 0));
    }
    return rows.filter((r) => counts.has(r.id)).map((r) => this.dto(r, counts.get(r.id) ?? 0));
  }

  async create(user: UserRow, name: string, songIds: string[] = []): Promise<FamilyPlaylist> {
    const n = name.trim().slice(0, 100);
    if (!n) throw badRequest('Give the playlist a name.');
    const creds = this.service();
    const id = await this.ctx.navidrome.savePlaylist(creds, { name: n, songIds });
    await this.ctx.navidrome.call(creds, 'updatePlaylist', { playlistId: id, public: 'true', comment: 'Family playlist from Tidepool' });
    const now = nowIso();
    this.ctx.db.tx(() => {
      this.ctx.db.run('INSERT INTO family_playlists (id, name, created_by, created_at) VALUES (?, ?, ?, ?)', id, n, user.id, now);
      for (const s of songIds) this.ctx.db.run('INSERT INTO family_playlist_items (playlist_id, song_id, user_id, added_at) VALUES (?, ?, ?, ?)', id, s, user.id, now);
    });
    return this.dto(this.row(id), songIds.length);
  }

  /** Ids of the family playlists (they are Navidrome playlists too). */
  playlistIds(): Set<string> {
    return new Set(this.ctx.db.all<{ id: string }>('SELECT id FROM family_playlists').map((r) => r.id));
  }

  private row(id: string): PlaylistRow {
    const r = this.ctx.db.get<PlaylistRow>('SELECT * FROM family_playlists WHERE id = ?', id);
    if (!r) throw notFound('That family playlist is gone.');
    return r;
  }

  /** The songs as this person can see them (Navidrome hides songs from libraries they can't open). */
  async get(user: UserRow, id: string): Promise<FamilyPlaylistDetail> {
    const row = this.row(id);
    const creds = this.ctx.users.creds(user) ?? this.service();
    const pl = await this.ctx.navidrome.playlist(creds, id);
    if (!pl) throw notFound('That family playlist is gone.');
    const items = this.ctx.db.all<{ song_id: string; user_id: string | null; added_at: string }>(
      'SELECT song_id, user_id, added_at FROM family_playlist_items WHERE playlist_id = ? ORDER BY added_at',
      id,
    );
    const seen = new Map<string, number>();
    const songs = (pl.entry ?? []).map((e) => {
      const s = e as unknown as SubsonicSong;
      // The same song can be in twice; match each copy to the next "added" record for it.
      const k = seen.get(s.id) ?? 0;
      seen.set(s.id, k + 1);
      const who = items.filter((i) => i.song_id === s.id)[k];
      return { ...s, addedBy: this.member(who?.user_id ?? null), addedAt: who?.added_at ?? null };
    });
    return { ...this.dto(row, songs.length), songs };
  }

  /** The account that owns the family playlists, for changing one on someone's behalf. */
  creds(id: string): NdCreds {
    this.row(id);
    return this.service();
  }

  async add(user: UserRow, id: string, songIds: string[]): Promise<{ added: number }> {
    this.row(id);
    const pl = await this.ctx.navidrome.playlist(this.service(), id);
    if (!pl) throw notFound('That family playlist is gone.');
    const have = new Set((pl?.entry ?? []).map((e) => e.id));
    const fresh = [...new Set(songIds)].filter((s) => !have.has(s));
    if (!fresh.length) return { added: 0 };
    await this.ctx.navidrome.appendToPlaylist(this.service(), id, fresh);
    const now = nowIso();
    this.ctx.db.tx(() => {
      for (const s of fresh) this.ctx.db.run('INSERT INTO family_playlist_items (playlist_id, song_id, user_id, added_at) VALUES (?, ?, ?, ?)', id, s, user.id, now);
    });
    return { added: fresh.length };
  }

  /** Forgets who added these songs, once they're off the playlist. Returns it, for undo. */
  forgetAdded(id: string, songIds: string[]): FamilyAdded[] {
    const out: FamilyAdded[] = [];
    this.ctx.db.tx(() => {
      for (const s of new Set(songIds)) {
        out.push(...this.ctx.db.all<FamilyAdded>('SELECT song_id, user_id, added_at FROM family_playlist_items WHERE playlist_id = ? AND song_id = ?', id, s));
        this.ctx.db.run('DELETE FROM family_playlist_items WHERE playlist_id = ? AND song_id = ?', id, s);
      }
    });
    return out;
  }

  restoreAdded(id: string, rows: FamilyAdded[]): void {
    this.ctx.db.tx(() => {
      for (const r of rows) this.ctx.db.run('INSERT INTO family_playlist_items (playlist_id, song_id, user_id, added_at) VALUES (?, ?, ?, ?)', id, r.song_id, r.user_id, r.added_at);
    });
  }

  /** New order as song ids (drag to reorder); rewrites the playlist in that order. */
  async reorder(id: string, songIds: string[]): Promise<void> {
    const row = this.row(id);
    const creds = this.service();
    const pl = await this.ctx.navidrome.playlist(creds, id);
    const current = (pl?.entry ?? []).map((e) => e.id);
    if (current.length !== songIds.length || [...current].sort().join() !== [...songIds].sort().join()) {
      throw badRequest('The playlist changed while you were reordering it. Try again.');
    }
    await this.ctx.navidrome.savePlaylist(creds, { playlistId: id, name: row.name, songIds });
  }

  async rename(id: string, name: string): Promise<void> {
    this.row(id);
    const n = name.trim().slice(0, 100);
    if (!n) throw badRequest('Give the playlist a name.');
    await this.ctx.navidrome.call(this.service(), 'updatePlaylist', { playlistId: id, name: n });
    this.ctx.db.run('UPDATE family_playlists SET name = ? WHERE id = ?', n, id);
  }

  /** Only whoever made it (or an admin) can delete a family playlist. */
  async delete(user: UserRow, id: string): Promise<void> {
    const row = this.row(id);
    if (row.created_by && row.created_by !== user.id && !user.is_admin) throw forbidden('Only the person who made this playlist (or an admin) can delete it.');
    await this.ctx.navidrome.call(this.service(), 'deletePlaylist', { id }).catch((err: unknown) => {
      this.ctx.log.warn({ err }, 'deleting family playlist in Navidrome failed');
    });
    this.ctx.db.run('DELETE FROM family_playlists WHERE id = ?', id);
  }

  /* ------------------------------------------------------------ blend */

  /** Someone's favorites: starred songs, plus a few from the albums they play most. */
  private async favorites(u: UserRow): Promise<SubsonicSong[]> {
    const key = `blend:fav:${u.id}`;
    const cached = this.ctx.kv.get<SubsonicSong[]>(key);
    if (cached) return cached;
    const creds = this.ctx.users.creds(u);
    if (!creds) return [];
    const nd = this.ctx.navidrome;
    const starred = ((await nd.starred(creds).catch(() => ({ songs: [] }))).songs ?? []) as unknown as SubsonicSong[];
    const frequent = await nd.albumList(creds, 'frequent', 12).catch(() => []);
    const fromAlbums: SubsonicSong[] = [];
    for (const a of frequent) {
      const songs = (await nd.album(creds, a.id).catch(() => ({ songs: [] }))).songs as unknown as SubsonicSong[];
      const ranked = [...songs].sort((x, y) => Number(y.playCount ?? 0) - Number(x.playCount ?? 0));
      fromAlbums.push(...ranked.slice(0, 3));
    }
    const out = [...shuffle(starred).slice(0, 150), ...fromAlbums].map(clean);
    this.ctx.kv.set(key, out, 6 * 3600_000);
    return out;
  }

  /** Library ids someone can see, or null for all. */
  private librariesOf(u: UserRow): Set<number> | null {
    const raw = this.ctx.db.get<{ library_ids: string | null }>('SELECT library_ids FROM users WHERE id = ?', u.id)?.library_ids;
    if (!raw) return null;
    try {
      const ids = JSON.parse(raw) as number[];
      return Array.isArray(ids) ? new Set(ids.map(Number)) : null;
    } catch {
      return null;
    }
  }

  /** A mix of the viewer's favorites and everyone else's who shares, taking turns. */
  async blend(viewer: UserRow, withIds?: string[], size = 60): Promise<BlendMix> {
    const everyone = this.sharing();
    let members = everyone.filter((u) => u.id !== viewer.id && (!withIds?.length || withIds.includes(u.id)));
    members = [viewer, ...members];
    if (members.length < 2) {
      return { members: members.map((m) => this.member(m.id)!), songs: [], generatedAt: nowIso() };
    }
    const visible = this.librariesOf(viewer);
    const libOf = (songId: string) => this.ctx.db.get<{ library_id: number | null }>('SELECT library_id FROM library_tracks WHERE id = ?', songId)?.library_id ?? null;
    const pools = await Promise.all(
      members.map(async (m) => {
        const favs = await this.favorites(m);
        // Only songs the viewer can actually play.
        const ok = visible ? favs.filter((s) => {
          const lib = libOf(s.id);
          return lib === null || visible.has(lib);
        }) : favs;
        return { who: this.member(m.id)!, songs: shuffle([...ok]) };
      }),
    );
    // Songs more than one person loves go first.
    const count = new Map<string, number>();
    for (const p of pools) for (const s of new Set(p.songs.map((x) => x.id))) count.set(s, (count.get(s) ?? 0) + 1);
    const shared = new Set([...count].filter(([, n]) => n > 1).map(([id]) => id));
    const out: (SubsonicSong & { from: FamilyMember })[] = [];
    const used = new Set<string>();
    for (const p of pools) {
      for (const s of p.songs) {
        if (shared.has(s.id) && !used.has(s.id) && out.length < size / 4) {
          used.add(s.id);
          out.push({ ...s, from: p.who });
        }
      }
    }
    let progress = true;
    while (out.length < size && progress) {
      progress = false;
      for (const p of pools) {
        const next = p.songs.find((s) => !used.has(s.id));
        if (!next) continue;
        used.add(next.id);
        out.push({ ...next, from: p.who });
        progress = true;
        if (out.length >= size) break;
      }
    }
    return { members: pools.map((p) => p.who), songs: out, generatedAt: nowIso() };
  }

  /** People who share their listening, for the Blend picker. */
  sharers(viewer: UserRow): FamilyMember[] {
    return this.sharing()
      .filter((u) => u.id !== viewer.id)
      .map((u) => this.member(u.id)!)
      .filter(Boolean);
  }

  /* ------------------------------------------------------------ playing now */

  async nowPlaying(viewer: UserRow): Promise<NowPlayingEntry[]> {
    const sharing = new Map(this.sharing().map((u) => [u.username.toLowerCase(), u]));
    if (!sharing.size) return [];
    const creds = this.ctx.users.serviceCreds('read') ?? this.ctx.users.creds(viewer);
    if (!creds) return [];
    const r = await this.ctx.navidrome
      .call<{ nowPlaying?: { entry?: (SubsonicSong & { username?: string; minutesAgo?: number; playerName?: string })[] } }>(creds, 'getNowPlaying')
      .catch(() => ({ nowPlaying: { entry: [] } }));
    const out: NowPlayingEntry[] = [];
    const seen = new Set<string>();
    for (const e of r.nowPlaying?.entry ?? []) {
      const u = e.username ? sharing.get(e.username.toLowerCase()) : undefined;
      if (!u || u.id === viewer.id || seen.has(u.id)) continue;
      seen.add(u.id);
      const { username: _u, minutesAgo, playerName, ...song } = e;
      out.push({ member: this.member(u.id)!, song: clean(song as SubsonicSong), minutesAgo: minutesAgo ?? 0, player: playerName ?? null });
    }
    return out;
  }
}
