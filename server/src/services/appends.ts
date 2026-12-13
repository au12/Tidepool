import { ACTIVE_REQUEST_STATUSES, type NavidromePlaylistOption, type PlaylistAppendInfo, type RequestStatus, type Track } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { nowIso, parseJson } from '../db/index.js';
import { uuid } from '../lib/crypto.js';
import { AppError, forbidden, notFound } from '../lib/errors.js';
import { NavidromeAuthError, type NdCreds } from '../integrations/navidrome.js';
import type { UserRow } from '../security/sessions.js';

interface AppendRow {
  id: string;
  user_id: string;
  tidal_playlist_id: string;
  title: string;
  image: string | null;
  navidrome_playlist_id: string;
  navidrome_playlist_name: string;
  track_ids: string;
  handled: string;
  request_id: string | null;
  status: PlaylistAppendInfo['status'];
  error: string | null;
  created_at: string;
  last_synced_at: string | null;
  finished_at: string | null;
}

type LiteTrack = Pick<Track, 'id' | 'title' | 'version' | 'duration' | 'isrc' | 'artists'>;
type Handled = Record<string, 'added' | 'there'>;

/** After the download finishes, keep looking this long for songs Navidrome hasn't scanned yet. */
const SCAN_GRACE_MS = 2 * 3600_000;
/** Don't search Navidrome song-by-song for the same job more often than this. */
const REFRESH_EVERY_MS = 5 * 60_000;

const liteTrack = (t: Track): LiteTrack => ({ id: t.id, title: t.title, version: t.version ?? null, duration: t.duration, isrc: t.isrc ?? null, artists: t.artists });

const needCreds = () => new AppError(409, 'navidrome_creds', 'Sign in to Tidepool again so it can update your Navidrome playlists.');

export interface AppendPlan {
  /** Navidrome song ids to append, in Tidal playlist order, no duplicates. */
  toAdd: string[];
  /** Updates to the handled map (Tidal track id → outcome). */
  handled: Handled;
  /** Tidal tracks still not in the library. */
  missing: LiteTrack[];
}

/**
 * Pure planning step: which songs to append, given which Tidal tracks are already dealt with,
 * how Tidal tracks map to Navidrome songs, and what the Navidrome playlist already holds.
 */
export function planAppend(tracks: LiteTrack[], done: Handled, songIdFor: (t: LiteTrack) => string | null, existing: Set<string>): AppendPlan {
  const plan: AppendPlan = { toAdd: [], handled: {}, missing: [] };
  const queued = new Set<string>();
  for (const t of tracks) {
    if (done[t.id] || plan.handled[t.id]) continue;
    const songId = songIdFor(t);
    if (!songId) {
      plan.missing.push(t);
    } else if (existing.has(songId) || queued.has(songId)) {
      plan.handled[t.id] = 'there';
    } else {
      queued.add(songId);
      plan.toAdd.push(songId);
      plan.handled[t.id] = 'added';
    }
  }
  return plan;
}

function dto(r: AppendRow): PlaylistAppendInfo {
  const tracks = parseJson<LiteTrack[]>(r.track_ids, []);
  const handled = parseJson<Handled>(r.handled, {});
  const outcomes = Object.values(handled);
  const added = outcomes.filter((o) => o === 'added').length;
  const there = outcomes.filter((o) => o === 'there').length;
  return {
    id: r.id,
    playlistId: r.tidal_playlist_id,
    title: r.title,
    image: r.image,
    navidromePlaylistId: r.navidrome_playlist_id,
    navidromePlaylistName: r.navidrome_playlist_name,
    trackCount: tracks.length,
    addedCount: added,
    alreadyThereCount: there,
    missingCount: Math.max(0, tracks.length - added - there),
    status: r.status,
    error: r.error,
    createdAt: r.created_at,
    lastSyncedAt: r.last_synced_at,
  };
}

/**
 * Adds a Tidal playlist's songs to the end of a Navidrome playlist the person already has:
 * download what's missing, wait for Navidrome to scan it in, then append whatever isn't
 * in the playlist yet. Songs are only ever added once, so removing one later sticks.
 */
export class AppendService {
  private syncing = new Set<string>();
  private lastRefresh = new Map<string, number>();
  private debounce: NodeJS.Timeout | null = null;

  constructor(private ctx: Ctx) {}

  private row(id: string): AppendRow | undefined {
    return this.ctx.db.get<AppendRow>('SELECT * FROM playlist_appends WHERE id = ?', id);
  }

  private owned(user: UserRow, id: string): AppendRow {
    const r = this.row(id);
    if (!r) throw notFound('Not found.');
    if (r.user_id !== user.id) throw forbidden();
    return r;
  }

  /** Playlists this person owns in Navidrome (Subsonic only lets owners change a playlist). */
  async navidromePlaylists(user: UserRow): Promise<NavidromePlaylistOption[]> {
    const creds = this.ctx.users.creds(user);
    if (!creds) throw needCreds();
    try {
      const all = await this.ctx.navidrome.playlists(creds);
      return all
        .filter((p) => !p.owner || p.owner.toLowerCase() === creds.username.toLowerCase())
        .map((p) => ({ id: p.id, name: p.name, songCount: p.songCount ?? 0 }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    } catch (err) {
      if (err instanceof NavidromeAuthError) {
        this.ctx.users.markCredsInvalid(user.id);
        throw needCreds();
      }
      throw err;
    }
  }

  list(userId: string): PlaylistAppendInfo[] {
    return this.ctx.db.all<AppendRow>('SELECT * FROM playlist_appends WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', userId).map(dto);
  }

  forPlaylist(userId: string, tidalPlaylistId: string): PlaylistAppendInfo[] {
    return this.ctx.db
      .all<AppendRow>('SELECT * FROM playlist_appends WHERE user_id = ? AND tidal_playlist_id = ? ORDER BY created_at DESC', userId, tidalPlaylistId)
      .map(dto);
  }

  get(user: UserRow, id: string): PlaylistAppendInfo {
    return dto(this.owned(user, id));
  }

  async start(user: UserRow, tidalPlaylistId: string, navidromePlaylistId: string): Promise<PlaylistAppendInfo> {
    const creds = this.ctx.users.creds(user);
    if (!creds) throw needCreds();
    const target = await this.ctx.navidrome.playlist(creds, navidromePlaylistId);
    if (!target) throw notFound('That Navidrome playlist couldn’t be found.');
    if (target.owner && target.owner.toLowerCase() !== creds.username.toLowerCase()) throw forbidden('You can only add songs to your own playlists.');

    const [p, tracks] = await Promise.all([this.ctx.tidal.playlist(tidalPlaylistId), this.ctx.tidal.playlistTracks(tidalPlaylistId, 1000, true)]);
    if (!tracks.length) throw new AppError(400, 'empty', 'That playlist looks empty.');
    const lite = tracks.map(liteTrack);
    const now = nowIso();

    // Asking again for the same pair starts over (picks up songs added on Tidal since).
    const prev = this.ctx.db.get<AppendRow>(
      'SELECT * FROM playlist_appends WHERE user_id = ? AND tidal_playlist_id = ? AND navidrome_playlist_id = ?',
      user.id,
      tidalPlaylistId,
      navidromePlaylistId,
    );
    const id = prev?.id ?? uuid();
    if (prev) {
      this.ctx.db.run(
        `UPDATE playlist_appends SET title = ?, image = ?, navidrome_playlist_name = ?, track_ids = ?, handled = '{}', request_id = NULL,
           status = 'waiting', error = NULL, created_at = ?, finished_at = NULL WHERE id = ?`,
        p.title,
        p.image ?? null,
        target.name,
        JSON.stringify(lite),
        now,
        id,
      );
    } else {
      this.ctx.db.run(
        `INSERT INTO playlist_appends (id, user_id, tidal_playlist_id, title, image, navidrome_playlist_id, navidrome_playlist_name, track_ids, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?)`,
        id,
        user.id,
        tidalPlaylistId,
        p.title,
        p.image ?? null,
        navidromePlaylistId,
        target.name,
        JSON.stringify(lite),
        now,
      );
    }
    this.ctx.audit.log({ userId: user.id, username: user.username, action: 'append.start', detail: { tidalPlaylistId, navidromePlaylistId, tracks: lite.length } });

    if (lite.some((t) => !this.ctx.library.findSong(t))) {
      try {
        const { request } = await this.ctx.requests.create(user, { kind: 'playlist', id: tidalPlaylistId, source: 'mirror', extraMeta: { appendId: id }, skipLibraryCheck: true });
        this.ctx.db.run('UPDATE playlist_appends SET request_id = ? WHERE id = ?', request.id, id);
      } catch (err) {
        // e.g. the download engine is down: still add what's already here.
        this.ctx.log.warn({ err }, 'append: playlist download request failed');
      }
    }
    await this.sync(id, { force: true });
    return dto(this.row(id)!);
  }

  async retry(user: UserRow, id: string): Promise<PlaylistAppendInfo> {
    this.owned(user, id);
    this.lastRefresh.delete(id);
    await this.sync(id, { force: true });
    return dto(this.row(id)!);
  }

  remove(user: UserRow, id: string): void {
    this.owned(user, id);
    this.ctx.db.run('DELETE FROM playlist_appends WHERE id = ?', id);
    this.lastRefresh.delete(id);
  }

  /** Where the download stands: still going, finished at some time, or never asked for. */
  private downloadState(r: AppendRow): { active: boolean; downloading: boolean; finishedAt: number | null } {
    if (!r.request_id) return { active: false, downloading: false, finishedAt: null };
    const req = this.ctx.db.get<{ status: RequestStatus; completed_at: string | null; updated_at: string }>(
      'SELECT status, completed_at, updated_at FROM requests WHERE id = ?',
      r.request_id,
    );
    if (!req) return { active: false, downloading: false, finishedAt: null };
    const active = ACTIVE_REQUEST_STATUSES.includes(req.status);
    return {
      active,
      downloading: active && req.status !== 'importing',
      finishedAt: active ? null : Date.parse(req.completed_at ?? req.updated_at),
    };
  }

  /** Add whatever has landed since last time. `force` re-checks finished or failed jobs too. */
  async sync(id: string, opts: { force?: boolean } = {}): Promise<void> {
    if (this.syncing.has(id)) return;
    const r = this.row(id);
    if (!r || (r.status !== 'waiting' && !opts.force)) return;
    const user = this.ctx.users.get(r.user_id);
    if (!user) return;
    this.syncing.add(id);
    try {
      await this.ctx.library.withUser(user.id, () => this.syncRow(r, user));
    } finally {
      this.syncing.delete(id);
    }
  }

  private async syncRow(r: AppendRow, user: UserRow): Promise<void> {
    const tracks = parseJson<LiteTrack[]>(r.track_ids, []);
    const handled = parseJson<Handled>(r.handled, {});
    const dl = this.downloadState(r);
    const findSong = (t: LiteTrack) => this.ctx.library.findSong(t);

    let pending = tracks.filter((t) => !handled[t.id]);
    // Songs that finished downloading may be in Navidrome before our library index knows them.
    const unknown = pending.filter((t) => !findSong(t));
    const last = this.lastRefresh.get(r.id) ?? 0;
    if (unknown.length && !dl.downloading && Date.now() - last >= REFRESH_EVERY_MS) {
      this.lastRefresh.set(r.id, Date.now());
      await this.ctx.library.refreshTracks(unknown);
    }
    pending = tracks.filter((t) => !handled[t.id]);

    let error: string | null = null;
    if (pending.some((t) => findSong(t))) {
      const creds: NdCreds | null = this.ctx.users.creds(user);
      if (!creds) {
        error = 'Sign in to Tidepool again so it can update your Navidrome playlists.';
      } else {
        try {
          const target = await this.ctx.navidrome.playlist(creds, r.navidrome_playlist_id);
          if (!target) {
            error = `Couldn’t open “${r.navidrome_playlist_name}” in Navidrome. Was it deleted?`;
          } else {
            const existing = new Set((target.entry ?? []).map((s) => s.id));
            const plan = planAppend(tracks, handled, findSong, existing);
            if (plan.toAdd.length) await this.ctx.navidrome.appendToPlaylist(creds, r.navidrome_playlist_id, plan.toAdd);
            Object.assign(handled, plan.handled);
            if (target.name !== r.navidrome_playlist_name) this.ctx.db.run('UPDATE playlist_appends SET navidrome_playlist_name = ? WHERE id = ?', target.name, r.id);
          }
        } catch (err) {
          if (err instanceof NavidromeAuthError) {
            this.ctx.users.markCredsInvalid(user.id);
            error = 'Sign in to Tidepool again so it can update your Navidrome playlists.';
          } else {
            error = (err as Error).message.slice(0, 200);
          }
        }
      }
    }

    const left = tracks.filter((t) => !handled[t.id]).length;
    const giveUp = !dl.active && (dl.finishedAt === null || Date.now() - dl.finishedAt >= SCAN_GRACE_MS);
    const status: AppendRow['status'] = error ? 'error' : left === 0 || giveUp ? 'done' : 'waiting';
    this.ctx.db.run(
      'UPDATE playlist_appends SET handled = ?, status = ?, error = ?, last_synced_at = ?, finished_at = ? WHERE id = ?',
      JSON.stringify(handled),
      status,
      error,
      nowIso(),
      status === 'done' ? (r.finished_at ?? nowIso()) : null,
      r.id,
    );
    if (status === 'done' && r.status !== 'done') this.announce(dto(this.row(r.id)!), r.user_id);
  }

  private announce(a: PlaylistAppendInfo, userId: string): void {
    const added = a.addedCount === 1 ? '1 song' : `${a.addedCount} songs`;
    const body =
      a.addedCount === 0
        ? `Nothing new to add to “${a.navidromePlaylistName}”${a.alreadyThereCount ? ', those songs were already in it' : ''}.`
        : `Added ${added} from “${a.title}” to “${a.navidromePlaylistName}”.${a.missingCount ? ` ${a.missingCount} couldn’t be found.` : ''}`;
    this.ctx.sse.toUser(userId, { type: 'notice', level: 'success', message: body });
    void this.ctx.push.notifyUser(userId, 'ready', { title: 'Playlist updated', body, url: `/playlist/${a.playlistId}`, tag: `append-${a.id}`, image: a.image ?? null }).catch(() => {});
  }

  /** New music landed: one debounced pass over everything still waiting. */
  async onLibraryChanged(): Promise<void> {
    if (this.debounce) return;
    this.debounce = setTimeout(() => {
      this.debounce = null;
      void this.syncWaiting();
    }, 45_000);
    this.debounce.unref();
  }

  async syncWaiting(): Promise<void> {
    for (const r of this.ctx.db.all<{ id: string }>("SELECT id FROM playlist_appends WHERE status = 'waiting'")) {
      await this.sync(r.id).catch((err) => this.ctx.log.debug({ err }, 'append sync failed'));
    }
  }
}
