import type { ImportDetail, ImportItem, ImportSummary, Track } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { nowIso, parseJson } from '../db/index.js';
import { uuid } from '../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { fetchApplePlaylist, fetchSpotifyPlaylist, type ExternalPlaylist } from '../integrations/playlists.js';
import type { UserRow } from '../security/sessions.js';
import { detectImport } from './links.js';
import { MATCHED, Matcher, REVIEW } from './matcher.js';

interface ImportRow {
  id: string;
  user_id: string;
  source: 'spotify' | 'apple';
  url: string;
  title: string;
  image: string | null;
  status: ImportSummary['status'];
  error: string | null;
  items: string;
  mirror_id: string | null;
  created_at: string;
  updated_at: string;
}

export class ImportService {
  private matcher: Matcher;
  private running = new Set<string>();

  constructor(private ctx: Ctx) {
    this.matcher = new Matcher(ctx);
  }

  private summary(r: ImportRow): ImportSummary {
    const items = parseJson<ImportItem[]>(r.items, []);
    return {
      id: r.id,
      source: r.source,
      url: r.url,
      title: r.title,
      image: r.image,
      status: r.status,
      error: r.error,
      total: items.length,
      matched: items.filter((i) => i.status === 'matched').length,
      review: items.filter((i) => i.status === 'review').length,
      missing: items.filter((i) => i.status === 'missing').length,
      createdAt: r.created_at,
      mirrorId: r.mirror_id,
    };
  }

  private row(user: UserRow, id: string): ImportRow {
    const r = this.ctx.db.get<ImportRow>('SELECT * FROM imports WHERE id = ?', id);
    if (!r) throw notFound('Import not found.');
    if (r.user_id !== user.id) throw forbidden();
    return r;
  }

  private save(id: string, patch: Partial<Pick<ImportRow, 'title' | 'image' | 'status' | 'error' | 'items' | 'mirror_id'>>): void {
    const keys = Object.keys(patch) as (keyof typeof patch)[];
    if (!keys.length) return;
    this.ctx.db.run(`UPDATE imports SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map((k) => patch[k] ?? null), nowIso(), id);
    const r = this.ctx.db.get<ImportRow>('SELECT * FROM imports WHERE id = ?', id);
    if (r) this.ctx.sse.toUser(r.user_id, { type: 'import', import: this.summary(r) });
  }

  list(user: UserRow): ImportSummary[] {
    return this.ctx.db.all<ImportRow>('SELECT * FROM imports WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', user.id).map((r) => this.summary(r));
  }

  get(user: UserRow, id: string): ImportDetail {
    const r = this.row(user, id);
    const items = parseJson<ImportItem[]>(r.items, []).map((i) => ({ ...i, match: i.match ? this.ctx.catalog.tracks([i.match])[0]! : null }));
    return { ...this.summary(r), items };
  }

  async start(user: UserRow, url: string): Promise<ImportSummary> {
    const det = detectImport(url);
    if (!det) throw badRequest('Paste a public Spotify or Apple Music playlist link.');
    const running = this.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM imports WHERE user_id = ? AND status IN ('fetching','matching')", user.id)?.n ?? 0;
    if (running >= 2) throw conflict('Two imports are already running — let them finish first.');
    const id = uuid();
    const now = nowIso();
    this.ctx.db.run(
      `INSERT INTO imports (id, user_id, source, url, title, status, items, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'fetching', '[]', ?, ?)`,
      id,
      user.id,
      det.source,
      det.url,
      det.source === 'spotify' ? 'Spotify playlist' : 'Apple Music playlist',
      now,
      now,
    );
    this.ctx.audit.log({ userId: user.id, username: user.username, action: 'import.start', detail: { source: det.source, url: det.url } });
    void this.run(id, det).catch((err) => this.save(id, { status: 'failed', error: (err as Error).message.slice(0, 300) }));
    return this.summary(this.ctx.db.get<ImportRow>('SELECT * FROM imports WHERE id = ?', id)!);
  }

  private async run(id: string, det: { source: 'spotify' | 'apple'; url: string; id: string }): Promise<void> {
    this.running.add(id);
    try {
      const pl: ExternalPlaylist =
        det.source === 'spotify' ? await fetchSpotifyPlaylist(det.id, this.ctx.cfg.spotifyWebUrl) : await fetchApplePlaylist(det.url);
      if (!pl.tracks.length) throw new Error('That playlist looks empty.');
      const items: ImportItem[] = pl.tracks.slice(0, 1000).map((t, index) => ({
        index,
        source: { title: t.title, artists: t.artists, album: t.album ?? null, duration: t.duration ?? null, isrc: t.isrc ?? null },
        match: null,
        confidence: 0,
        status: 'missing',
      }));
      // Outside artwork hosts aren't proxied; the first matched Tidal cover stands in later.
      this.save(id, { title: pl.title.slice(0, 200), status: 'matching', items: JSON.stringify(items), error: pl.note ?? null });
      for (let i = 0; i < items.length; i++) {
        const it = items[i]!;
        const { match, confidence } = await this.matcher.matchTrack({ title: it.source.title, artists: it.source.artists, duration: it.source.duration, isrc: it.source.isrc });
        it.match = match;
        it.confidence = confidence;
        it.status = match && confidence >= MATCHED ? 'matched' : match && confidence >= REVIEW ? 'review' : 'missing';
        if (i % 5 === 4 || i === items.length - 1) this.save(id, { items: JSON.stringify(items) });
      }
      const firstCover = items.find((i) => i.match?.album?.cover)?.match?.album?.cover ?? null;
      this.save(id, { status: 'ready', items: JSON.stringify(items), image: firstCover });
    } finally {
      this.running.delete(id);
    }
  }

  async setMatch(user: UserRow, id: string, index: number, trackId: string | null): Promise<ImportDetail> {
    const r = this.row(user, id);
    const items = parseJson<ImportItem[]>(r.items, []);
    const it = items[index];
    if (!it) throw notFound('Item not found.');
    if (trackId === null) {
      it.status = 'skipped';
    } else {
      if (!/^\d{1,15}$/.test(trackId)) throw badRequest('Bad track id.');
      const t = await this.ctx.tidal.track(trackId);
      it.match = t;
      it.confidence = 1;
      it.status = 'matched';
    }
    this.save(id, { items: JSON.stringify(items) });
    return this.get(user, id);
  }

  /** Queue every matched song that isn't already here and mirror the playlist into Navidrome. */
  async commit(user: UserRow, id: string, opts: { name?: string; includeReview?: boolean }): Promise<ImportDetail> {
    const r = this.row(user, id);
    if (r.status !== 'ready' && r.status !== 'committed') throw conflict('This import is still matching.');
    const items = parseJson<ImportItem[]>(r.items, []);
    const chosen = items.filter((i) => i.match && (i.status === 'matched' || (opts.includeReview && i.status === 'review')));
    if (!chosen.length) throw badRequest('Nothing matched yet.');
    const tracks: Track[] = chosen.map((i) => i.match!);
    const title = (opts.name?.trim() || r.title).slice(0, 120);
    const mirrorId = this.ctx.mirrors.createForImport(user, id, title, r.image, tracks);

    const missing = tracks.filter((t) => !this.ctx.library.findSong(t));
    for (const t of missing) {
      try {
        await this.ctx.requests.create(user, { kind: 'track', id: t.id, source: 'import', extraMeta: { importId: id, mirrorId } });
      } catch (err) {
        this.ctx.log.debug({ err, track: t.id }, 'import request skipped');
      }
    }
    this.save(id, { status: 'committed', mirror_id: mirrorId, title });
    this.ctx.audit.log({ userId: user.id, username: user.username, action: 'import.commit', detail: { id, tracks: tracks.length, queued: missing.length } });
    await this.ctx.mirrors.sync(mirrorId);
    return this.get(user, id);
  }

  remove(user: UserRow, id: string): void {
    const r = this.row(user, id);
    if (this.running.has(r.id)) throw conflict('That import is still running.');
    this.ctx.db.run('DELETE FROM imports WHERE id = ?', id);
  }

  /** Imports interrupted by a restart pick up where they left off as failed (user can re-run). */
  recover(): void {
    this.ctx.db.run("UPDATE imports SET status = 'failed', error = 'Interrupted by a restart — start it again.' WHERE status IN ('fetching','matching')");
  }
}
