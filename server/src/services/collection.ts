import type { Album, CollectionItem, CollectionOverview, CollectionStatus, Progress } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { nowIso, parseJson } from '../db/index.js';
import { seal, tryUnseal } from '../lib/crypto.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { DiscogsClient } from '../integrations/discogs.js';
import { encodeUrlRef } from '../integrations/tidal.js';
import type { UserRow } from '../security/sessions.js';
import { MATCHED, Matcher, REVIEW } from './matcher.js';

interface AccountRow {
  user_id: string;
  username: string;
  token: string | null;
  status: string;
  error: string | null;
  last_sync_at: string | null;
}

interface ItemRow {
  user_id: string;
  release_id: number;
  title: string;
  artist: string;
  year: number | null;
  format: string | null;
  cover: string | null;
  barcode: string | null;
  track_count: number | null;
  match_album: string | null;
  match_confidence: number;
  match_status: 'pending' | 'matched' | 'review' | 'none' | 'manual';
  details_fetched: number;
}

/**
 * Your physical shelf → Tidal. Matches Discogs releases by barcode first (exact), then by
 * artist/title/track count, and offers one-tap downloads for what you own but haven't grabbed.
 */
export class CollectionService {
  private discogs: DiscogsClient;
  private matcher: Matcher;
  private progress = new Map<string, Progress>();

  constructor(private ctx: Ctx) {
    this.discogs = new DiscogsClient(ctx.cfg.discogsApiUrl, () => ctx.settings.get('discogsUserAgent'));
    this.matcher = new Matcher(ctx);
  }

  private account(userId: string): AccountRow | undefined {
    return this.ctx.db.get<AccountRow>('SELECT * FROM discogs_accounts WHERE user_id = ?', userId);
  }

  async connect(user: UserRow, token: string): Promise<CollectionOverview> {
    const t = token.trim();
    if (!/^[A-Za-z0-9]{20,64}$/.test(t)) throw badRequest('That doesn’t look like a Discogs personal access token.');
    const { username } = await this.discogs.identity(t);
    this.ctx.db.run(
      `INSERT INTO discogs_accounts (user_id, username, token, status) VALUES (?, ?, ?, 'connected')
       ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, token = excluded.token, status = 'connected', error = NULL`,
      user.id,
      username,
      seal(t, 'discogs'),
    );
    this.ctx.audit.log({ userId: user.id, username: user.username, action: 'discogs.connect', detail: { discogs: username } });
    void this.sync(user).catch(() => {});
    return this.overview(user);
  }

  disconnect(user: UserRow): void {
    this.ctx.db.tx(() => {
      this.ctx.db.run('DELETE FROM discogs_accounts WHERE user_id = ?', user.id);
      this.ctx.db.run('DELETE FROM collection_items WHERE user_id = ?', user.id);
    });
  }

  private emitProgress(userId: string): void {
    this.ctx.sse.toUser(userId, { type: 'collection', progress: this.progress.get(userId) ?? null, syncing: this.progress.has(userId) });
  }

  async sync(user: UserRow): Promise<void> {
    if (this.progress.has(user.id)) throw conflict('Already syncing.');
    const acct = this.account(user.id);
    const token = tryUnseal(acct?.token, 'discogs');
    if (!acct || !token) throw badRequest('Connect Discogs first.');
    this.progress.set(user.id, { current: 0, total: 0 });
    this.emitProgress(user.id);
    try {
      // 1) Pull the collection list
      const seen = new Set<number>();
      for await (const page of this.discogs.collection(acct.username, token)) {
        this.ctx.db.tx(() => {
          for (const r of page.releases) {
            seen.add(r.id);
            this.ctx.db.run(
              `INSERT INTO collection_items (user_id, release_id, title, artist, year, format, cover, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(user_id, release_id) DO UPDATE SET title = excluded.title, artist = excluded.artist, year = excluded.year,
                 format = excluded.format, cover = excluded.cover`,
              user.id,
              r.id,
              r.title,
              r.artist,
              r.year,
              r.format,
              r.cover ? encodeUrlRef(r.cover) : null,
              r.addedAt,
            );
          }
        });
        this.progress.set(user.id, { current: seen.size, total: page.total });
        this.emitProgress(user.id);
      }
      if (seen.size) {
        const keep = [...seen];
        const existing = this.ctx.db.all<{ release_id: number }>('SELECT release_id FROM collection_items WHERE user_id = ?', user.id);
        for (const e of existing) if (!keep.includes(e.release_id)) this.ctx.db.run('DELETE FROM collection_items WHERE user_id = ? AND release_id = ?', user.id, e.release_id);
      }

      // 2) Details (barcode, track count) + match, for anything not yet matched
      const todo = this.ctx.db.all<ItemRow>(
        "SELECT * FROM collection_items WHERE user_id = ? AND match_status IN ('pending') ORDER BY added_at DESC",
        user.id,
      );
      let done = 0;
      this.progress.set(user.id, { current: 0, total: todo.length });
      for (const it of todo) {
        let barcode = it.barcode;
        let trackCount = it.track_count;
        if (!it.details_fetched) {
          try {
            const d = await this.discogs.details(it.release_id, token);
            barcode = d.barcode;
            trackCount = d.trackCount;
          } catch {
            /* match without details */
          }
        }
        const { match, confidence } = await this.matcher.matchAlbum({ artist: it.artist, title: it.title, year: it.year, trackCount, barcode });
        const status = match && confidence >= MATCHED ? 'matched' : match && confidence >= REVIEW ? 'review' : 'none';
        this.ctx.db.run(
          'UPDATE collection_items SET barcode = ?, track_count = ?, details_fetched = 1, match_album = ?, match_confidence = ?, match_status = ? WHERE user_id = ? AND release_id = ?',
          barcode,
          trackCount,
          match ? JSON.stringify(match) : null,
          confidence,
          status,
          user.id,
          it.release_id,
        );
        done++;
        this.progress.set(user.id, { current: done, total: todo.length });
        if (done % 3 === 0 || done === todo.length) this.emitProgress(user.id);
      }
      this.ctx.db.run("UPDATE discogs_accounts SET last_sync_at = ?, status = 'synced', error = NULL WHERE user_id = ?", nowIso(), user.id);
    } catch (err) {
      this.ctx.db.run("UPDATE discogs_accounts SET status = 'error', error = ? WHERE user_id = ?", (err as Error).message.slice(0, 300), user.id);
      throw err;
    } finally {
      this.progress.delete(user.id);
      this.emitProgress(user.id);
    }
  }

  private toItem(r: ItemRow): CollectionItem {
    const match = parseJson<Album | null>(r.match_album, null);
    const annotated = match ? this.ctx.catalog.albums([match])[0]! : null;
    let status: CollectionStatus;
    if (r.match_status === 'pending') status = 'pending';
    else if (!annotated) status = r.match_status === 'review' ? 'review' : 'not-on-tidal';
    else if (annotated.lib?.state === 'full') status = 'in-library';
    else if (annotated.req) status = 'requested';
    else if (r.match_status === 'review') status = 'review';
    else status = 'ready';
    return {
      releaseId: r.release_id,
      title: r.title,
      artist: r.artist,
      year: r.year,
      format: r.format,
      cover: r.cover,
      barcode: r.barcode,
      match: annotated,
      confidence: r.match_confidence,
      status,
    };
  }

  overview(user: UserRow): CollectionOverview {
    const acct = this.account(user.id);
    const items = this.ctx.db.all<ItemRow>('SELECT * FROM collection_items WHERE user_id = ? ORDER BY artist COLLATE NOCASE, year', user.id).map((r) => this.toItem(r));
    const counts = { pending: 0, 'in-library': 0, ready: 0, review: 0, 'not-on-tidal': 0, requested: 0 } as Record<CollectionStatus, number>;
    for (const i of items) counts[i.status]++;
    return {
      account: acct ? { username: acct.username, lastSyncAt: acct.last_sync_at, status: acct.status, error: acct.error } : null,
      syncing: this.progress.has(user.id),
      progress: this.progress.get(user.id) ?? null,
      counts,
      items,
    };
  }

  async setMatch(user: UserRow, releaseId: number, albumId: string | null): Promise<CollectionItem> {
    const r = this.ctx.db.get<ItemRow>('SELECT * FROM collection_items WHERE user_id = ? AND release_id = ?', user.id, releaseId);
    if (!r) throw notFound('Not in your collection.');
    if (albumId === null) {
      this.ctx.db.run("UPDATE collection_items SET match_album = NULL, match_status = 'none', match_confidence = 0 WHERE user_id = ? AND release_id = ?", user.id, releaseId);
    } else {
      if (!/^\d{1,15}$/.test(albumId)) throw badRequest('Bad album id.');
      const { album } = await this.ctx.tidal.album(albumId);
      this.ctx.db.run(
        "UPDATE collection_items SET match_album = ?, match_status = 'manual', match_confidence = 1 WHERE user_id = ? AND release_id = ?",
        JSON.stringify(album),
        user.id,
        releaseId,
      );
    }
    return this.toItem(this.ctx.db.get<ItemRow>('SELECT * FROM collection_items WHERE user_id = ? AND release_id = ?', user.id, releaseId)!);
  }

  /** Request every owned-but-missing album (or the given releases). */
  async grab(user: UserRow, releaseIds: number[] | 'all-ready'): Promise<{ queued: number }> {
    const items = this.overview(user).items.filter((i) => (releaseIds === 'all-ready' ? i.status === 'ready' : releaseIds.includes(i.releaseId) && i.match && i.status !== 'in-library'));
    let queued = 0;
    for (const it of items) {
      try {
        await this.ctx.requests.create(user, { kind: 'album', id: it.match!.id, source: 'collection' });
        queued++;
      } catch (err) {
        this.ctx.log.debug({ err, release: it.releaseId }, 'collection grab skipped');
      }
    }
    this.ctx.audit.log({ userId: user.id, username: user.username, action: 'collection.grab', detail: { queued } });
    return { queued };
  }
}
