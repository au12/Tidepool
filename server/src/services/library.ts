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
 * Local mirror of the Navidrome library, used to badge Tidal results as
 * "in your library" and to find Navidrome song ids for playlist mirroring.
 */
export class LibraryService {
  private syncing = false;
  private syncProgress = 0;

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

  private upsertSongs(songs: NdSong[], seenAt: string): void {
    const db = this.ctx.db;
    db.tx(() => {
      for (const s of songs) {
        const albumArtist = s.albumArtists?.[0]?.name ?? s.displayAlbumArtist ?? s.artist ?? '';
        const isrc = (s.isrc ?? []).map(normIsrc).filter(Boolean).join(',') || null;
        db.run(
          `INSERT INTO library_tracks (id, title, artist, album, album_artist, album_id, artist_id, duration, track_no, disc_no, year, isrc, mbid,
             n_title, n_artist, n_album, n_album_artist, seen_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET title = excluded.title, artist = excluded.artist, album = excluded.album,
             album_artist = excluded.album_artist, album_id = excluded.album_id, artist_id = excluded.artist_id,
             duration = excluded.duration, track_no = excluded.track_no, disc_no = excluded.disc_no, year = excluded.year,
             isrc = excluded.isrc, mbid = excluded.mbid, n_title = excluded.n_title, n_artist = excluded.n_artist,
             n_album = excluded.n_album, n_album_artist = excluded.n_album_artist, seen_at = excluded.seen_at`,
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
      for (let offset = 0; ; offset += PAGE) {
        const songs = await this.ctx.navidrome.searchSongs(creds, '""', PAGE, offset);
        if (songs.length === 0) break;
        this.upsertSongs(songs, started);
        total += songs.length;
        this.syncProgress = total;
        if (songs.length < PAGE) break;
      }
      // Only prune when the sync clearly succeeded (protects against a transient empty response)
      if (total > 0) this.ctx.db.run('DELETE FROM library_tracks WHERE seen_at < ?', started);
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
      try {
        const r = await this.ctx.navidrome.search(creds, q, { song: 200, album: 0, artist: 0 });
        if (r.songs.length) {
          this.upsertSongs(r.songs, seen);
          n += r.songs.length;
        }
      } catch (err) {
        this.ctx.log.debug({ err, q }, 'library refresh query failed');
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
      try {
        const songs = await this.ctx.navidrome.searchSongs(creds, q, 10, 0);
        if (songs.length) {
          this.upsertSongs(songs, seen);
          n += songs.length;
        }
      } catch (err) {
        this.ctx.log.debug({ err, q }, 'library track refresh failed');
      }
    }
    if (n) this.rebuildArtists();
    return n;
  }

  /* ------------------------------------------------------------ matching */

  private trackCandidates(t: { title: string; artists: { name: string }[] }): LtRow[] {
    const nTitle = normText(t.title);
    if (!nTitle) return [];
    const artists = t.artists.map((a) => normArtist(a.name)).filter(Boolean);
    if (artists.length === 0) return [];
    const placeholders = artists.map(() => '?').join(',');
    return this.ctx.db.all<LtRow>(
      `SELECT id, album_id, duration, n_title, n_album, isrc FROM library_tracks
       WHERE n_title = ? AND (n_artist IN (${placeholders}) OR n_album_artist IN (${placeholders})) LIMIT 25`,
      nTitle,
      ...artists,
      ...artists,
    );
  }

  /** Navidrome song id for a Tidal track, or null. ISRC first, then title+artist+duration. */
  findSong(t: Pick<Track, 'title' | 'artists' | 'duration' | 'isrc' | 'version'>): string | null {
    const isrc = normIsrc(t.isrc);
    if (isrc) {
      const hit = this.ctx.db.get<{ id: string }>(
        "SELECT id FROM library_tracks WHERE isrc = ? OR isrc LIKE ? OR isrc LIKE ? OR isrc LIKE ? LIMIT 1",
        isrc,
        `${isrc},%`,
        `%,${isrc}`,
        `%,${isrc},%`,
      );
      if (hit) return hit.id;
    }
    const title = t.version ? `${t.title} (${t.version})` : t.title;
    let cands = this.trackCandidates({ title, artists: t.artists });
    if (cands.length === 0 && t.version) cands = this.trackCandidates({ title: t.title, artists: t.artists });
    if (cands.length === 0) return null;
    const dur = t.duration || 0;
    const close = cands.find((c) => !dur || !c.duration || Math.abs(c.duration - dur) <= 4);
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
    const rows = this.ctx.db.all<{ album_id: string; n: number }>(
      `SELECT album_id, COUNT(DISTINCT n_title) AS n FROM library_tracks
       WHERE n_album = ? AND (n_album_artist IN (${ph}) OR n_artist IN (${ph}))
       GROUP BY album_id ORDER BY n DESC LIMIT 3`,
      nAlbum,
      ...artists,
      ...artists,
    );
    if (!rows.length) return { state: 'none' };
    const have = rows.reduce((sum, r) => sum + r.n, 0);
    const total = a.numberOfTracks || have;
    const best = rows[0]!;
    if (have >= total || have / Math.max(total, 1) >= 0.9) return { state: 'full', have: Math.min(have, total), total, navidromeId: best.album_id };
    return { state: 'partial', have, total, navidromeId: best.album_id };
  }

  artistStatus(a: Artist): LibraryStatus {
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
    return !!this.ctx.db.get('SELECT 1 FROM library_artists WHERE n_name = ?', normArtist(name));
  }
}
