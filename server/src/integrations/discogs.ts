import { badRequest, UpstreamError } from '../lib/errors.js';
import { http } from '../lib/http.js';
import { sleep } from '../lib/async.js';

export interface DiscogsRelease {
  id: number;
  title: string;
  artist: string;
  year: number | null;
  format: string | null;
  cover: string | null;
  addedAt: string | null;
}

export interface DiscogsDetails {
  barcode: string | null;
  trackCount: number | null;
}

interface CollectionPage {
  pagination: { page: number; pages: number; items: number };
  releases: {
    id: number;
    date_added?: string;
    basic_information: {
      id: number;
      title: string;
      year?: number;
      cover_image?: string;
      thumb?: string;
      artists?: { name: string; anv?: string }[];
      formats?: { name: string; descriptions?: string[] }[];
    };
  }[];
}

/** Discogs appends " (2)" etc. to disambiguate same-named artists. */
export function cleanDiscogsArtist(name: string): string {
  return name.replace(/\s+\(\d+\)$/, '').replace(/\*$/, '').trim();
}

/** Discogs API with a personal access token, paced to its 60 requests/minute limit. */
export class DiscogsClient {
  private nextAt = 0;

  constructor(
    private base: string,
    private userAgent: () => string,
  ) {}

  private async get<T>(path: string, token: string): Promise<T> {
    const wait = this.nextAt - Date.now();
    if (wait > 0) await sleep(wait);
    this.nextAt = Date.now() + 1100;
    const res = await http(`${this.base}${path}`, {
      headers: {
        authorization: `Discogs token=${token}`,
        'user-agent': this.userAgent() || 'TidepoolSelfHosted/1.0 +https://github.com/au12/Tidepool',
        accept: 'application/vnd.discogs.v2.discogs+json',
      },
      service: 'discogs',
      timeoutMs: 20_000,
      retries: 2,
    });
    const remaining = Number(res.headers.get('x-discogs-ratelimit-remaining'));
    if (Number.isFinite(remaining) && remaining < 5) this.nextAt = Date.now() + 5000;
    if (res.status === 401) throw badRequest('Discogs rejected that token.');
    if (res.status === 404) throw badRequest('Discogs couldn’t find that user or release.');
    if (!res.ok) throw new UpstreamError('discogs', res.status, `Discogs returned ${res.status}.`);
    return (await res.json()) as T;
  }

  async identity(token: string): Promise<{ username: string }> {
    return this.get<{ username: string }>('/oauth/identity', token);
  }

  async *collection(username: string, token: string): AsyncGenerator<{ releases: DiscogsRelease[]; page: number; pages: number; total: number }> {
    for (let page = 1; ; page++) {
      const r = await this.get<CollectionPage>(
        `/users/${encodeURIComponent(username)}/collection/folders/0/releases?per_page=100&page=${page}&sort=added&sort_order=desc`,
        token,
      );
      const releases: DiscogsRelease[] = r.releases.map((x) => {
        const b = x.basic_information;
        const fmt = b.formats?.[0];
        return {
          id: b.id,
          title: b.title,
          artist: cleanDiscogsArtist(b.artists?.map((a) => a.anv || a.name).join(', ') || 'Unknown artist'),
          year: b.year || null,
          format: fmt ? [fmt.name, ...(fmt.descriptions ?? []).slice(0, 2)].join(' · ') : null,
          cover: b.cover_image && !b.cover_image.includes('spacer.gif') ? b.cover_image : null,
          addedAt: x.date_added ?? null,
        };
      });
      yield { releases, page, pages: r.pagination.pages, total: r.pagination.items };
      if (page >= r.pagination.pages) break;
    }
  }

  async details(releaseId: number, token: string): Promise<DiscogsDetails> {
    const r = await this.get<{ identifiers?: { type: string; value: string }[]; tracklist?: { type_?: string }[] }>(`/releases/${releaseId}`, token);
    const barcode = r.identifiers?.find((i) => i.type === 'Barcode' && i.value.replace(/\D/g, '').length >= 8)?.value.replace(/\D/g, '') ?? null;
    const trackCount = r.tracklist?.filter((t) => !t.type_ || t.type_ === 'track').length ?? null;
    return { barcode, trackCount };
  }
}
