import { UpstreamError, unavailable } from '../lib/errors.js';
import { http, httpJson } from '../lib/http.js';
import { TtlCache } from '../lib/cache.js';

export type TidarrStatus = 'queue_download' | 'download' | 'queue_processing' | 'processing' | 'queue' | 'finished' | 'error';

export interface TidarrItem {
  id: string;
  artist: string;
  title: string;
  type: string;
  status: TidarrStatus;
  quality?: string;
  url: string;
  loading?: boolean;
  error?: boolean;
  errorStage?: 'download' | 'post_processing';
  skipped?: boolean;
  rateLimited?: boolean;
  progress?: { current: number; total: number };
  source?: string;
}

export interface TidarrQueueSnapshot {
  items: TidarrItem[];
  isPaused?: boolean;
}

interface TidarrSettings {
  noToken: boolean;
  parameters?: Record<string, string | undefined>;
  tiddl_config?: {
    auth?: { country_code?: string; user_id?: string };
    download?: { track_quality?: string };
  };
}

export interface TidarrConn {
  url: string;
  apiKey: string;
}

/**
 * Client for a LAN tidarr instance. tidarr owns the Tidal login and all downloading;
 * Tidepool only ever issues read-only GETs through its Tidal proxy, plus queue writes.
 * The Tidal token inside /api/settings is never retained or forwarded.
 */
export class TidarrClient {
  private settingsCache = new TtlCache<{ country: string; quality: string | null; version: string | null; noToken: boolean }>(4, 5 * 60_000);

  constructor(private conn: () => TidarrConn) {}

  /** Forget cached tidarr details (after its address or key changes). */
  reset(): void {
    this.settingsCache.clear();
  }

  get configured(): boolean {
    const c = this.conn();
    return !!c.url;
  }

  private base(): TidarrConn {
    const c = this.conn();
    if (!c.url) throw unavailable('tidarr is not configured yet. An admin can set it up in Settings.');
    return c;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const c = this.base();
    return { ...(c.apiKey ? { 'x-api-key': c.apiKey } : {}), ...extra };
  }

  async info(force = false): Promise<{ country: string; quality: string | null; version: string | null; noToken: boolean }> {
    if (force) this.settingsCache.clear();
    return this.settingsCache.wrap('s', 5 * 60_000, async () => {
      const { url } = this.base();
      const s = await httpJson<TidarrSettings>(`${url}/api/settings`, {
        headers: this.headers(),
        service: 'tidarr',
        timeoutMs: 10_000,
        retries: 1,
      });
      return {
        country: s.tiddl_config?.auth?.country_code || 'US',
        quality: s.tiddl_config?.download?.track_quality ?? null,
        version: s.parameters?.TIDARR_VERSION ?? null,
        noToken: !!s.noToken,
      };
    });
  }

  /** GET through tidarr's Tidal proxy (api.tidal.com). */
  async tidal<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const { url } = this.base();
    const { country } = await this.info();
    const u = new URL(`${url}/proxy/tidal${path.startsWith('/') ? path : `/${path}`}`);
    u.searchParams.set('countryCode', country);
    u.searchParams.set('deviceType', 'BROWSER');
    u.searchParams.set('locale', 'en_US');
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.searchParams.set(k, String(v));
    const res = await http(u.toString(), {
      headers: this.headers({ accept: 'application/json' }),
      service: 'tidal',
      timeoutMs: 15_000,
      retries: 2,
    });
    if (res.status === 401) {
      await res.body?.cancel().catch(() => {});
      throw new UpstreamError('tidal', 401, "tidarr's Tidal login needs attention. Re-authorize Tidal in tidarr.");
    }
    if (res.status === 403) {
      await res.body?.cancel().catch(() => {});
      throw new UpstreamError('tidarr', 403, 'tidarr rejected the API key. Check it in Settings.');
    }
    if (res.status === 404) {
      await res.body?.cancel().catch(() => {});
      throw new UpstreamError('tidal', 404, 'Not found on Tidal.');
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new UpstreamError('tidal', res.status, `Tidal returned ${res.status}${text ? `: ${text.slice(0, 160)}` : ''}`);
    }
    return (await res.json()) as T;
  }

  async queue(): Promise<TidarrItem[]> {
    const { url } = this.base();
    const r = await httpJson<{ queue: TidarrItem[] }>(`${url}/api/queue/list`, { headers: this.headers(), service: 'tidarr', retries: 1 });
    return r.queue ?? [];
  }

  async save(item: { id: string; type: string; url: string; title: string; artist: string }): Promise<void> {
    const { url } = this.base();
    const res = await http(`${url}/api/save`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({
        item: { ...item, status: 'queue_download', loading: true, error: false },
      }),
      service: 'tidarr',
      timeoutMs: 15_000,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new UpstreamError('tidarr', res.status, `tidarr refused the download (${res.status})${text ? `: ${text.slice(0, 160)}` : ''}`);
    }
    await res.body?.cancel().catch(() => {});
  }

  async remove(id: string): Promise<void> {
    const { url } = this.base();
    const res = await http(`${url}/api/remove`, {
      method: 'DELETE',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({ id }),
      service: 'tidarr',
    });
    await res.body?.cancel().catch(() => {});
  }

  /** tidarr's own signed stream URL (LOSSLESS first) — used as a preview fallback. */
  async signedStreamUrl(trackId: string): Promise<string> {
    const { url } = this.base();
    const r = await httpJson<{ url: string }>(`${url}/api/stream/sign/${encodeURIComponent(trackId)}`, {
      headers: this.headers(),
      service: 'tidarr',
    });
    // tidarr returns a path relative to its own base (it may include URL_BASE)
    const origin = new URL(url);
    return new URL(r.url, `${origin.protocol}//${origin.host}`).toString();
  }

  /**
   * Live queue feed via tidarr's SSE endpoint, with automatic reconnect and a polling
   * fallback. Returns a stop function.
   */
  subscribe(onSnapshot: (s: TidarrQueueSnapshot) => void, log: (msg: string, err?: unknown) => void): () => void {
    let stopped = false;
    let ctrl: AbortController | null = null;
    let backoff = 2_000;
    let pollTimer: NodeJS.Timeout | null = null;

    const poll = async () => {
      if (stopped) return;
      try {
        if (this.configured) onSnapshot({ items: await this.queue() });
      } catch {
        /* surfaced elsewhere */
      }
    };

    const connect = async () => {
      while (!stopped) {
        if (!this.configured) {
          await new Promise((r) => setTimeout(r, 10_000));
          continue;
        }
        ctrl = new AbortController();
        try {
          const { url } = this.base();
          const res = await fetch(`${url}/api/stream-processing`, {
            headers: { ...this.headers(), accept: 'text/event-stream' },
            signal: ctrl.signal,
          });
          if (!res.ok || !res.body) throw new Error(`SSE ${res.status}`);
          backoff = 2_000;
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
          let buf = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += value;
            let idx: number;
            while ((idx = buf.indexOf('\n\n')) >= 0) {
              const chunk = buf.slice(0, idx);
              buf = buf.slice(idx + 2);
              const data = chunk
                .split('\n')
                .filter((l) => l.startsWith('data:'))
                .map((l) => l.slice(5).trimStart())
                .join('\n');
              if (!data) continue;
              try {
                const parsed = JSON.parse(data) as TidarrQueueSnapshot;
                if (Array.isArray(parsed.items)) onSnapshot(parsed);
              } catch (err) {
                log('tidarr SSE payload parse failed', err);
              }
            }
          }
        } catch (err) {
          if (stopped) return;
          log(`tidarr queue feed dropped; retrying in ${Math.round(backoff / 1000)}s`, err);
          if (!pollTimer) pollTimer = setInterval(poll, 5_000);
        }
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 60_000);
      }
    };

    void connect();
    return () => {
      stopped = true;
      ctrl?.abort();
      if (pollTimer) clearInterval(pollTimer);
    };
  }

  async health(): Promise<{ ok: boolean; message: string; latencyMs: number }> {
    const start = Date.now();
    try {
      const info = await this.info(true);
      const latencyMs = Date.now() - start;
      if (info.noToken) return { ok: false, message: 'tidarr is up, but it is not signed in to Tidal.', latencyMs };
      return { ok: true, message: `Connected${info.version ? ` (tidarr ${info.version})` : ''} · Tidal region ${info.country}`, latencyMs };
    } catch (err) {
      return { ok: false, message: (err as Error).message, latencyMs: Date.now() - start };
    }
  }
}
