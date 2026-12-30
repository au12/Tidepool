import { AsyncLocalStorage } from 'node:async_hooks';
import type { Album, Artist, LibraryStatus, Track } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { nowIso } from '../db/index.js';
import { normArtist, normIsrc, normText } from '../lib/normalize.js';
import type { NdSong } from '../integrations/navidrome.js';

interface LtRow {
  id: string;
  album_id: string | null;
  duration: number | null;
  n_title: string;
  n_album: string;
  isrc: string | null;
}

const PAGE = 500;

/**
 * Whose library a lookup is for. Set per request (from the signed-in person) and around
 * per-person background work, so "in your library" only counts Navidrome libraries that
 * person can see. No scope means everything.
 */
export const libraryScope = new AsyncLocalStorage<{ userId: string | null }>();

/** SQL filter for a set of library ids; songs with an unknown library always count. */
function libFilter(libs: number[] | null, col = 'library_id'): { sql: string; params: number[] } {
  if (!libs) return { sql: '', params: [] };
  if (!libs.length) return { sql: ` AND ${col} IS NULL`, params: [] };
  return { sql: ` AND (${col} IS NULL OR ${col} IN (${libs.map(() => '?').join(',')}))`, params: libs };
}

/** Two copies of a song may differ in length by this many seconds. */
const SAME_LENGTH = 4;

interface Twin {
  id: string;
  duration: number | null;
  library_id: number | null;
}

/**
 * Local mirror of the Navidrome library, used to badge Tidal results as
 * "in your library" and to find Navidrome song ids for playlist mirroring.
 */
export class LibraryService {
  private syncing = false;
  private syncProgress = 0;
  /** Songs the library has more than once (album, single, best-of...), grouped; rebuilt after the library changes. */
  private twins: Map<string, Twin[]> | null = null;

  constructor(private ctx: Ctx) {}

  get isSyncing(): boolean {
    return this.syncing;
  }

  stats(): { tracks: number; albums: number; artists: number; lastSyncAt: string | null; syncing: boolean } {
    const t = this.ctx.db.get<{ tracks: number; albums: number }>('SELECT COUNT(*) AS tracks, COUNT(DISTINCT album_id) AS albums FROM library_tracks');
    const a = this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM library_artists');
    return {
      tracks: t?.tracks ?? 0,
      albums: t?.albums ?? 0,
      artists: a?.n ?? 0,
      lastSyncAt: this.ctx.kv.get<string>('library:lastSync') ?? null,
      syncing: this.syncing,
    };
  }

  /** Run `fn` with lookups scoped to what this person can see in Navidrome. */
  withUser<T>(userId: string, fn: () => T): T {
    return libraryScope.run({ userId }, fn);
  }

  /** Library ids the current person can see, or null for all. */
  private scope(): number[] | null {
    const userId = libraryScope.getStore()?.userId;
    if (!userId) return null;
    const raw = this.ctx.db.get<{ library_ids: string | null }>('SELECT library_ids FROM users WHERE id = ?', userId)?.library_ids;
    if (!raw) return null;
    try {
      const ids = JSON.parse(raw) as unknown;
      return Array.isArray(ids) ? ids.map(Number).filter(Number.isFinite) : null;
    } catch {
      return null;
    }
  }

  /** Navidrome libraries, as last seen by the service account. One entry (or none) means a single library. */
  folders(): { id: number; name: string }[] {
    return this.ctx.kv.get<{ id: number; name: string }[]>('library:folders') ?? [];
  }

  private async loadFolders(creds: NonNullable<ReturnType<Ctx['users']['serviceCreds']>>): Promise<{ id: number; name: string }[]> {
    try {
      const f = await this.ctx.navidrome.musicFolders(creds);
      this.ctx.kv.set('library:folders', f);
      return f;
    } catch (err) {
      this.ctx.log.debug({ err }, 'getMusicFolders failed; treating Navidrome as one library');
      return this.folders();
    }
  }

  /** Library ids to query one by one (undefined = no filter, for a single library). */
  private folderPasses(): (number | undefined)[] {
    const f = this.folders();
    return f.length > 1 ? f.map((x) => x.id) : [undefined];
  }

  private libraryIdFor(pass: number | undefined): number | null {
    if (pass !== undefined) return pass;
    const f = this.folders();
    return f.length === 1 ? f[0]!.id : null;
  }

  /** Remember which libraries a person can see, using their own Navidrome sign-in. */
  async refreshUserLibraries(userId: string): Promise<void> {
    const user = this.ctx.users.get(userId);
    const creds = user && this.ctx.users.creds(user);
    if (!creds) return;
    try {
      const ids = (await this.ctx.navidrome.musicFolders(creds)).map((f) => f.id).sort((a, b) => a - b);
      this.ctx.db.run('UPDATE users SET library_ids = ? WHERE id = ?', JSON.stringify(ids), userId);
    } catch (err) {
      this.ctx.log.debug({ err, user: user?.username }, 'could not read the libraries this person can see');
    }
  }

  private upsertSongs(songs: NdSong[], seenAt: string, libraryId: number | null): void {
    this.twins = null;
    const db = this.ctx.db;
    db.tx(() => {
      for (const s of songs) {
        const albumArtist = s.albumArtists?.[0]?.name ?? s.displayAlbumArtist ?? s.artist ?? '';
        const isrc = (s.isrc ?? []).map(normIsrc).filter(Boolean).join(',') || null;
        db.run(
          `INSERT INTO library_tracks (id, title, artist, album, album_artist, album_id, artist_id, duration, track_no, disc_no, year, isrc, mbid,
             n_title, n_artist, n_album, n_album_artist, seen_at, library_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET title = excluded.title, artist = excluded.artist, album = excluded.album,
             album_artist = excluded.album_artist, album_id = excluded.album_id, artist_id = excluded.artist_id,
             duration = excluded.duration, track_no = excluded.track_no, disc_no = excluded.disc_no, year = excluded.year,
             isrc = excluded.isrc, mbid = excluded.mbid, n_title = excluded.n_title, n_artist = excluded.n_artist,
             n_album = excluded.n_album, n_album_artist = excluded.n_album_artist, seen_at = excluded.seen_at,
             library_id = COALESCE(excluded.library_id, library_tracks.library_id)`,
          s.id,
          s.title,
          s.artist ?? null,
          s.album ?? null,
          albumArtist || null,
          s.albumId ?? null,
          s.artistId ?? null,
          s.duration ?? null,
          s.track ?? null,
          s.discNumber ?? null,
          s.year ?? null,
          isrc,
          s.musicBrainzId || null,
          normText(s.title),
          normArtist(s.artist),
          normText(s.album),
          normArtist(albumArtist),
          seenAt,
          libraryId,
        );
      }
    });
  }

  private rebuildArtists(): void {
    const db = this.ctx.db;
    db.tx(() => {
      db.run('DELETE FROM library_artists');
      db.run(
        `INSERT INTO library_artists (n_name, name, navidrome_id, tracks, albums)
         SELECT n_album_artist, MAX(album_artist), MAX(artist_id), COUNT(*), COUNT(DISTINCT album_id)
         FROM library_tracks WHERE n_album_artist != '' GROUP BY n_album_artist`,
      );
      db.run(
        `INSERT INTO library_artists (n_name, name, navidrome_id, tracks, albums)
         SELECT n_artist, MAX(artist), MAX(artist_id), COUNT(*), COUNT(DISTINCT album_id)
         FROM library_tracks WHERE n_artist != '' GROUP BY n_artist
         ON CONFLICT(n_name) DO UPDATE SET tracks = MAX(library_artists.tracks, excluded.tracks)`,
      );
    });
  }

  /** Full sync of every song via search3(""), paged. Removes songs Navidrome no longer has. */
  async sync(): Promise<{ tracks: number }> {
    if (this.syncing) return { tracks: 0 };
    const creds = this.ctx.users.serviceCreds('read');
    if (!creds || !this.ctx.navidrome.configured) {
      this.ctx.log.info('library sync skipped: no Navidrome service credentials yet (an admin signing in provides them)');
      return { tracks: 0 };
    }
    this.syncing = true;
    this.syncProgress = 0;
    const started = nowIso();
    let total = 0;
    try {
      await this.loadFolders(creds);
      for (const pass of this.folderPasses()) {
        const libraryId = this.libraryIdFor(pass);
        for (let offset = 0; ; offset += PAGE) {
          const songs = await this.ctx.navidrome.searchSongs(creds, '""', PAGE, offset, pass);
          if (songs.length === 0) break;
          this.upsertSongs(songs, started, libraryId);
          total += songs.length;
          this.syncProgress = total;
          if (songs.length < PAGE) break;
        }
      }
      for (const u of this.ctx.db.all<{ id: string }>('SELECT id FROM users WHERE creds_valid = 1')) await this.refreshUserLibraries(u.id);
      // Only prune when the sync clearly succeeded (protects against a transient empty response)
      if (total > 0) this.ctx.db.run('DELETE FROM library_tracks WHERE seen_at < ?', started);
      this.twins = null;
      this.rebuildArtists();
      this.ctx.kv.set('library:lastSync', nowIso());
      this.ctx.log.info({ tracks: total }, 'library sync complete');
      return { tracks: total };
    } finally {
      this.syncing = false;
    }
  }

  /** Targeted refresh after a download: search Navidrome for the new album/track names. */
  async refreshFor(queries: string[]): Promise<number> {
    const creds = this.ctx.users.serviceCreds('read');
    if (!creds) return 0;
    let n = 0;
    const seen = nowIso();
    for (const q of [...new Set(queries.map((s) => s.trim()).filter(Boolean))].slice(0, 6)) {
      for (const pass of this.folderPasses()) {
        try {
          const r = await this.ctx.navidrome.search(creds, q, { song: 200, album: 0, artist: 0 }, pass);
          if (r.songs.length) {
            this.upsertSongs(r.songs, seen, this.libraryIdFor(pass));
            n += r.songs.length;
          }
        } catch (err) {
          this.ctx.log.debug({ err, q }, 'library refresh query failed');
        }
      }
    }
    if (n) this.rebuildArtists();
    return n;
  }

  /**
   * Look up specific songs in Navidrome so freshly scanned tracks are known before the
   * nightly full sync (a playlist download spans many albums, so title searches miss them).
   */
  async refreshTracks(tracks: Pick<Track, 'title' | 'artists'>[], max = 60): Promise<number> {
    const creds = this.ctx.users.serviceCreds('read');
    if (!creds) return 0;
    let n = 0;
    const seen = nowIso();
    for (const t of tracks.slice(0, max)) {
      const q = `${t.artists[0]?.name ?? ''} ${t.title}`.replace(/[()[\]"]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!q) continue;
      for (const pass of this.folderPasses()) {
        try {
          const songs = await this.ctx.navidrome.searchSongs(creds, q, 10, 0, pass);
          if (songs.length) {
            this.upsertSongs(songs, seen, this.libraryIdFor(pass));
            n += songs.length;
          }
        } catch (err) {
          this.ctx.log.debug({ err, q }, 'library track refresh failed');
        }
      }
    }
    if (n) this.rebuildArtists();
    return n;
  }

  /** Ids of every song the current person can see (or those in one of their libraries), by title. */
  songIds(folder?: number): string[] {
    const lib = libFilter(this.scope());
    const one = folder === undefined ? { sql: '', params: [] } : libFilter([folder]);
    return this.ctx.db
      .all<{ id: string }>(`SELECT id FROM library_tracks WHERE 1 = 1${lib.sql}${one.sql} ORDER BY n_title, id`, ...lib.params, ...one.params)
      .map((r) => r.id);
  }

  /* ------------------------------------------------------------ matching */

  private trackCandidates(t: { title: string; artists: { name: string }[] }): LtRow[] {
    const nTitle = normText(t.title);
    if (!nTitle) return [];
    const artists = t.artists.map((a) => normArtist(a.name)).filter(Boolean);
    if (artists.length === 0) return [];
    const placeholders = artists.map(() => '?').join(',');
    const lib = libFilter(this.scope());
    return this.ctx.db.all<LtRow>(
      `SELECT id, album_id, duration, n_title, n_album, isrc FROM library_tracks
       WHERE n_title = ? AND (n_artist IN (${placeholders}) OR n_album_artist IN (${placeholders}))${lib.sql} LIMIT 25`,
      nTitle,
      ...artists,
      ...artists,
      ...lib.params,
    );
  }

  /**
   * The other copies of these songs that this person can see: the same song on another album, a
   * single or in a second library. Same rule as for Tidal matches: title, main artist and length.
   */
  otherCopies(songIds: Iterable<string>): Map<string, string[]> {
    if (!this.twins) {
      this.twins = new Map();
      const groups = new Map<string, Twin[]>();
      const rows = this.ctx.db.all<Twin & { n_artist: string; n_title: string }>(
        `SELECT t.id, t.duration, t.library_id, t.n_artist, t.n_title FROM library_tracks t
         JOIN (SELECT n_artist, n_title FROM library_tracks WHERE n_artist <> '' AND n_title <> '' GROUP BY n_artist, n_title HAVING COUNT(*) > 1) d
           ON d.n_artist = t.n_artist AND d.n_title = t.n_title`,
      );
      for (const row of rows) {
        const key = `${row.n_artist}\n${row.n_title}`;
        const g = groups.get(key) ?? [];
        groups.set(key, g);
        g.push({ id: row.id, duration: row.duration, library_id: row.library_id });
        this.twins.set(row.id, g);
      }
    }
    const libs = this.scope();
    const out = new Map<string, string[]>();
    for (const id of songIds) {
      const group = this.twins.get(id);
      const me = group?.find((x) => x.id === id);
      if (!group || !me) continue;
      const others = group.filter(
        (x) =>
          x.id !== id &&
          (!x.duration || !me.duration || Math.abs(x.duration - me.duration) <= SAME_LENGTH) &&
          (!libs || x.library_id === null || libs.includes(x.library_id)),
      );
      if (others.length) out.set(id, others.map((x) => x.id));
    }
    return out;
  }

  /** Navidrome song id for a Tidal track, or null. ISRC first, then title+artist+duration. */
  findSong(t: Pick<Track, 'title' | 'artists' | 'duration' | 'isrc' | 'version'>): string | null {
    const isrc = normIsrc(t.isrc);
    if (isrc) {
      const lib = libFilter(this.scope());
      const hit = this.ctx.db.get<{ id: string }>(
        `SELECT id FROM library_tracks WHERE (isrc = ? OR isrc LIKE ? OR isrc LIKE ? OR isrc LIKE ?)${lib.sql} LIMIT 1`,
        isrc,
        `${isrc},%`,
        `%,${isrc}`,
        `%,${isrc},%`,
        ...lib.params,
      );
      if (hit) return hit.id;
    }
    const title = t.version ? `${t.title} (${t.version})` : t.title;
    let cands = this.trackCandidates({ title, artists: t.artists });
    if (cands.length === 0 && t.version) cands = this.trackCandidates({ title: t.title, artists: t.artists });
    if (cands.length === 0) return null;
    const dur = t.duration || 0;
    const close = cands.find((c) => !dur || !c.duration || Math.abs(c.duration - dur) <= SAME_LENGTH);
    return close?.id ?? null;
  }

  trackStatus(t: Track): LibraryStatus {
    const id = this.findSong(t);
    return id ? { state: 'full', navidromeId: id } : { state: 'none' };
  }

  albumStatus(a: Album): LibraryStatus {
    const nAlbum = normText(a.title);
    if (!nAlbum) return { state: 'none' };
    const artists = a.artists.map((x) => normArtist(x.name)).filter(Boolean);
    if (!artists.length) return { state: 'none' };
    const ph = artists.map(() => '?').join(',');
    const lib = libFilter(this.scope());
    const rows = this.ctx.db.all<{ album_id: string; n: number }>(
      `SELECT album_id, COUNT(DISTINCT n_title) AS n FROM library_tracks
       WHERE n_album = ? AND (n_album_artist IN (${ph}) OR n_artist IN (${ph}))${lib.sql}
       GROUP BY album_id ORDER BY n DESC LIMIT 3`,
      nAlbum,
      ...artists,
      ...artists,
      ...lib.params,
    );
    if (!rows.length) return { state: 'none' };
    const have = rows.reduce((sum, r) => sum + r.n, 0);
    const total = a.numberOfTracks || have;
    const best = rows[0]!;
    if (have >= total || have / Math.max(total, 1) >= 0.9) return { state: 'full', have: Math.min(have, total), total, navidromeId: best.album_id };
    return { state: 'partial', have, total, navidromeId: best.album_id };
  }

  artistStatus(a: Artist): LibraryStatus {
    const libs = this.scope();
    if (libs) {
      const n = normArtist(a.name);
      const lib = libFilter(libs);
      const r = this.ctx.db.get<{ albums: number; navidrome_id: string | null }>(
        `SELECT COUNT(DISTINCT album_id) AS albums, MAX(artist_id) AS navidrome_id FROM library_tracks
         WHERE (n_album_artist = ? OR n_artist = ?)${lib.sql}`,
        n,
        n,
        ...lib.params,
      );
      if (!r || r.albums === 0) return { state: 'none' };
      return { state: 'full', have: r.albums, navidromeId: r.navidrome_id ?? undefined };
    }
    const row = this.ctx.db.get<{ albums: number; navidrome_id: string | null }>(
      'SELECT albums, navidrome_id FROM library_artists WHERE n_name = ?',
      normArtist(a.name),
    );
    if (!row || row.albums === 0) return { state: 'none' };
    return { state: 'full', have: row.albums, navidromeId: row.navidrome_id ?? undefined };
  }

  /** Library album id (for listen links) for a track's album, if present. */
  albumIdForSong(songId: string): string | null {
    return this.ctx.db.get<{ album_id: string | null }>('SELECT album_id FROM library_tracks WHERE id = ?', songId)?.album_id ?? null;
  }

  /** Fraction of the given tracks already in the library. */
  coverage(tracks: Track[]): { have: number; total: number; songIds: (string | null)[] } {
    const songIds = tracks.map((t) => this.findSong(t));
    return { have: songIds.filter(Boolean).length, total: tracks.length, songIds };
  }

  /** Artists the library knows best (by track count) — seeds for release radar. */
  topArtists(limit: number): { name: string; tracks: number }[] {
    return this.ctx.db.all<{ name: string; tracks: number }>('SELECT name, tracks FROM library_artists ORDER BY tracks DESC LIMIT ?', limit);
  }

  hasArtist(name: string): boolean {
    if (this.scope()) return this.artistStatus({ name } as Artist).state !== 'none';
    return !!this.ctx.db.get('SELECT 1 FROM library_artists WHERE n_name = ?', normArtist(name));
  }
}
