import { httpJson } from '../lib/http.js';

export interface SeedArtist {
  name: string;
  weight: number;
  mbid?: string | null;
}

export interface SeedTrack {
  title: string;
  artist: string;
  weight: number;
}

/** ListenBrainz: public stats + collaborative-filtering recommendations (no token needed). */
export class ListenBrainzClient {
  constructor(private base: string) {}

  async topArtists(user: string, count = 25): Promise<SeedArtist[]> {
    try {
      const r = await httpJson<{ payload?: { artists?: { artist_name: string; listen_count: number; artist_mbid?: string | null }[] } }>(
        `${this.base}/1/stats/user/${encodeURIComponent(user)}/artists?range=quarter&count=${count}`,
        { service: 'listenbrainz', timeoutMs: 12_000, retries: 1 },
      );
      const list = r.payload?.artists ?? [];
      const max = Math.max(1, ...list.map((a) => a.listen_count));
      return list.map((a) => ({ name: a.artist_name, weight: a.listen_count / max, mbid: a.artist_mbid ?? null }));
    } catch {
      return [];
    }
  }

  async recommendedTracks(user: string, count = 40): Promise<SeedTrack[]> {
    try {
      const recs = await httpJson<{ payload?: { mbids?: { recording_mbid: string; score: number }[] } }>(
        `${this.base}/1/cf/recommendation/user/${encodeURIComponent(user)}/recording?count=${count}`,
        { service: 'listenbrainz', timeoutMs: 12_000 },
      );
      const mbids = (recs.payload?.mbids ?? []).slice(0, count);
      if (!mbids.length) return [];
      const meta = await httpJson<Record<string, { recording?: { name?: string }; artist?: { name?: string } }>>(
        `${this.base}/1/metadata/recording/?recording_mbids=${mbids.map((m) => m.recording_mbid).join(',')}&inc=artist`,
        { service: 'listenbrainz', timeoutMs: 12_000 },
      );
      return mbids
        .map((m) => {
          const x = meta[m.recording_mbid];
          return x?.recording?.name && x.artist?.name ? { title: x.recording.name, artist: x.artist.name, weight: m.score } : null;
        })
        .filter((x): x is SeedTrack => !!x);
    } catch {
      return [];
    }
  }
}

/** Last.fm needs an API key (admin setting). */
export class LastFmClient {
  constructor(
    private base: string,
    private apiKey: () => string,
  ) {}

  get configured(): boolean {
    return !!this.apiKey();
  }

  private async call<T>(params: Record<string, string>): Promise<T | null> {
    const key = this.apiKey();
    if (!key) return null;
    const q = new URLSearchParams({ ...params, api_key: key, format: 'json' });
    try {
      return await httpJson<T>(`${this.base}/?${q.toString()}`, { service: 'lastfm', timeoutMs: 12_000, retries: 1 });
    } catch {
      return null;
    }
  }

  async topArtists(user: string, limit = 25): Promise<SeedArtist[]> {
    const r = await this.call<{ topartists?: { artist?: { name: string; playcount: string }[] } }>({
      method: 'user.gettopartists',
      user,
      period: '3month',
      limit: String(limit),
    });
    const list = r?.topartists?.artist ?? [];
    const max = Math.max(1, ...list.map((a) => Number(a.playcount) || 0));
    return list.map((a) => ({ name: a.name, weight: (Number(a.playcount) || 0) / max }));
  }

  /** Community tags for an album (or the artist when `album` is empty), most used first. */
  async topTags(artist: string, album?: string): Promise<{ name: string; count: number }[]> {
    const r = await this.call<{ toptags?: { tag?: { name: string; count: number | string }[] } }>(
      album ? { method: 'album.gettoptags', artist, album, autocorrect: '1' } : { method: 'artist.gettoptags', artist, autocorrect: '1' },
    );
    return (r?.toptags?.tag ?? []).map((t) => ({ name: t.name, count: Number(t.count) || 0 }));
  }

  async lovedTracks(user: string, limit = 40): Promise<SeedTrack[]> {
    const r = await this.call<{ lovedtracks?: { track?: { name: string; artist: { name: string } }[] } }>({
      method: 'user.getlovedtracks',
      user,
      limit: String(limit),
    });
    return (r?.lovedtracks?.track ?? []).map((t) => ({ title: t.name, artist: t.artist.name, weight: 1 }));
  }

  async similarArtists(artist: string, limit = 8): Promise<SeedArtist[]> {
    const r = await this.call<{ similarartists?: { artist?: { name: string; match: string }[] } }>({
      method: 'artist.getsimilar',
      artist,
      limit: String(limit),
      autocorrect: '1',
    });
    return (r?.similarartists?.artist ?? []).map((a) => ({ name: a.name, weight: Number(a.match) || 0.5 }));
  }
}
