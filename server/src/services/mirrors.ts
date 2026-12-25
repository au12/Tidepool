import type { MirrorInfo, Track } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { nowIso, parseJson } from '../db/index.js';
import { uuid } from '../lib/crypto.js';
import { conflict, forbidden, notFound } from '../lib/errors.js';
import { NavidromeAuthError } from '../integrations/navidrome.js';
import type { UserRow } from '../security/sessions.js';

interface MirrorRow {
  id: string;
  user_id: string;
  kind: 'tidal' | 'import';
  source_id: string;
  title: string;
  image: string | null;
  navidrome_playlist_id: string | null;
  track_ids: string;
  available_count: number;
  status: 'waiting' | 'synced' | 'error';
  error: string | null;
  created_at: string;
  last_synced_at: string | null;
}

/** Stored per mirror: the ordered Tidal tracks (lite) we want in the Navidrome playlist. */
type MirrorTrack = Pick<Track, 'id' | 'title' | 'version' | 'duration' | 'isrc' | 'artists'>;

function dto(r: MirrorRow): MirrorInfo {
  const tracks = parseJson<MirrorTrack[]>(r.track_ids, []);
  return {
    id: r.id,
    playlistId: r.source_id,
    kind: r.kind,
    title: r.title,
    image: r.image,
    navidromePlaylistId: r.navidrome_playlist_id,
    trackCount: tracks.length,
    availableCount: r.available_count,
    lastSyncedAt: r.last_synced_at,
    status: r.status,
    error: r.error,
  };
}

const liteTrack = (t: Track): MirrorTrack => ({ id: t.id, title: t.title, version: t.version ?? null, duration: t.duration, isrc: t.isrc ?? null, artists: t.artists });

/**
 * Keeps a real Navidrome playlist (owned by the requester) in step with a Tidal playlist
 * or an imported Spotify/Apple playlist, adding songs as they land in the library.
 */
export class MirrorService {
  private debounce: NodeJS.Timeout | null = null;

  constructor(private ctx: Ctx) {}

  find(userId: string, kind: 'tidal' | 'import', sourceId: string): MirrorInfo | null {
    const r = this.ctx.db.get<MirrorRow>('SELECT * FROM mirrors WHERE user_id = ? AND kind = ? AND source_id = ?', userId, kind, sourceId);
    return r ? dto(r) : null;
  }

  list(userId: string): MirrorInfo[] {
    return this.ctx.db.all<MirrorRow>('SELECT * FROM mirrors WHERE user_id = ? ORDER BY created_at DESC', userId).map(dto);
  }

  async mirrorTidal(user: UserRow, playlistId: string): Promise<MirrorInfo> {
    if (this.find(user.id, 'tidal', playlistId)) throw conflict('You’re already mirroring that playlist.');
    const [p, tracks] = await Promise.all([this.ctx.tidal.playlist(playlistId), this.ctx.tidal.playlistTracks(playlistId, 1000, true)]);
    const id = uuid();
    this.ctx.db.run(
      `INSERT INTO mirrors (id, user_id, kind, source_id, title, image, track_ids, status, created_at) VALUES (?, ?, 'tidal', ?, ?, ?, ?, 'waiting', ?)`,
      id,
      user.id,
      playlistId,
      p.title,
      p.image ?? null,
      JSON.stringify(tracks.map(liteTrack)),
      nowIso(),
    );
    this.ctx.audit.log({ userId: user.id, username: user.username, action: 'mirror.create', detail: { playlistId, title: p.title } });
    const cov = this.ctx.library.coverage(tracks);
    if (cov.have < cov.total) {
      try {
        await this.ctx.requests.create(user, { kind: 'playlist', id: playlistId, source: 'mirror', extraMeta: { mirrorId: id }, skipLibraryCheck: true });
      } catch (err) {
        this.ctx.log.debug({ err }, 'mirror playlist request failed');
      }
    }
    await this.sync(id);
    return dto(this.ctx.db.get<MirrorRow>('SELECT * FROM mirrors WHERE id = ?', id)!);
  }

  createForImport(user: UserRow, importId: string, title: string, image: string | null, tracks: Track[]): string {
    const existing = this.ctx.db.get<MirrorRow>("SELECT * FROM mirrors WHERE user_id = ? AND kind = 'import' AND source_id = ?", user.id, importId);
    if (existing) {
      this.ctx.db.run('UPDATE mirrors SET track_ids = ?, title = ? WHERE id = ?', JSON.stringify(tracks.map(liteTrack)), title, existing.id);
      return existing.id;
    }
    const id = uuid();
    this.ctx.db.run(
      `INSERT INTO mirrors (id, user_id, kind, source_id, title, image, track_ids, status, created_at) VALUES (?, ?, 'import', ?, ?, ?, ?, 'waiting', ?)`,
      id,
      user.id,
      importId,
      title,
      image,
      JSON.stringify(tracks.map(liteTrack)),
      nowIso(),
    );
    return id;
  }

  remove(user: UserRow, id: string): void {
    const r = this.ctx.db.get<MirrorRow>('SELECT * FROM mirrors WHERE id = ?', id);
    if (!r) throw notFound();
    if (r.user_id !== user.id) throw forbidden();
    this.ctx.db.run('DELETE FROM mirrors WHERE id = ?', id);
    this.ctx.kv.delete(`mirror:skip:${id}`);
  }

  /* Songs someone took out of a mirrored playlist. The next sync rewrites the playlist, so without
     this list it would put them back. */
  private skipped(mirrorId: string): string[] {
    return this.ctx.kv.get<string[]>(`mirror:skip:${mirrorId}`) ?? [];
  }

  private forNavidromePlaylist(playlistId: string): string | null {
    return this.ctx.db.get<{ id: string }>('SELECT id FROM mirrors WHERE navidrome_playlist_id = ?', playlistId)?.id ?? null;
  }

  songsRemoved(navidromePlaylistId: string, songIds: string[]): void {
    const id = this.forNavidromePlaylist(navidromePlaylistId);
    if (id) this.ctx.kv.set(`mirror:skip:${id}`, [...new Set([...this.skipped(id), ...songIds])]);
  }

  /** Added back by hand: the mirror may keep them again. */
  songsAdded(navidromePlaylistId: string, songIds: string[]): void {
    const id = this.forNavidromePlaylist(navidromePlaylistId);
    if (!id) return;
    const back = new Set(songIds);
    const before = this.skipped(id);
    const left = before.filter((s) => !back.has(s));
    if (left.length !== before.length) this.ctx.kv.set(`mirror:skip:${id}`, left);
  }

  /** Push the current matches into the Navidrome playlist. Creates it on first sync. */
  async sync(id: string, refreshSource = false): Promise<void> {
    const owner = this.ctx.db.get<{ user_id: string }>('SELECT user_id FROM mirrors WHERE id = ?', id)?.user_id;
    if (!owner) return;
    return this.ctx.library.withUser(owner, () => this.syncOwned(id, refreshSource));
  }

  private async syncOwned(id: string, refreshSource: boolean): Promise<void> {
    const r = this.ctx.db.get<MirrorRow>('SELECT * FROM mirrors WHERE id = ?', id);
    if (!r) return;
    const user = this.ctx.users.get(r.user_id);
    if (!user) return;
    let tracks = parseJson<MirrorTrack[]>(r.track_ids, []);
    if (refreshSource && r.kind === 'tidal') {
      try {
        const fresh = (await this.ctx.tidal.playlistTracks(r.source_id, 1000, true)).map(liteTrack);
        const before = new Set(tracks.map((t) => t.id));
        const added = fresh.filter((t) => !before.has(t.id));
        tracks = fresh;
        this.ctx.db.run('UPDATE mirrors SET track_ids = ? WHERE id = ?', JSON.stringify(tracks), id);
        if (added.length && added.some((t) => !this.ctx.library.findSong(t))) {
          await this.ctx.requests.create(user, { kind: 'playlist', id: r.source_id, source: 'mirror', extraMeta: { mirrorId: id }, skipLibraryCheck: true }).catch(() => {});
        }
      } catch (err) {
        this.ctx.log.debug({ err }, 'mirror source refresh failed');
      }
    }
    const songIds = tracks.map((t) => this.ctx.library.findSong(t)).filter((x): x is string => !!x);
    const skip = new Set(this.skipped(id));
    const unique = [...new Set(songIds)].filter((s) => !skip.has(s));
    const wanted = tracks.length - songIds.filter((s) => skip.has(s)).length;
    if (unique.length === 0) {
      this.ctx.db.run("UPDATE mirrors SET status = 'waiting', available_count = 0 WHERE id = ?", id);
      return;
    }
    if (unique.length === r.available_count && r.navidrome_playlist_id && r.status === 'synced') return;
    const creds = this.ctx.users.creds(user);
    if (!creds) {
      this.ctx.db.run("UPDATE mirrors SET status = 'error', error = ? WHERE id = ?", 'Sign in to Tidepool again so it can update your Navidrome playlists.', id);
      return;
    }
    try {
      let playlistId = r.navidrome_playlist_id;
      if (playlistId && !(await this.ctx.navidrome.playlist(creds, playlistId))) playlistId = null;
      const ndId = await this.ctx.navidrome.savePlaylist(creds, { playlistId, name: r.title, songIds: unique });
      this.ctx.db.run(
        "UPDATE mirrors SET navidrome_playlist_id = ?, available_count = ?, status = ?, error = NULL, last_synced_at = ? WHERE id = ?",
        ndId,
        unique.length,
        unique.length >= wanted ? 'synced' : 'waiting',
        nowIso(),
        id,
      );
    } catch (err) {
      if (err instanceof NavidromeAuthError) this.ctx.users.markCredsInvalid(user.id);
      this.ctx.db.run("UPDATE mirrors SET status = 'error', error = ? WHERE id = ?", (err as Error).message.slice(0, 200), id);
    }
  }

  /** Called whenever new music lands; debounced so a big batch triggers one pass. */
  async onLibraryChanged(): Promise<void> {
    if (this.debounce) return;
    this.debounce = setTimeout(async () => {
      this.debounce = null;
      const rows = this.ctx.db.all<{ id: string }>("SELECT id FROM mirrors WHERE status != 'synced'");
      for (const r of rows) await this.sync(r.id).catch(() => {});
    }, 45_000);
    this.debounce.unref();
  }

  /** Daily: pick up tracks added to the source Tidal playlists. */
  async refreshAll(): Promise<void> {
    for (const r of this.ctx.db.all<{ id: string }>('SELECT id FROM mirrors')) await this.sync(r.id, true).catch(() => {});
  }
}
