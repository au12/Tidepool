import { http, httpJson } from '../lib/http.js';

/**
 * Optional: the official TIDAL developer API (client credentials) for exact ISRC and barcode
 * lookups. Results are just ids; full objects still come through tidarr.
 */
export class TidalOfficialClient {
  private token: { value: string; exp: number } | null = null;

  constructor(
    private openApi: string,
    private authUrl: string,
    private creds: () => { id: string; secret: string },
  ) {}

  get configured(): boolean {
    const c = this.creds();
    return !!(c.id && c.secret);
  }

  private async accessToken(): Promise<string | null> {
    if (!this.configured) return null;
    if (this.token && this.token.exp > Date.now() + 60_000) return this.token.value;
    const { id, secret } = this.creds();
    const res = await http(`${this.authUrl}/token`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
      service: 'tidal-auth',
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const j = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: j.access_token, exp: Date.now() + j.expires_in * 1000 };
    return j.access_token;
  }

  private async ids(path: string, params: Record<string, string>): Promise<string[]> {
    const token = await this.accessToken();
    if (!token) return [];
    const q = new URLSearchParams(params);
    try {
      const r = await httpJson<{ data?: { id: string }[] }>(`${this.openApi}${path}?${q.toString()}`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.api+json' },
        service: 'tidal-openapi',
        timeoutMs: 10_000,
      });
      return (r.data ?? []).map((d) => String(d.id));
    } catch {
      return [];
    }
  }

  trackIdsByIsrc(isrc: string, country: string): Promise<string[]> {
    return this.ids('/tracks', { countryCode: country, 'filter[isrc]': isrc });
  }

  albumIdsByBarcode(barcode: string, country: string): Promise<string[]> {
    return this.ids('/albums', { countryCode: country, 'filter[barcodeId]': barcode });
  }
}
