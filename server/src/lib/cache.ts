import type { Db } from '../db/index.js';

interface Entry<V> {
  value: V;
  expires: number;
}

/** Small in-memory TTL + LRU cache. */
export class TtlCache<V> {
  private map = new Map<string, Entry<V>>();
  constructor(
    private max = 500,
    private defaultTtlMs = 5 * 60_000,
  ) {}

  get(key: string): V | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.expires < Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, e);
    return e.value;
  }

  set(key: string, value: V, ttlMs = this.defaultTtlMs): void {
    this.map.delete(key);
    this.map.set(key, { value, expires: Date.now() + ttlMs });
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  /** Coalesces concurrent loads of the same key. */
  private inflight = new Map<string, Promise<V>>();
  async wrap(key: string, ttlMs: number, load: () => Promise<V>): Promise<V> {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const p = load()
      .then((v) => {
        this.set(key, v, ttlMs);
        return v;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }
}

/** Persistent key/value cache (survives restarts) for slow-to-rebuild lookups. */
export class KvCache {
  constructor(private db: Db) {}

  get<T>(key: string): T | undefined {
    const row = this.db.get<{ value: string; expires_at: number | null }>('SELECT value, expires_at FROM kv WHERE key = ?', key);
    if (!row) return undefined;
    if (row.expires_at !== null && row.expires_at < Date.now()) {
      this.db.run('DELETE FROM kv WHERE key = ?', key);
      return undefined;
    }
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return undefined;
    }
  }

  set(key: string, value: unknown, ttlMs?: number): void {
    this.db.run(
      'INSERT INTO kv (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at',
      key,
      JSON.stringify(value),
      ttlMs ? Date.now() + ttlMs : null,
    );
  }

  delete(key: string): void {
    this.db.run('DELETE FROM kv WHERE key = ?', key);
  }

  purgeExpired(): void {
    this.db.run('DELETE FROM kv WHERE expires_at IS NOT NULL AND expires_at < ?', Date.now());
  }
}
