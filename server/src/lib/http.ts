import { VERSION } from '../config.js';
import { UpstreamError } from './errors.js';

export const USER_AGENT = `Tidepool/${VERSION} (+https://github.com/au12/Tidepool)`;

export interface FetchOpts extends RequestInit {
  timeoutMs?: number;
  service?: string;
  retries?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** fetch with a timeout, a polite User-Agent, and retry on network errors / 429 / 5xx for idempotent calls. */
export async function http(url: string, opts: FetchOpts = {}): Promise<Response> {
  const { timeoutMs = 15_000, service = 'upstream', retries = 0, ...init } = opts;
  const headers = new Headers(init.headers);
  if (!headers.has('user-agent')) headers.set('user-agent', USER_AGENT);
  const method = (init.method ?? 'GET').toUpperCase();
  const idempotent = method === 'GET' || method === 'HEAD';
  let attempt = 0;
  for (;;) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error(`${service} timed out after ${timeoutMs}ms`)), timeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, ctrl.signal]) : ctrl.signal;
    try {
      const res = await fetch(url, { ...init, headers, signal, redirect: init.redirect ?? 'follow' });
      if (idempotent && attempt < retries && (res.status === 429 || res.status >= 500)) {
        const ra = Number(res.headers.get('retry-after'));
        await res.body?.cancel().catch(() => {});
        attempt++;
        await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 10_000) : 400 * 2 ** attempt);
        continue;
      }
      return res;
    } catch (err) {
      if (init.signal?.aborted) throw err;
      if (idempotent && attempt < retries) {
        attempt++;
        await sleep(400 * 2 ** attempt);
        continue;
      }
      throw new UpstreamError(service, 0, `${service} is unreachable: ${(err as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function httpJson<T>(url: string, opts: FetchOpts = {}): Promise<T> {
  const headers = new Headers(opts.headers);
  if (!headers.has('accept')) headers.set('accept', 'application/json');
  const res = await http(url, { ...opts, headers });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new UpstreamError(opts.service ?? 'upstream', res.status, `${opts.service ?? 'upstream'} returned ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`);
  }
  return (await res.json()) as T;
}

/** Only allow http(s) URLs to explicitly configured hosts — the SSRF guard for user-supplied links. */
export function parseHttpUrl(input: string): URL | null {
  try {
    const u = new URL(input.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    return u;
  } catch {
    return null;
  }
}

export function hostMatches(host: string, allowed: string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return allowed.some((a) => {
    const d = a.toLowerCase();
    return d.startsWith('.') ? h.endsWith(d) || h === d.slice(1) : h === d;
  });
}
