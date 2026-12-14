import { AppError, UpstreamError, unavailable } from '../lib/errors.js';
import { http } from '../lib/http.js';

/**
 * Navidrome's own REST API (the one its web UI uses), for what Subsonic can't do: smart
 * playlists. It needs a Navidrome admin, so it signs in as the service account from Admin →
 * Settings and keeps the session token fresh (Navidrome sends a renewed one on every reply).
 */
export interface NdNativePlaylist {
  id: string;
  name: string;
  comment?: string;
  public?: boolean;
  ownerId?: string;
  ownerName?: string;
  songCount?: number;
  duration?: number;
  rules?: Record<string, unknown> | null;
  evaluatedAt?: string | null;
  updatedAt?: string;
}

export interface NdNativeUser {
  id: string;
  userName: string;
  name?: string;
  isAdmin?: boolean;
}

export class NavidromeNative {
  private token: string | null = null;
  private tokenFor = '';
  private users: { at: number; list: NdNativeUser[] } | null = null;

  constructor(
    private baseUrl: () => string,
    private creds: () => { username: string; password: string } | null,
  ) {}

  private url(): string {
    const u = this.baseUrl();
    if (!u) throw unavailable('Navidrome is not configured yet. An admin can set it up in Settings.');
    return u;
  }

  private account(): { username: string; password: string } {
    const c = this.creds();
    if (!c) throw new AppError(503, 'service_account', 'Smart playlists need the Navidrome service account (a Navidrome admin) in Admin → Settings.');
    return c;
  }

  private async login(): Promise<string> {
    const c = this.account();
    const res = await http(`${this.url()}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ username: c.username, password: c.password }),
      service: 'navidrome',
      timeoutMs: 10_000,
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      if (res.status === 401 || res.status === 403) throw new AppError(503, 'service_account', 'Navidrome rejected the service account in Admin → Settings.');
      throw new UpstreamError('navidrome', res.status, `Navidrome sign-in failed (${res.status}).`);
    }
    const body = (await res.json()) as { token?: string; isAdmin?: boolean };
    if (!body.token) throw new UpstreamError('navidrome', 502, 'Navidrome returned no session token.');
    if (!body.isAdmin) throw new AppError(503, 'service_account', 'The Navidrome service account must be a Navidrome admin for smart playlists.');
    this.token = body.token;
    this.tokenFor = c.username;
    return body.token;
  }

  async req<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const c = this.account();
    if (!this.token || this.tokenFor !== c.username) await this.login();
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await http(`${this.url()}/api${path}`, {
        method,
        headers: {
          accept: 'application/json',
          'x-nd-authorization': `Bearer ${this.token}`,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        service: 'navidrome',
        timeoutMs: 30_000,
      });
      const renewed = res.headers.get('x-nd-authorization');
      if (renewed?.startsWith('Bearer ')) this.token = renewed.slice(7);
      if (res.status === 401 && attempt === 0) {
        await res.body?.cancel().catch(() => {});
        await this.login();
        continue;
      }
      const text = await res.text();
      if (!res.ok) {
        let msg = text.slice(0, 200);
        try {
          msg = (JSON.parse(text) as { error?: string }).error ?? msg;
        } catch {
          /* plain text */
        }
        if (res.status === 404) throw new AppError(404, 'not_found', 'That playlist is gone.');
        throw new UpstreamError('navidrome', res.status, `Navidrome said: ${msg || res.status}`);
      }
      return (text ? JSON.parse(text) : {}) as T;
    }
    throw new UpstreamError('navidrome', 401, 'Navidrome sign-in failed.');
  }

  async userId(username: string): Promise<string> {
    if (!this.users || Date.now() - this.users.at > 10 * 60_000) {
      this.users = { at: Date.now(), list: await this.req<NdNativeUser[]>('GET', '/user?_start=0&_end=500') };
    }
    let u = this.users.list.find((x) => x.userName.toLowerCase() === username.toLowerCase());
    if (!u) {
      this.users = { at: Date.now(), list: await this.req<NdNativeUser[]>('GET', '/user?_start=0&_end=500') };
      u = this.users.list.find((x) => x.userName.toLowerCase() === username.toLowerCase());
    }
    if (!u) throw new AppError(404, 'not_found', `Navidrome has no user ${username}.`);
    return u.id;
  }

  playlists(): Promise<NdNativePlaylist[]> {
    return this.req<NdNativePlaylist[]>('GET', '/playlist?_start=0&_end=5000&_sort=name&_order=ASC');
  }

  playlist(id: string): Promise<NdNativePlaylist> {
    return this.req<NdNativePlaylist>('GET', `/playlist/${encodeURIComponent(id)}`);
  }

  async create(p: { name: string; comment?: string; public?: boolean; rules: object }): Promise<string> {
    const r = await this.req<{ id?: string }>('POST', '/playlist', p);
    if (!r.id) throw new UpstreamError('navidrome', 502, 'Navidrome did not return a playlist id.');
    return r.id;
  }

  async update(id: string, p: Partial<{ name: string; comment: string; public: boolean; rules: object; ownerId: string }>): Promise<void> {
    await this.req('PUT', `/playlist/${encodeURIComponent(id)}`, p);
  }

  async remove(id: string): Promise<void> {
    await this.req('DELETE', `/playlist/${encodeURIComponent(id)}`);
  }
}
