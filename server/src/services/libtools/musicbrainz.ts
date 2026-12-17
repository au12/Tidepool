import { httpJson } from '../../lib/http.js';
import { normText, similarity } from '../../lib/normalize.js';

/**
 * MusicBrainz, the open music encyclopedia: release details (dates, release ids, labels) and
 * community-voted genres. Read-only, no account. MusicBrainz asks for at most one request a second
 * and a descriptive User-Agent; both are handled here.
 */

const BASE = 'https://musicbrainz.org/ws/2';

import type { MbGenre, MbRelease, MbReleaseHit, MbTrack } from '@tidepool/shared';

interface RawCredit {
  name?: string;
  joinphrase?: string;
  artist?: { id?: string; name?: string };
}
interface RawRelease {
  id: string;
  title: string;
  date?: string;
  country?: string;
  status?: string;
  disambiguation?: string;
  score?: number;
  'artist-credit'?: RawCredit[];
  'release-group'?: { id?: string; 'primary-type'?: string; 'secondary-types'?: string[]; 'first-release-date'?: string; genres?: MbGenre[] };
  'label-info'?: { 'catalog-number'?: string; label?: { name?: string } }[];
  media?: { format?: string; position?: number; 'track-count'?: number; tracks?: { position?: number; number?: string; title?: string; length?: number; id?: string; recording?: { id?: string; title?: string; length?: number }; 'artist-credit'?: RawCredit[] }[] }[];
  genres?: MbGenre[];
}

const credit = (c?: RawCredit[]) => (c ?? []).map((x) => `${x.name ?? x.artist?.name ?? ''}${x.joinphrase ?? ''}`).join('').trim();

export class MusicBrainzClient {
  private chain: Promise<unknown> = Promise.resolve();
  private last = 0;

  constructor(private base = BASE) {}

  /** One request at a time, at least 1.1 s apart. */
  private get<T>(path: string, params: Record<string, string>): Promise<T> {
    const run = async () => {
      const wait = this.last + 1100 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.last = Date.now();
      const q = new URLSearchParams({ ...params, fmt: 'json' });
      return httpJson<T>(`${this.base}${path}?${q}`, { service: 'MusicBrainz', timeoutMs: 15_000, retries: 1 });
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p as Promise<T>;
  }

  private hit(r: RawRelease): MbReleaseHit {
    const li = r['label-info']?.[0];
    return {
      id: r.id,
      title: r.title,
      artist: credit(r['artist-credit']),
      date: r.date ?? '',
      country: r.country ?? '',
      format: [...new Set((r.media ?? []).map((m) => m.format).filter(Boolean))].join(' + '),
      trackCount: (r.media ?? []).reduce((n, m) => n + (m['track-count'] ?? m.tracks?.length ?? 0), 0),
      label: li?.label?.name ?? '',
      catalogNumber: li?.['catalog-number'] ?? '',
      status: r.status ?? '',
      disambiguation: r.disambiguation ?? '',
      releaseGroupId: r['release-group']?.id ?? '',
      primaryType: r['release-group']?.['primary-type'] ?? '',
      score: r.score ?? 0,
    };
  }

  /** Releases that could be this album, best first (MusicBrainz's score, then a matching song count). */
  async searchReleases(artist: string, album: string, trackCount = 0): Promise<MbReleaseHit[]> {
    const esc = (s: string) => s.replace(/(["\\])/g, '\\$1');
    const q = `release:"${esc(album)}" AND artist:"${esc(artist)}"`;
    const r = await this.get<{ releases?: RawRelease[] }>('/release', { query: q, limit: '25' });
    const hits = (r.releases ?? []).map((x) => this.hit(x));
    const want = normText(album);
    return hits
      .map((h) => ({ h, rank: h.score + (trackCount && h.trackCount === trackCount ? 15 : 0) + (normText(h.title) === want ? 10 : similarity(normText(h.title), want) * 5) + (h.status === 'Official' ? 3 : 0) }))
      .sort((a, b) => b.rank - a.rank)
      .map((x) => x.h);
  }

  async release(id: string): Promise<MbRelease> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('That isn’t a MusicBrainz release id.');
    const r = await this.get<RawRelease>(`/release/${id}`, { inc: 'artist-credits+recordings+release-groups+labels+genres+media' });
    const ac = r['artist-credit'] ?? [];
    const rg = r['release-group'];
    const tracks: MbTrack[] = [];
    for (const m of r.media ?? []) {
      for (const t of m.tracks ?? []) {
        tracks.push({
          disc: m.position ?? 1,
          position: t.position ?? Number(t.number) ?? 0,
          title: t.title ?? t.recording?.title ?? '',
          length: Math.round((t.length ?? t.recording?.length ?? 0) / 1000),
          recordingId: t.recording?.id ?? '',
          trackId: t.id ?? '',
          artist: credit(t['artist-credit']) || credit(ac),
          artistId: t['artist-credit']?.[0]?.artist?.id ?? ac[0]?.artist?.id ?? '',
        });
      }
    }
    const types = [rg?.['primary-type'], ...(rg?.['secondary-types'] ?? [])].filter(Boolean).map((t) => t!.toLowerCase());
    return {
      ...this.hit(r),
      artistId: ac[0]?.artist?.id ?? '',
      originalDate: rg?.['first-release-date'] ?? '',
      releaseType: types.join(';'),
      discCount: r.media?.length ?? 1,
      tracks,
      genres: [...(r.genres ?? []), ...(rg?.genres ?? [])],
    };
  }

  /** Genres voted on for an artist (by MusicBrainz id, or the best name match). */
  async artistGenres(name: string, mbid = ''): Promise<{ id: string; name: string; genres: MbGenre[] } | null> {
    let id = mbid;
    let found = name;
    if (!id) {
      const r = await this.get<{ artists?: { id: string; name: string; score?: number }[] }>('/artist', { query: `artist:"${name.replace(/"/g, '')}"`, limit: '5' });
      const want = normText(name);
      const best = (r.artists ?? []).find((a) => normText(a.name) === want && (a.score ?? 0) >= 90) ?? (r.artists ?? []).find((a) => (a.score ?? 0) >= 98);
      if (!best) return null;
      id = best.id;
      found = best.name;
    }
    const a = await this.get<{ id: string; name: string; genres?: MbGenre[] }>(`/artist/${id}`, { inc: 'genres' });
    return { id: a.id, name: a.name ?? found, genres: a.genres ?? [] };
  }

  /** Genres voted on for a release group (an album across all its editions). */
  async releaseGroupGenres(id: string): Promise<MbGenre[]> {
    if (!id) return [];
    const r = await this.get<{ genres?: MbGenre[] }>(`/release-group/${id}`, { inc: 'genres' });
    return r.genres ?? [];
  }

  /** Find the release group for an album by name when the files carry no MusicBrainz ids. */
  async findReleaseGroup(artist: string, album: string): Promise<{ id: string; title: string } | null> {
    const q = `releasegroup:"${album.replace(/"/g, '')}" AND artist:"${artist.replace(/"/g, '')}"`;
    const r = await this.get<{ 'release-groups'?: { id: string; title: string; score?: number }[] }>('/release-group', { query: q, limit: '5' });
    const want = normText(album);
    const best = (r['release-groups'] ?? []).find((g) => (g.score ?? 0) >= 90 && (normText(g.title) === want || similarity(normText(g.title), want) >= 0.8));
    return best ? { id: best.id, title: best.title } : null;
  }
}
