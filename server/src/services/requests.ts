import type {
  CreateRequestResult,
  DownloadRequest,
  Progress,
  RequestKind,
  RequestRef,
  RequestSource,
  RequestStatus,
  Track,
} from '@tidepool/shared';
import { ACTIVE_REQUEST_STATUSES, artistNames } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { nowIso, parseJson } from '../db/index.js';
import { uuid } from '../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound, unavailable } from '../lib/errors.js';
import { tidalUrl } from '../integrations/tidal.js';
import type { TidarrItem, TidarrQueueSnapshot } from '../integrations/tidarr.js';
import type { UserRow } from '../security/sessions.js';

export interface RequestRow {
  id: string;
  user_id: string;
  kind: RequestKind;
  tidal_id: string;
  title: string;
  subtitle: string | null;
  image: string | null;
  url: string;
  status: RequestStatus;
  progress_current: number | null;
  progress_total: number | null;
  error: string | null;
  reason: string | null;
  track_count: number | null;
  source: RequestSource;
  meta: string | null;
  tidarr_id: string | null;
  tidarr_instance_id: string | null;
  decided_by: string | null;
  navidrome_id: string | null;
  created_at: string;
  updated_at: string;
  dispatched_at: string | null;
  finished_at: string | null;
  completed_at: string | null;
}

type MatchTrack = Pick<Track, 'title' | 'version' | 'duration' | 'isrc' | 'artists'>;

interface RequestMeta {
  track?: MatchTrack & { albumId?: string | null; albumTitle?: string | null };
  album?: { title: string; artists: { id: string; name: string }[]; numberOfTracks: number };
  sample?: MatchTrack[];
  mirrorId?: string;
  importId?: string;
  appendId?: string;
}

const IN_FLIGHT: RequestStatus[] = ['queued', 'downloading', 'processing'];
const IMPORT_POLL_MS = 30_000;
const IMPORT_MAX_TRIES = 24; // ~12 minutes

function mapTidarrStatus(item: TidarrItem): RequestStatus {
  switch (item.status) {
    case 'download':
      return 'downloading';
    case 'queue_processing':
    case 'processing':
      return 'processing';
    case 'finished':
      return 'importing';
    case 'error':
      return 'failed';
    default:
      return 'queued';
  }
}

function lite(t: Track): MatchTrack {
  return { title: t.title, version: t.version ?? null, duration: t.duration, isrc: t.isrc ?? null, artists: t.artists };
}

export class RequestService {
  private active = new Map<string, RequestRef>();
  private missing = new Map<string, number>();
  private watchers = new Map<string, NodeJS.Timeout>();
  /** One live queue feed per tidarr instance. */
  private feeds = new Map<string, { key: string; stop: () => void }>();
  private stopPoolWatch: (() => void) | null = null;
  private scanTimer: NodeJS.Timeout | null = null;

  constructor(private ctx: Ctx) {}

  start(): void {
    this.rebuildActive();
    this.syncFeeds();
    this.stopPoolWatch = this.ctx.tidarrs.onChange(() => this.syncFeeds());
    for (const row of this.ctx.db.all<RequestRow>("SELECT * FROM requests WHERE status = 'importing'")) this.watchImport(row, 0);
  }

  stop(): void {
    this.stopPoolWatch?.();
    for (const f of this.feeds.values()) f.stop();
    this.feeds.clear();
    for (const t of this.watchers.values()) clearTimeout(t);
    this.watchers.clear();
  }

  /** Follow every tidarr's queue; reconnect the ones whose address or key changed. */
  private syncFeeds(): void {
    const pool = this.ctx.tidarrs;
    const ids = new Set(pool.ids());
    for (const [id, f] of this.feeds) {
      if (!ids.has(id) || pool.connKey(id) !== f.key) {
        f.stop();
        this.feeds.delete(id);
      }
    }
    for (const id of ids) {
      if (this.feeds.has(id)) continue;
      const stop = pool.client(id).subscribe(
        (s) => this.onSnapshot(id, s),
        (msg, err) => this.ctx.log.debug({ err, tidarr: pool.name(id) }, msg),
      );
      this.feeds.set(id, { key: pool.connKey(id) ?? '', stop });
    }
  }

  /* -------------------------------------------------------------- lookups */

  private rebuildActive(): void {
    this.active.clear();
    const ph = ACTIVE_REQUEST_STATUSES.map(() => '?').join(',');
    for (const r of this.ctx.db.all<RequestRow>(`SELECT * FROM requests WHERE status IN (${ph}) ORDER BY created_at`, ...ACTIVE_REQUEST_STATUSES)) {
      this.active.set(`${r.kind}:${r.tidal_id}`, this.ref(r));
    }
  }

  private ref(r: RequestRow): RequestRef {
    return {
      id: r.id,
      status: r.status,
      progress: r.progress_total ? { current: r.progress_current ?? 0, total: r.progress_total } : null,
    };
  }

  refFor(kind: RequestKind, tidalId: string): RequestRef | null {
    return this.active.get(`${kind}:${tidalId}`) ?? null;
  }

  get(id: string): RequestRow | undefined {
    return this.ctx.db.get<RequestRow>('SELECT * FROM requests WHERE id = ?', id);
  }

  dto(r: RequestRow): DownloadRequest {
    const user = this.ctx.db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', r.user_id);
    const decider = r.decided_by ? this.ctx.db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', r.decided_by) : undefined;
    return {
      id: r.id,
      kind: r.kind,
      tidalId: r.tidal_id,
      title: r.title,
      subtitle: r.subtitle,
      image: r.image,
      status: r.status,
      progress: r.progress_total ? { current: r.progress_current ?? 0, total: r.progress_total } : null,
      error: r.error,
      reason: r.reason,
      trackCount: r.track_count,
      source: r.source,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      completedAt: r.completed_at,
      user: { id: r.user_id, name: user?.name ?? 'Someone' },
      decidedBy: decider?.name ?? null,
      listenUrl: this.listenUrl(r),
    };
  }

  /** Where to listen once it's in: Tidepool's own album page (Tidepool is the player now). */
  listenUrl(r: Pick<RequestRow, 'kind' | 'navidrome_id'>): string | null {
    if (!r.navidrome_id) return null;
    if (r.kind === 'album') return `/library/album/${encodeURIComponent(r.navidrome_id)}`;
    if (r.kind === 'track') {
      const albumId = this.ctx.library.albumIdForSong(r.navidrome_id);
      return albumId ? `/library/album/${encodeURIComponent(albumId)}` : null;
    }
    return null;
  }

  list(opts: { userId?: string; status?: RequestStatus[]; limit?: number }): DownloadRequest[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (opts.userId) {
      where.push('user_id = ?');
      params.push(opts.userId);
    }
    if (opts.status?.length) {
      where.push(`status IN (${opts.status.map(() => '?').join(',')})`);
      params.push(...opts.status);
    }
    params.push(Math.min(opts.limit ?? 100, 500));
    const rows = this.ctx.db.all<RequestRow>(
      `SELECT * FROM requests ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT ?`,
      ...params,
    );
    return rows.map((r) => this.dto(r));
  }

  /* -------------------------------------------------------------- create */

  private async describe(kind: RequestKind, id: string): Promise<{
    title: string;
    subtitle: string | null;
    image: string | null;
    trackCount: number | null;
    meta: RequestMeta;
    inLibrary: boolean;
  }> {
    const tidal = this.ctx.tidal;
    switch (kind) {
      case 'track': {
        const t = await tidal.track(id);
        return {
          title: t.version ? `${t.title} (${t.version})` : t.title,
          subtitle: artistNames(t.artists),
          image: t.album?.cover ?? null,
          trackCount: 1,
          meta: { track: { ...lite(t), albumId: t.album?.id ?? null, albumTitle: t.album?.title ?? null } },
          inLibrary: this.ctx.library.trackStatus(t).state === 'full',
        };
      }
      case 'album': {
        const { album } = await tidal.album(id);
        return {
          title: album.version ? `${album.title} (${album.version})` : album.title,
          subtitle: artistNames(album.artists),
          image: album.cover ?? null,
          trackCount: album.numberOfTracks,
          meta: { album: { title: album.title, artists: album.artists, numberOfTracks: album.numberOfTracks } },
          inLibrary: this.ctx.library.albumStatus(album).state === 'full',
        };
      }
      case 'playlist': {
        const [p, tracks] = await Promise.all([tidal.playlist(id), tidal.playlistTracks(id, 60)]);
        return {
          title: p.title,
          subtitle: p.creator ? `Playlist · ${p.creator}` : 'Playlist',
          image: p.image ?? null,
          trackCount: p.numberOfTracks,
          meta: { sample: tracks.slice(0, 40).map(lite) },
          inLibrary: false,
        };
      }
      case 'mix': {
        const { mix, tracks } = await tidal.mix(id);
        return {
          title: mix.title,
          subtitle: mix.subtitle ?? 'Mix',
          image: mix.image ?? null,
          trackCount: tracks.length,
          meta: { sample: tracks.slice(0, 40).map(lite) },
          inLibrary: false,
        };
      }
      case 'artist': {
        const [a, albums] = await Promise.all([tidal.artist(id), tidal.artistAlbums(id, 'ALBUMS', 200)]);
        return {
          title: `${a.name} — all albums`,
          subtitle: `${albums.length} album${albums.length === 1 ? '' : 's'}`,
          image: a.picture ?? albums[0]?.cover ?? null,
          trackCount: albums.reduce((n, al) => n + (al.numberOfTracks || 0), 0) || null,
          meta: {},
          inLibrary: false,
        };
      }
    }
  }

  private dailyCount(userId: string): number {
    return (
      this.ctx.db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM requests WHERE user_id = ? AND created_at > ? AND status NOT IN ('denied','canceled')",
        userId,
        new Date(Date.now() - 24 * 3600_000).toISOString(),
      )?.n ?? 0
    );
  }

  private approvalReason(user: UserRow, kind: RequestKind, trackCount: number | null, source: RequestSource): string | null {
    if (user.is_admin) return null;
    const s = this.ctx.settings;
    if (kind === 'artist' && s.get('memberArtistNeedsApproval')) return 'Whole discographies need an admin’s OK.';
    const max = s.get('memberMaxTracks');
    if ((trackCount ?? 0) > max) return `Big job (${trackCount} tracks) — waiting for an admin’s OK.`;
    if (source !== 'follow' && this.dailyCount(user.id) >= s.get('memberDailyRequests')) return 'Daily limit reached — waiting for an admin’s OK.';
    return null;
  }

  async create(
    user: UserRow,
    input: { kind: RequestKind; id: string; source?: RequestSource; extraMeta?: Partial<RequestMeta>; skipLibraryCheck?: boolean; instanceId?: string | null },
  ): Promise<CreateRequestResult> {
    const { kind, id } = input;
    const source = input.source ?? 'manual';
    if (!/^[\w-]{1,64}$/.test(id)) throw badRequest('Invalid id.');

    // Only share a download with someone on the same tidarr: another instance saves into another folder.
    const instanceId = input.instanceId !== undefined ? input.instanceId : this.ctx.tidarrs.forUser(user.id);
    const existing = this.ctx.db.get<RequestRow>(
      `SELECT * FROM requests WHERE kind = ? AND tidal_id = ? AND tidarr_instance_id IS ? AND status IN (${ACTIVE_REQUEST_STATUSES.map(() => '?').join(',')}) ORDER BY created_at LIMIT 1`,
      kind,
      id,
      instanceId,
      ...ACTIVE_REQUEST_STATUSES,
    );
    if (existing?.user_id === user.id) return { request: this.dto(existing), deduped: true };

    const d = await this.describe(kind, id);
    if (d.inLibrary && !input.skipLibraryCheck) throw conflict('That’s already in your library.');

    const meta: RequestMeta = { ...d.meta, ...(input.extraMeta ?? {}) };
    const now = nowIso();
    const row: RequestRow = {
      id: uuid(),
      user_id: user.id,
      kind,
      tidal_id: id,
      title: d.title,
      subtitle: d.subtitle,
      image: d.image,
      url: tidalUrl(kind, id),
      status: 'queued',
      progress_current: null,
      progress_total: null,
      error: null,
      reason: null,
      track_count: d.trackCount,
      source,
      meta: JSON.stringify(meta),
      tidarr_id: null,
      tidarr_instance_id: instanceId,
      decided_by: null,
      navidrome_id: null,
      created_at: now,
      updated_at: now,
      dispatched_at: null,
      finished_at: null,
      completed_at: null,
    };

    // Someone else already asked for it: share their download.
    if (existing) {
      row.status = existing.status;
      row.tidarr_id = existing.tidarr_id;
      row.progress_current = existing.progress_current;
      row.progress_total = existing.progress_total;
      row.reason = existing.reason;
      this.insert(row);
      this.ctx.audit.log({ userId: user.id, username: user.username, action: 'request.join', detail: { kind, id, title: row.title } });
      this.emit(row);
      return { request: this.dto(row), deduped: true };
    }

    const reason = this.approvalReason(user, kind, d.trackCount, source);
    if (reason) {
      row.status = 'pending_approval';
      row.reason = reason;
    }
    this.insert(row);
    this.ctx.audit.log({ userId: user.id, username: user.username, action: 'request.create', detail: { kind, id, title: row.title, status: row.status } });

    if (row.status === 'pending_approval') {
      this.emit(row);
      this.notifyApprovers(row, user);
    } else {
      await this.dispatch(row);
    }
    return { request: this.dto(this.get(row.id)!), deduped: false };
  }

  private insert(r: RequestRow): void {
    this.ctx.db.run(
      `INSERT INTO requests (id, user_id, kind, tidal_id, title, subtitle, image, url, status, progress_current, progress_total, error, reason,
        track_count, source, meta, tidarr_id, tidarr_instance_id, decided_by, navidrome_id, created_at, updated_at, dispatched_at, finished_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      r.id,
      r.user_id,
      r.kind,
      r.tidal_id,
      r.title,
      r.subtitle,
      r.image,
      r.url,
      r.status,
      r.progress_current,
      r.progress_total,
      r.error,
      r.reason,
      r.track_count,
      r.source,
      r.meta,
      r.tidarr_id,
      r.tidarr_instance_id,
      r.decided_by,
      r.navidrome_id,
      r.created_at,
      r.updated_at,
      r.dispatched_at,
      r.finished_at,
      r.completed_at,
    );
  }

  private update(id: string, patch: Partial<RequestRow>): RequestRow | undefined {
    const keys = Object.keys(patch) as (keyof RequestRow)[];
    if (!keys.length) return this.get(id);
    const sets = keys.map((k) => `${k} = ?`).join(', ');
    this.ctx.db.run(`UPDATE requests SET ${sets}, updated_at = ? WHERE id = ?`, ...keys.map((k) => patch[k] as string | number | null), nowIso(), id);
    const row = this.get(id);
    if (row) this.emit(row);
    return row;
  }

  private emit(row: RequestRow): void {
    const key = `${row.kind}:${row.tidal_id}`;
    if (ACTIVE_REQUEST_STATUSES.includes(row.status)) this.active.set(key, this.ref(row));
    else {
      const stillActive = this.ctx.db.get<RequestRow>(
        `SELECT * FROM requests WHERE kind = ? AND tidal_id = ? AND status IN (${ACTIVE_REQUEST_STATUSES.map(() => '?').join(',')}) LIMIT 1`,
        row.kind,
        row.tidal_id,
        ...ACTIVE_REQUEST_STATUSES,
      );
      if (stillActive) this.active.set(key, this.ref(stillActive));
      else this.active.delete(key);
    }
    this.ctx.sse.toUser(row.user_id, { type: 'request', request: this.dto(row) });
  }

  /**
   * Hand the request to the person's tidarr (as assigned now, so approvals and retries follow a
   * reassignment) — unless that tidarr is already working on the same item.
   */
  async dispatch(row: RequestRow): Promise<void> {
    try {
      const instanceId = this.ctx.tidarrs.forUser(row.user_id);
      if (!instanceId) throw unavailable('tidarr is not configured yet. An admin can set it up in Settings.');
      if (instanceId !== row.tidarr_instance_id) this.ctx.db.run('UPDATE requests SET tidarr_instance_id = ? WHERE id = ?', instanceId, row.id);
      const tidarr = this.ctx.tidarrs.client(instanceId);
      const queue = await tidarr.queue();
      const inQueue = queue.find((q) => String(q.id) === row.tidal_id);
      if (inQueue && inQueue.status !== 'finished' && inQueue.status !== 'error') {
        this.update(row.id, { tidarr_id: row.tidal_id, status: mapTidarrStatus(inQueue), dispatched_at: nowIso(), error: null });
        return;
      }
      await tidarr.save({
        id: row.tidal_id,
        type: row.kind,
        url: row.url,
        title: row.kind === 'artist' ? 'All albums' : row.title,
        artist: row.kind === 'artist' ? row.title.replace(/ — all albums$/, '') : (row.subtitle ?? ''),
      });
      this.update(row.id, { tidarr_id: row.tidal_id, status: 'queued', dispatched_at: nowIso(), error: null });
    } catch (err) {
      this.ctx.log.warn({ err, request: row.id }, 'dispatch to tidarr failed');
      this.update(row.id, { status: 'failed', error: (err as Error).message });
    }
  }

  /* -------------------------------------------------------------- queue feed */

  onSnapshot(instanceId: string, s: TidarrQueueSnapshot): void {
    const byId = new Map(s.items.map((i) => [String(i.id), i]));
    const rows = this.ctx.db.all<RequestRow>(
      `SELECT * FROM requests WHERE tidarr_instance_id = ? AND tidarr_id IS NOT NULL AND status IN (${IN_FLIGHT.map(() => '?').join(',')})`,
      instanceId,
      ...IN_FLIGHT,
    );
    for (const row of rows) {
      const item = byId.get(row.tidarr_id!);
      if (!item) {
        const n = (this.missing.get(row.id) ?? 0) + 1;
        this.missing.set(row.id, n);
        if (n >= 3) {
          this.missing.delete(row.id);
          // Gone from the queue without us seeing it finish: let the importer decide.
          this.update(row.id, { status: 'importing', finished_at: nowIso() });
          this.watchImport(this.get(row.id)!, 1_000);
        }
        continue;
      }
      this.missing.delete(row.id);
      const status = mapTidarrStatus(item);
      const progress: Progress | null = item.progress?.total ? item.progress : null;
      const changed =
        status !== row.status ||
        (progress?.current ?? null) !== row.progress_current ||
        (progress?.total ?? null) !== row.progress_total;
      if (!changed) continue;
      if (status === 'failed') {
        const stage = item.errorStage === 'post_processing' ? 'Post-processing failed' : 'Download failed';
        this.update(row.id, { status, error: `${stage} in tidarr.`, progress_current: progress?.current ?? null, progress_total: progress?.total ?? null });
        this.notify(row.user_id, 'ready', { title: 'Download didn’t finish', body: `${row.title} hit a snag in tidarr.`, url: '/downloads?tab=requests', tag: `req-${row.id}` });
      } else if (status === 'importing') {
        this.update(row.id, { status, finished_at: nowIso(), progress_current: progress?.total ?? row.track_count, progress_total: progress?.total ?? row.track_count });
        this.watchImport(this.get(row.id)!, 4_000);
      } else {
        this.update(row.id, { status, progress_current: progress?.current ?? null, progress_total: progress?.total ?? null });
      }
    }
  }

  /* -------------------------------------------------------------- import detection */

  private requestScan(): void {
    if (!this.ctx.settings.get('triggerScan')) return;
    if (this.scanTimer) return;
    this.scanTimer = setTimeout(async () => {
      this.scanTimer = null;
      const creds = this.ctx.users.serviceCreds();
      if (!creds) return;
      try {
        await this.ctx.navidrome.startScan(creds);
      } catch (err) {
        this.ctx.log.debug({ err }, 'navidrome startScan failed (needs an admin service account)');
      }
    }, 15_000);
    this.scanTimer.unref();
  }

  private watchImport(row: RequestRow, delayMs: number, attempt = 0): void {
    if (this.watchers.has(row.id)) clearTimeout(this.watchers.get(row.id)!);
    if (attempt === 0) this.requestScan();
    const t = setTimeout(() => {
      this.watchers.delete(row.id);
      void this.checkImported(row.id, attempt);
    }, delayMs);
    t.unref();
    this.watchers.set(row.id, t);
  }

  private async checkImported(id: string, attempt: number): Promise<void> {
    const owner = this.get(id)?.user_id;
    if (!owner) return;
    // Look only where the requester can see: a copy in someone else's library doesn't count.
    return this.ctx.library.withUser(owner, () => this.checkImportedFor(id, attempt));
  }

  private async checkImportedFor(id: string, attempt: number): Promise<void> {
    const row = this.get(id);
    if (!row || row.status !== 'importing') return;
    const meta = parseJson<RequestMeta>(row.meta, {});
    const lib = this.ctx.library;
    const queries = [row.title, row.subtitle ? `${row.subtitle} ${row.title}` : ''];
    if (meta.track?.albumTitle) queries.push(meta.track.albumTitle);
    await lib.refreshFor(queries);
    // Playlists and mixes span many albums, so searching their title finds nothing: look up the sample songs one by one.
    if (row.kind !== 'track' && row.kind !== 'album' && meta.sample?.length) await lib.refreshTracks(meta.sample.slice(0, 20), 20);

    let navidromeId: string | null = null;
    let found = false;
    if (row.kind === 'track' && meta.track) {
      navidromeId = lib.findSong(meta.track);
      found = !!navidromeId;
    } else if (row.kind === 'album' && meta.album) {
      const st = lib.albumStatus({ id: row.tidal_id, title: meta.album.title, artists: meta.album.artists, numberOfTracks: meta.album.numberOfTracks, type: 'ALBUM', explicit: false, quality: null });
      found = st.state !== 'none';
      navidromeId = st.navidromeId ?? null;
    } else if (meta.sample?.length) {
      const sample = meta.sample.slice(0, 20);
      const have = sample.filter((t) => lib.findSong(t)).length;
      found = have / sample.length >= 0.6;
    } else {
      found = attempt >= 1;
    }

    if (found) {
      this.complete(row, navidromeId, null);
    } else if (attempt + 1 >= IMPORT_MAX_TRIES) {
      this.complete(row, null, 'Downloaded — Navidrome hasn’t indexed it yet.');
    } else {
      this.watchImport(row, IMPORT_POLL_MS, attempt + 1);
    }
  }

  private complete(row: RequestRow, navidromeId: string | null, note: string | null): void {
    // Tidy what just landed: merge an album it split off from, apply genre rules.
    if (row.kind === 'album' || row.kind === 'track') {
      const meta = parseJson<RequestMeta>(row.meta, {});
      const album = row.kind === 'album' ? (meta.album?.title ?? row.title) : meta.track?.albumTitle;
      const artist = row.kind === 'album' ? (meta.album?.artists?.[0]?.name ?? row.subtitle ?? '') : (meta.track?.artists?.[0]?.name ?? row.subtitle ?? '');
      if (album && artist) void this.ctx.libtools?.afterDownload(artist, album).catch((err) => this.ctx.log.debug({ err }, 'library tidy-up after download failed'));
      const artists = row.kind === 'album' ? (meta.album?.artists ?? []) : (meta.track?.artists ?? []);
      this.ctx.artistImages?.afterDownload(artists.length ? artists : [{ name: artist }]);
    } else if (row.kind === 'artist') {
      this.ctx.artistImages?.afterDownload([{ id: row.tidal_id, name: row.title }]);
    }
    const updated = this.update(row.id, { status: 'available', completed_at: nowIso(), navidrome_id: navidromeId, reason: note, error: null });
    // Everyone who joined this download is done too.
    const siblings = this.ctx.db.all<RequestRow>(
      "SELECT * FROM requests WHERE kind = ? AND tidal_id = ? AND tidarr_instance_id IS ? AND id != ? AND status = 'importing'",
      row.kind,
      row.tidal_id,
      row.tidarr_instance_id,
      row.id,
    );
    for (const s of [updated ?? row, ...siblings]) {
      if (s.id !== row.id) this.update(s.id, { status: 'available', completed_at: nowIso(), navidrome_id: navidromeId, reason: note });
      if (s.source !== 'mirror' && s.source !== 'import' && s.source !== 'collection' && s.source !== 'library') {
        this.notify(s.user_id, 'ready', {
          title: 'Ready to play',
          body: `${s.title}${s.subtitle && s.kind !== 'playlist' ? ` · ${s.subtitle}` : ''} is in your library.`,
          url: this.listenUrl({ kind: s.kind, navidrome_id: navidromeId }) ?? `/downloads?tab=requests`,
          tag: `req-${s.id}`,
          image: s.image,
        });
      }
    }
    this.ctx.sse.toAll({ type: 'library', changed: { tidalIds: [row.tidal_id] } });
    void this.ctx.mirrors.onLibraryChanged().catch(() => {});
    void this.ctx.appends.onLibraryChanged().catch(() => {});
  }

  /* -------------------------------------------------------------- approvals & lifecycle */

  private notify(userId: string, pref: 'ready' | 'approvals' | 'releases' | 'digest', n: { title: string; body: string; url: string; tag?: string; image?: string | null }): void {
    void this.ctx.push.notifyUser(userId, pref, n).catch(() => {});
  }

  private notifyApprovers(row: RequestRow, requester: UserRow): void {
    const pending = this.ctx.users.pendingApprovals();
    this.ctx.sse.toAdmins({ type: 'approvals', pending });
    for (const admin of this.ctx.db.all<{ id: string }>('SELECT id FROM users WHERE is_admin = 1')) {
      this.notify(admin.id, 'approvals', {
        title: `${requester.name} would like ${row.kind === 'artist' ? 'a discography' : 'a big download'}`,
        body: `${row.title}${row.reason ? ` — ${row.reason}` : ''}`,
        url: '/admin?tab=approvals',
        tag: `approve-${row.id}`,
        image: row.image,
      });
    }
  }

  async decide(admin: UserRow, id: string, approve: boolean, note?: string): Promise<DownloadRequest> {
    const row = this.get(id);
    if (!row) throw notFound('Request not found.');
    if (row.status !== 'pending_approval') throw conflict('That request was already handled.');
    this.ctx.audit.log({ userId: admin.id, username: admin.username, action: approve ? 'request.approve' : 'request.deny', detail: { id, title: row.title } });
    if (approve) {
      const r = this.update(id, { status: 'queued', decided_by: admin.id, reason: null })!;
      await this.dispatch(r);
      this.notify(row.user_id, 'ready', { title: 'Approved', body: `${row.title} is on its way.`, url: '/downloads?tab=requests', tag: `req-${id}` });
    } else {
      this.update(id, { status: 'denied', decided_by: admin.id, reason: note?.slice(0, 200) || 'Not this time.' });
      this.notify(row.user_id, 'ready', { title: 'Request declined', body: `${row.title}${note ? ` — ${note}` : ''}`, url: '/downloads?tab=requests', tag: `req-${id}` });
    }
    this.ctx.sse.toAdmins({ type: 'approvals', pending: this.ctx.users.pendingApprovals() });
    return this.dto(this.get(id)!);
  }

  async cancel(user: UserRow, id: string): Promise<DownloadRequest> {
    const row = this.get(id);
    if (!row) throw notFound('Request not found.');
    if (row.user_id !== user.id && !user.is_admin) throw forbidden();
    if (!['pending_approval', 'queued'].includes(row.status)) throw conflict('It’s already downloading — it can’t be canceled now.');
    if (row.status === 'queued' && row.tidarr_id && row.tidarr_instance_id) {
      const others = this.ctx.db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM requests WHERE tidarr_id = ? AND tidarr_instance_id = ? AND id != ? AND status IN ('queued','downloading','processing')",
        row.tidarr_id,
        row.tidarr_instance_id,
        row.id,
      )?.n;
      if (!others) await this.ctx.tidarrs.client(row.tidarr_instance_id).remove(row.tidarr_id).catch(() => {});
    }
    this.ctx.audit.log({ userId: user.id, username: user.username, action: 'request.cancel', detail: { id, title: row.title } });
    this.update(id, { status: 'canceled' });
    if (row.status === 'pending_approval') this.ctx.sse.toAdmins({ type: 'approvals', pending: this.ctx.users.pendingApprovals() });
    return this.dto(this.get(id)!);
  }

  async retry(user: UserRow, id: string): Promise<DownloadRequest> {
    const row = this.get(id);
    if (!row) throw notFound('Request not found.');
    if (row.user_id !== user.id && !user.is_admin) throw forbidden();
    if (row.status !== 'failed') throw conflict('Only failed requests can be retried.');
    const r = this.update(id, { status: 'queued', error: null, progress_current: null, progress_total: null })!;
    await this.dispatch(r);
    return this.dto(this.get(id)!);
  }

  purgeOld(): void {
    this.ctx.db.run(
      "DELETE FROM requests WHERE status IN ('available','denied','canceled','failed') AND updated_at < ?",
      new Date(Date.now() - 180 * 24 * 3600_000).toISOString(),
    );
  }
}
