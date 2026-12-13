import type { RequestStatus, TidarrInstance, TidarrInstanceInput } from '@tidepool/shared';
import type { Db } from '../db/index.js';
import { nowIso } from '../db/index.js';
import type { Settings } from '../db/settings.js';
import { seal, tryUnseal, uuid } from '../lib/crypto.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { TidarrClient, type TidarrConn } from '../integrations/tidarr.js';

interface InstanceRow {
  id: string;
  name: string;
  url: string;
  api_key: string | null;
  is_default: number;
  position: number;
  created_at: string;
}

interface Loaded extends InstanceRow {
  conn: TidarrConn;
}

export const MASK = '••••••••';

/** Statuses where tidarr is (or is about to be) working on it. */
const IN_FLIGHT: RequestStatus[] = ['queued', 'downloading', 'processing'];

function cleanUrl(url: string): string {
  const u = url.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s]+$/.test(u)) throw badRequest('The tidarr address must be an http(s) URL, like http://192.168.1.10:8484.');
  return u;
}

function cleanName(name: string): string {
  const n = name.trim().replace(/\s+/g, ' ');
  if (!n) throw badRequest('Give this tidarr a name, like “Adam” or “Sarah’s music”.');
  return n.slice(0, 60);
}

/**
 * All configured tidarr instances. Each one is its own download engine, usually saving into
 * its own music folder, so a household can keep separate libraries. Every person downloads
 * through their assigned instance (or the default). Catalog reads (search, previews, the Tidal
 * region) go through the default instance, since any signed-in tidarr can answer them.
 */
export class TidarrPool {
  private rows: Loaded[] | null = null;
  private clients = new Map<string, TidarrClient>();
  private listeners = new Set<() => void>();
  /** Read-only Tidal access, always through the default instance. */
  readonly catalog: TidarrClient;

  constructor(private db: Db) {
    this.catalog = new TidarrClient(() => this.defaultRow()?.conn ?? { url: '', apiKey: '' });
  }

  /* ------------------------------------------------------------ reading */

  private load(): Loaded[] {
    if (!this.rows) {
      this.rows = this.db
        .all<InstanceRow>('SELECT * FROM tidarr_instances ORDER BY position, created_at')
        .map((r) => ({ ...r, conn: { url: r.url, apiKey: r.api_key ? (tryUnseal(r.api_key, 'tidarr') ?? '') : '' } }));
    }
    return this.rows;
  }

  private changed(): void {
    this.rows = null;
    this.catalog.reset();
    for (const c of this.clients.values()) c.reset();
    for (const l of this.listeners) l();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get configured(): boolean {
    return this.load().length > 0;
  }

  ids(): string[] {
    return this.load().map((r) => r.id);
  }

  private byId(id: string | null | undefined): Loaded | undefined {
    return id ? this.load().find((r) => r.id === id) : undefined;
  }

  private defaultRow(): Loaded | undefined {
    const rows = this.load();
    return rows.find((r) => r.is_default) ?? rows[0];
  }

  defaultId(): string | null {
    return this.defaultRow()?.id ?? null;
  }

  name(id: string | null | undefined): string | null {
    return this.byId(id)?.name ?? null;
  }

  /** The instance id to use: the given one if it still exists, otherwise the default. */
  resolve(id: string | null | undefined): string | null {
    return this.byId(id)?.id ?? this.defaultId();
  }

  /** Where this person's downloads go. */
  forUser(userId: string): string | null {
    const row = this.db.get<{ tidarr_instance_id: string | null }>('SELECT tidarr_instance_id FROM users WHERE id = ?', userId);
    return this.resolve(row?.tidarr_instance_id);
  }

  /** A client bound to one instance. It follows edits to that instance and fails clearly once it is removed. */
  client(id: string): TidarrClient {
    let c = this.clients.get(id);
    if (!c) {
      c = new TidarrClient(() => this.byId(id)?.conn ?? { url: '', apiKey: '' });
      this.clients.set(id, c);
    }
    return c;
  }

  /** Connection details, for noticing when a live queue feed must reconnect. */
  connKey(id: string): string | null {
    const r = this.byId(id);
    return r ? `${r.conn.url}\n${r.conn.apiKey}` : null;
  }

  list(): TidarrInstance[] {
    const def = this.defaultId();
    const ph = IN_FLIGHT.map(() => '?').join(',');
    return this.load().map((r) => ({
      id: r.id,
      name: r.name,
      url: r.url,
      hasApiKey: !!r.conn.apiKey,
      isDefault: r.id === def,
      people: this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users WHERE tidarr_instance_id = ?', r.id)?.n ?? 0,
      activeDownloads:
        this.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM requests WHERE tidarr_instance_id = ? AND status IN (${ph})`, r.id, ...IN_FLIGHT)?.n ?? 0,
    }));
  }

  /* ------------------------------------------------------------ editing */

  add(input: TidarrInstanceInput): TidarrInstance {
    const id = uuid();
    const first = this.load().length === 0;
    const position = (this.db.get<{ p: number | null }>('SELECT MAX(position) AS p FROM tidarr_instances')?.p ?? -1) + 1;
    const key = input.apiKey && input.apiKey !== MASK ? input.apiKey.trim() : '';
    this.db.tx(() => {
      if (input.isDefault && !first) this.db.run('UPDATE tidarr_instances SET is_default = 0');
      this.db.run(
        'INSERT INTO tidarr_instances (id, name, url, api_key, is_default, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id,
        cleanName(input.name),
        cleanUrl(input.url),
        key ? seal(key, 'tidarr') : null,
        first || !!input.isDefault,
        position,
        nowIso(),
      );
    });
    this.backfillRequests();
    this.changed();
    return this.list().find((i) => i.id === id)!;
  }

  update(id: string, input: Partial<TidarrInstanceInput>): TidarrInstance {
    const row = this.byId(id);
    if (!row) throw notFound('That tidarr is gone. Reload the page.');
    this.db.tx(() => {
      if (input.name !== undefined) this.db.run('UPDATE tidarr_instances SET name = ? WHERE id = ?', cleanName(input.name), id);
      if (input.url !== undefined) this.db.run('UPDATE tidarr_instances SET url = ? WHERE id = ?', cleanUrl(input.url), id);
      if (input.apiKey !== undefined && input.apiKey !== MASK) {
        const key = input.apiKey.trim();
        this.db.run('UPDATE tidarr_instances SET api_key = ? WHERE id = ?', key ? seal(key, 'tidarr') : null, id);
      }
      if (input.isDefault) {
        this.db.run('UPDATE tidarr_instances SET is_default = 0');
        this.db.run('UPDATE tidarr_instances SET is_default = 1 WHERE id = ?', id);
      }
    });
    this.changed();
    return this.list().find((i) => i.id === id)!;
  }

  remove(id: string): void {
    const info = this.list().find((i) => i.id === id);
    if (!info) throw notFound('That tidarr is gone. Reload the page.');
    if (info.activeDownloads > 0) {
      throw conflict(`${info.name} still has ${info.activeDownloads} download${info.activeDownloads === 1 ? '' : 's'} going. Try again once they finish.`);
    }
    this.db.tx(() => {
      this.db.run('DELETE FROM tidarr_instances WHERE id = ?', id);
      this.db.run('UPDATE users SET tidarr_instance_id = NULL WHERE tidarr_instance_id = ?', id);
      if (info.isDefault) {
        const next = this.db.get<{ id: string }>('SELECT id FROM tidarr_instances ORDER BY position, created_at LIMIT 1');
        if (next) this.db.run('UPDATE tidarr_instances SET is_default = 1 WHERE id = ?', next.id);
      }
    });
    this.clients.delete(id);
    this.changed();
  }

  /** null sends the person back to the default instance. */
  assignUser(userId: string, instanceId: string | null): void {
    if (instanceId && !this.byId(instanceId)) throw badRequest('That tidarr doesn’t exist.');
    const res = this.db.run('UPDATE users SET tidarr_instance_id = ? WHERE id = ?', instanceId, userId);
    if (!res.changes) throw notFound('Person not found.');
  }

  /* ------------------------------------------------------------ first start after upgrading */

  /**
   * Older versions had one tidarr, set by TIDARR_URL / TIDARR_API_KEY or in settings. Turn
   * that into the first instance, once. The env value wins because it used to lock the setting.
   */
  bootstrap(settings: Settings, legacyEnv: Record<string, string>): { imported: boolean; ignoredEnv: boolean } {
    const storedUrl = settings.takeRetired('tidarrUrl');
    const storedKey = settings.takeRetired('tidarrApiKey');
    if (this.load().length > 0) {
      this.backfillRequests();
      return { imported: false, ignoredEnv: !!legacyEnv.tidarrUrl };
    }
    const url = legacyEnv.tidarrUrl || storedUrl;
    if (!url) return { imported: false, ignoredEnv: false };
    const apiKey = (legacyEnv.tidarrUrl ? legacyEnv.tidarrApiKey : storedKey) || storedKey || legacyEnv.tidarrApiKey || '';
    try {
      this.add({ name: 'tidarr', url, apiKey, isDefault: true });
    } catch {
      return { imported: false, ignoredEnv: false };
    }
    return { imported: true, ignoredEnv: false };
  }

  /** Requests from before multiple instances belong to the default one. */
  private backfillRequests(): void {
    const def = this.db.get<{ id: string }>('SELECT id FROM tidarr_instances ORDER BY is_default DESC, position, created_at LIMIT 1');
    if (def) this.db.run('UPDATE requests SET tidarr_instance_id = ? WHERE tidarr_instance_id IS NULL', def.id);
  }
}
