import type { Album, Artist, BrowseLink, BrowsePage, BrowseSection, ImageRef, Mix, Playlist, QualityBadge, Track } from '@tidepool/shared';
import type { TidarrClient } from './tidarr.js';
import { TtlCache } from '../lib/cache.js';
import { UpstreamError } from '../lib/errors.js';

/* ---------------------------------------------------------------- raw shapes */

interface RawArtistRef {
  id: number | string;
  name: string;
  type?: string;
  picture?: string | null;
}

export interface RawTrack {
  id: number | string;
  title: string;
  version?: string | null;
  duration: number;
  explicit?: boolean;
  isrc?: string;
  trackNumber?: number;
  volumeNumber?: number;
  popularity?: number;
  url?: string;
  allowStreaming?: boolean;
  streamReady?: boolean;
  audioQuality?: string;
  audioModes?: string[];
  mediaMetadata?: { tags?: string[] };
  artist?: RawArtistRef;
  artists?: RawArtistRef[];
  album?: { id: number | string; title: string; cover?: string | null; vibrantColor?: string | null } | null;
  mixes?: Record<string, string> | null;
}

export interface RawAlbum {
  id: number | string;
  title: string;
  version?: string | null;
  cover?: string | null;
  vibrantColor?: string | null;
  url?: string;
  releaseDate?: string | null;
  type?: string;
  numberOfTracks?: number;
  duration?: number;
  explicit?: boolean;
  upc?: string | null;
  copyright?: string | null;
  audioQuality?: string;
  audioModes?: string[];
  mediaMetadata?: { tags?: string[] };
  artist?: RawArtistRef;
  artists?: RawArtistRef[];
}

export interface RawArtist {
  id: number | string;
  name: string;
  picture?: string | null;
  selectedAlbumCoverFallback?: string | null;
  popularity?: number;
  url?: string;
  mixes?: Record<string, string> | null;
}

export interface RawPlaylist {
  uuid: string;
  title: string;
  description?: string | null;
  image?: string | null;
  squareImage?: string | null;
  numberOfTracks?: number;
  duration?: number;
  url?: string;
  type?: string;
  creator?: { id?: number; name?: string } | Record<string, unknown>;
  lastUpdated?: string;
  promotedArtists?: RawArtistRef[];
}

interface RawMix {
  id: string;
  title: string;
  subTitle?: string;
  images?: Record<string, { url: string }>;
  detailImages?: Record<string, { url: string }>;
}

interface Paged<T> {
  items: T[];
  totalNumberOfItems?: number;
  limit?: number;
  offset?: number;
}

interface RawModule {
  type?: string;
  title?: string;
  pagedList?: Paged<unknown> & { dataApiPath?: string };
  showMore?: { apiPath?: string; title?: string } | null;
  mix?: RawMix;
  album?: RawAlbum;
  artist?: RawArtist;
  bio?: { text?: string };
  review?: { text?: string };
}

interface RawPage {
  title?: string;
  rows?: { modules: RawModule[] }[];
}

/* ---------------------------------------------------------------- mapping */

export function encodeUrlRef(url: string): ImageRef {
  return `u:${Buffer.from(url, 'utf8').toString('base64url')}`;
}

function quality(raw: { audioQuality?: string; mediaMetadata?: { tags?: string[] } }): QualityBadge {
  const tags = raw.mediaMetadata?.tags ?? [];
  if (tags.includes('HIRES_LOSSLESS') || raw.audioQuality === 'HI_RES_LOSSLESS' || raw.audioQuality === 'HI_RES') return 'hires';
  if (tags.includes('LOSSLESS') || raw.audioQuality === 'LOSSLESS') return 'lossless';
  if (raw.audioQuality === 'HIGH') return 'high';
  return null;
}

function atmos(raw: { audioModes?: string[]; mediaMetadata?: { tags?: string[] } }): boolean {
  return !!(raw.mediaMetadata?.tags?.includes('DOLBY_ATMOS') || raw.audioModes?.includes('DOLBY_ATMOS'));
}

function artistRefs(raw: { artist?: RawArtistRef; artists?: RawArtistRef[] }) {
  const list = raw.artists?.length ? raw.artists : raw.artist ? [raw.artist] : [];
  return list.map((a) => ({ id: String(a.id), name: a.name }));
}

export function mapTrack(raw: RawTrack): Track {
  return {
    id: String(raw.id),
    title: raw.title,
    version: raw.version || null,
    duration: raw.duration ?? 0,
    explicit: !!raw.explicit,
    isrc: raw.isrc ?? null,
    trackNumber: raw.trackNumber,
    volumeNumber: raw.volumeNumber,
    artists: artistRefs(raw),
    album: raw.album
      ? { id: String(raw.album.id), title: raw.album.title, cover: raw.album.cover ?? null, color: raw.album.vibrantColor ?? null }
      : null,
    quality: quality(raw),
    atmos: atmos(raw),
    mixId: raw.mixes?.TRACK_MIX ?? null,
    popularity: raw.popularity,
    streamable: raw.allowStreaming !== false && raw.streamReady !== false,
  };
}

export function mapAlbum(raw: RawAlbum): Album {
  return {
    id: String(raw.id),
    title: raw.title,
    version: raw.version || null,
    cover: raw.cover ?? null,
    color: raw.vibrantColor ?? null,
    artists: artistRefs(raw),
    releaseDate: raw.releaseDate ?? null,
    type: raw.type ?? 'ALBUM',
    numberOfTracks: raw.numberOfTracks ?? 0,
    duration: raw.duration,
    explicit: !!raw.explicit,
    upc: raw.upc ?? null,
    quality: quality(raw),
  };
}

export function mapArtist(raw: RawArtist): Artist {
  return {
    id: String(raw.id),
    name: raw.name,
    picture: raw.picture ?? raw.selectedAlbumCoverFallback ?? null,
    popularity: raw.popularity,
    mixId: raw.mixes?.ARTIST_MIX ?? null,
  };
}

export function mapPlaylist(raw: RawPlaylist): Playlist {
  const creator = raw.creator as { id?: number; name?: string } | undefined;
  const editorial = raw.type === 'EDITORIAL' || !creator?.id;
  return {
    id: raw.uuid,
    title: raw.title,
    description: raw.description ?? null,
    image: raw.squareImage ?? raw.image ?? null,
    numberOfTracks: raw.numberOfTracks ?? 0,
    duration: raw.duration,
    creator: creator?.name ?? (editorial ? 'TIDAL' : null),
    lastUpdated: raw.lastUpdated ?? null,
    editorial,
  };
}

export function mapMix(raw: RawMix): Mix {
  const img = raw.images?.LARGE?.url ?? raw.images?.MEDIUM?.url ?? raw.detailImages?.LARGE?.url ?? raw.images?.SMALL?.url;
  return {
    id: raw.id,
    title: raw.title,
    subtitle: raw.subTitle ?? null,
    image: img ? encodeUrlRef(img) : null,
  };
}

/** The URL tidarr hands to tiddl; tiddl finds "<type>/<id>" anywhere in it. */
export function tidalUrl(kind: 'track' | 'album' | 'playlist' | 'artist' | 'mix', id: string): string {
  return `https://tidal.com/browse/${kind}/${id}`;
}

function unwrapItems<T>(items: unknown[]): T[] {
  return items
    .map((x) => {
      const o = x as { item?: T; type?: string };
      if (o && typeof o === 'object' && 'item' in o && o.item) {
        if (o.type && o.type !== 'track') return null;
        return o.item;
      }
      return x as T;
    })
    .filter((x): x is T => !!x);
}

/* ---------------------------------------------------------------- catalog */

export interface SearchRaw {
  tracks: Track[];
  albums: Album[];
  artists: Artist[];
  playlists: Playlist[];
  top: ({ kind: 'track'; item: Track } | { kind: 'album'; item: Album } | { kind: 'artist'; item: Artist } | { kind: 'playlist'; item: Playlist })[];
}

/**
 * Read-only Tidal catalog access through tidarr's proxy. Responses are cached in memory;
 * the catalog changes slowly and the wife's phone shouldn't wait twice for the same page.
 */
export class TidalCatalog {
  private cache = new TtlCache<unknown>(1500, 10 * 60_000);

  constructor(private tidarr: TidarrClient) {}

  private get<T>(path: string, params: Record<string, string | number | undefined> = {}, ttlMs = 10 * 60_000): Promise<T> {
    const key = `${path}?${JSON.stringify(params)}`;
    return this.cache.wrap(key, ttlMs, () => this.tidarr.tidal<T>(path, params)) as Promise<T>;
  }

  private async pages<T>(path: string, pageSize: number, max: number, params: Record<string, string | number> = {}, fresh = false): Promise<T[]> {
    const out: T[] = [];
    let offset = 0;
    let total = Infinity;
    while (offset < total && out.length < max) {
      const q = { ...params, limit: pageSize, offset };
      const page = fresh ? await this.tidarr.tidal<Paged<unknown>>(path, q) : await this.get<Paged<unknown>>(path, q);
      const items = unwrapItems<T>(page.items ?? []);
      out.push(...items);
      total = page.totalNumberOfItems ?? items.length;
      if ((page.items ?? []).length === 0) break;
      offset += pageSize;
    }
    return out.slice(0, max);
  }

  async search(query: string, limit = 20): Promise<SearchRaw> {
    const r = await this.get<{
      tracks?: Paged<RawTrack>;
      albums?: Paged<RawAlbum>;
      artists?: Paged<RawArtist>;
      playlists?: Paged<RawPlaylist>;
      topHit?: { type: string; value: unknown } | null;
      topHits?: { type: string; value: unknown }[];
    }>('/v2/search', { query, limit, offset: 0 }, 2 * 60_000);
    const top: SearchRaw['top'] = [];
    const hits = r.topHits ?? (r.topHit ? [r.topHit] : []);
    for (const h of hits.slice(0, 4)) {
      const t = h.type?.toUpperCase();
      if (t === 'ARTISTS') top.push({ kind: 'artist', item: mapArtist(h.value as RawArtist) });
      else if (t === 'ALBUMS') top.push({ kind: 'album', item: mapAlbum(h.value as RawAlbum) });
      else if (t === 'TRACKS') top.push({ kind: 'track', item: mapTrack(h.value as RawTrack) });
      else if (t === 'PLAYLISTS') top.push({ kind: 'playlist', item: mapPlaylist(h.value as RawPlaylist) });
    }
    return {
      top,
      tracks: (r.tracks?.items ?? []).map(mapTrack),
      albums: (r.albums?.items ?? []).map(mapAlbum),
      artists: (r.artists?.items ?? []).map(mapArtist),
      playlists: (r.playlists?.items ?? []).map(mapPlaylist),
    };
  }

  async track(id: string): Promise<Track> {
    return mapTrack(await this.get<RawTrack>(`/v1/tracks/${encodeURIComponent(id)}`, {}, 60 * 60_000));
  }

  async rawTrack(id: string): Promise<RawTrack> {
    return this.get<RawTrack>(`/v1/tracks/${encodeURIComponent(id)}`, {}, 60 * 60_000);
  }

  async album(id: string): Promise<{ album: Album; copyright: string | null; artistId: string | null }> {
    const raw = await this.get<RawAlbum>(`/v1/albums/${encodeURIComponent(id)}`, {}, 60 * 60_000);
    const album = mapAlbum(raw);
    return { album, copyright: raw.copyright ?? null, artistId: album.artists[0]?.id ?? null };
  }

  async albumTracks(id: string): Promise<Track[]> {
    const raw = await this.pages<RawTrack>(`/v1/albums/${encodeURIComponent(id)}/items`, 100, 500);
    return raw.map(mapTrack);
  }

  async albumReview(id: string): Promise<string | null> {
    try {
      const r = await this.get<{ text?: string }>(`/v1/albums/${encodeURIComponent(id)}/review`, {}, 24 * 3600_000);
      return cleanTidalText(r.text);
    } catch (err) {
      if (err instanceof UpstreamError && err.upstreamStatus === 404) return null;
      return null;
    }
  }

  async artist(id: string): Promise<Artist> {
    return mapArtist(await this.get<RawArtist>(`/v1/artists/${encodeURIComponent(id)}`, {}, 60 * 60_000));
  }

  /** Artists whose name matches a search, with their own photo only (no album-cover stand-in). */
  async artistPhotos(query: string, limit = 10): Promise<{ id: string; name: string; picture: string | null }[]> {
    const r = await this.get<{ artists?: Paged<RawArtist> }>('/v2/search', { query, limit, offset: 0 }, 2 * 60_000);
    return unwrapItems<RawArtist>(r.artists?.items ?? []).map((a) => ({ id: String(a.id), name: a.name, picture: a.picture ?? null }));
  }

  /** One artist's own photo, or null when Tidal has none. */
  async artistPhoto(id: string): Promise<string | null> {
    const raw = await this.get<RawArtist>(`/v1/artists/${encodeURIComponent(id)}`, {}, 60 * 60_000);
    return raw.picture ?? null;
  }

  async artistBio(id: string): Promise<string | null> {
    try {
      const r = await this.get<{ text?: string }>(`/v1/artists/${encodeURIComponent(id)}/bio`, {}, 24 * 3600_000);
      return cleanTidalText(r.text);
    } catch {
      return null;
    }
  }

  async artistTopTracks(id: string, limit = 10): Promise<Track[]> {
    const r = await this.get<Paged<RawTrack>>(`/v1/artists/${encodeURIComponent(id)}/toptracks`, { limit, offset: 0 }, 60 * 60_000);
    return (r.items ?? []).map(mapTrack);
  }

  async artistAlbums(id: string, filter: 'ALBUMS' | 'EPSANDSINGLES' | 'COMPILATIONS' = 'ALBUMS', max = 100): Promise<Album[]> {
    const params: Record<string, string | number> = filter === 'ALBUMS' ? {} : { filter };
    const raw = await this.pages<RawAlbum>(`/v1/artists/${encodeURIComponent(id)}/albums`, 50, max, params);
    return raw.map(mapAlbum);
  }

  /** Fresh (short-TTL) artist releases for release radar / follow checks. */
  async artistReleasesFresh(id: string): Promise<Album[]> {
    const [albums, singles] = await Promise.all([
      this.tidarr.tidal<Paged<RawAlbum>>(`/v1/artists/${encodeURIComponent(id)}/albums`, { limit: 20, offset: 0 }),
      this.tidarr.tidal<Paged<RawAlbum>>(`/v1/artists/${encodeURIComponent(id)}/albums`, { limit: 20, offset: 0, filter: 'EPSANDSINGLES' }),
    ]);
    return [...(albums.items ?? []), ...(singles.items ?? [])].map(mapAlbum);
  }

  async similarArtists(id: string, limit = 12): Promise<Artist[]> {
    try {
      const r = await this.get<Paged<RawArtist>>(`/v1/artists/${encodeURIComponent(id)}/similar`, { limit, offset: 0 }, 24 * 3600_000);
      return (r.items ?? []).map(mapArtist);
    } catch {
      return [];
    }
  }

  async playlist(uuid: string): Promise<Playlist> {
    return mapPlaylist(await this.get<RawPlaylist>(`/v1/playlists/${encodeURIComponent(uuid)}`, {}, 10 * 60_000));
  }

  async playlistTracks(uuid: string, max = 1000, fresh = false): Promise<Track[]> {
    const raw = await this.pages<RawTrack>(`/v1/playlists/${encodeURIComponent(uuid)}/items`, 100, max, {}, fresh);
    return raw.map(mapTrack);
  }

  async mix(id: string): Promise<{ mix: Mix; tracks: Track[] }> {
    let mix: Mix = { id, title: 'Mix', subtitle: null, image: null };
    let tracks: Track[] = [];
    try {
      const page = await this.get<RawPage>('/v1/pages/mix', { mixId: id }, 30 * 60_000);
      for (const row of page.rows ?? []) {
        for (const m of row.modules ?? []) {
          if (m.mix) mix = mapMix(m.mix);
          if (m.type === 'TRACK_LIST' && m.pagedList) tracks = unwrapItems<RawTrack>(m.pagedList.items).map(mapTrack);
        }
      }
    } catch {
      /* fall through to the items endpoint */
    }
    if (tracks.length === 0) {
      const raw = await this.pages<RawTrack>(`/v1/mixes/${encodeURIComponent(id)}/items`, 100, 100);
      tracks = raw.map(mapTrack);
    }
    return { mix, tracks };
  }

  /** Endless "radio" from a track: its TRACK_MIX, else the legacy radio endpoint. */
  async trackRadio(trackId: string, mixId?: string | null): Promise<Track[]> {
    let id = mixId;
    if (!id) {
      try {
        id = (await this.rawTrack(trackId)).mixes?.TRACK_MIX ?? null;
      } catch {
        id = null;
      }
    }
    if (id) {
      try {
        const { tracks } = await this.mix(id);
        if (tracks.length) return tracks;
      } catch {
        /* legacy fallback */
      }
    }
    try {
      const r = await this.get<Paged<RawTrack>>(`/v1/tracks/${encodeURIComponent(trackId)}/radio`, { limit: 50, offset: 0 }, 30 * 60_000);
      return (r.items ?? []).map(mapTrack);
    } catch {
      return [];
    }
  }

  async artistRadio(artistId: string): Promise<Track[]> {
    try {
      const a = await this.get<RawArtist>(`/v1/artists/${encodeURIComponent(artistId)}`, {}, 60 * 60_000);
      const mixId = a.mixes?.ARTIST_MIX;
      if (mixId) {
        const { tracks } = await this.mix(mixId);
        if (tracks.length) return tracks;
      }
    } catch {
      /* fallback */
    }
    try {
      const r = await this.get<Paged<RawTrack>>(`/v1/artists/${encodeURIComponent(artistId)}/radio`, { limit: 50, offset: 0 }, 30 * 60_000);
      return (r.items ?? []).map(mapTrack);
    } catch {
      return [];
    }
  }

  /** Best-effort ISRC lookup: dedicated filter first, then a search for the code itself. */
  async tracksByIsrc(isrc: string): Promise<Track[]> {
    try {
      const r = await this.get<Paged<RawTrack>>('/v1/tracks', { isrc }, 24 * 3600_000);
      if (r.items?.length) return r.items.map(mapTrack);
    } catch {
      /* not supported on this API version */
    }
    try {
      const s = await this.search(isrc, 5);
      return s.tracks.filter((t) => (t.isrc ?? '').toUpperCase() === isrc.toUpperCase());
    } catch {
      return [];
    }
  }

  async albumsByUpc(upc: string): Promise<Album[]> {
    try {
      const r = await this.get<Paged<RawAlbum>>('/v1/albums', { upc }, 24 * 3600_000);
      if (r.items?.length) return r.items.map(mapAlbum);
    } catch {
      /* not supported */
    }
    try {
      const s = await this.search(upc, 5);
      const digits = upc.replace(/^0+/, '');
      return s.albums.filter((a) => (a.upc ?? '').replace(/^0+/, '') === digits);
    } catch {
      return [];
    }
  }

  /** Generic Tidal page (explore, genre_*, moods_*, home…) mapped to Tidepool sections. */
  async page(path: string): Promise<BrowsePage> {
    const clean = path.replace(/^\/+/, '').replace(/^pages\//, '');
    const raw = await this.get<RawPage>(`/v1/pages/${clean}`, {}, 30 * 60_000);
    const sections: BrowseSection[] = [];
    let i = 0;
    for (const row of raw.rows ?? []) {
      for (const m of row.modules ?? []) {
        const s = mapModule(m, `${clean}-${i++}`);
        if (s && s.items.length) sections.push(s);
      }
    }
    return { path: clean, title: raw.title ?? 'Browse', sections };
  }

  /** "Show more" for a page module (dataApiPath / showMore.apiPath). */
  async pagedList(apiPath: string, limit = 50): Promise<BrowseSection | null> {
    const clean = apiPath.replace(/^\/+/, '');
    const path = clean.startsWith('pages/') ? `/v1/${clean}` : `/v1/${clean}`;
    const r = await this.get<RawPage & Paged<unknown>>(path, { limit, offset: 0 }, 30 * 60_000);
    if (r.rows) {
      for (const row of r.rows) for (const m of row.modules ?? []) {
        const s = mapModule(m, clean);
        if (s) return s;
      }
      return null;
    }
    return guessSection(clean, 'More', r.items ?? []);
  }

  clear(): void {
    this.cache.clear();
  }
}

function cleanTidalText(text: string | undefined | null): string | null {
  if (!text) return null;
  // Tidal embeds [wimpLink artistId="…"]Name[/wimpLink] markup
  return text
    .replace(/\[wimpLink[^\]]*\]([^[]*)\[\/wimpLink\]/g, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .trim();
}

function guessSection(id: string, title: string, items: unknown[]): BrowseSection | null {
  const first = items[0] as Record<string, unknown> | undefined;
  if (!first) return null;
  const inner = (first.item ?? first) as Record<string, unknown>;
  if ('uuid' in inner) return { id, title, kind: 'playlists', items: (items.map((x) => ((x as { item?: unknown }).item ?? x)) as RawPlaylist[]).map(mapPlaylist) };
  if ('numberOfTracks' in inner && 'cover' in inner) return { id, title, kind: 'albums', items: (items.map((x) => ((x as { item?: unknown }).item ?? x)) as RawAlbum[]).map(mapAlbum) };
  if ('duration' in inner && 'album' in inner) return { id, title, kind: 'tracks', items: unwrapItems<RawTrack>(items).map(mapTrack) };
  if ('mixType' in inner) return { id, title, kind: 'mixes', items: (items as RawMix[]).map(mapMix) };
  if ('name' in inner && 'picture' in inner) return { id, title, kind: 'artists', items: (items as RawArtist[]).map(mapArtist) };
  return null;
}

function mapModule(m: RawModule, id: string): BrowseSection | null {
  const title = m.title || '';
  const items = m.pagedList?.items ?? [];
  const more = m.pagedList?.dataApiPath ?? m.showMore?.apiPath ?? null;
  switch (m.type) {
    case 'ALBUM_LIST':
    case 'USER_ALBUM_LIST':
      return { id, title, kind: 'albums', items: (items as RawAlbum[]).map(mapAlbum), more };
    case 'TRACK_LIST':
    case 'USER_TRACK_LIST':
      return { id, title, kind: 'tracks', items: unwrapItems<RawTrack>(items).map(mapTrack), more };
    case 'PLAYLIST_LIST':
    case 'USER_PLAYLIST_LIST':
      return { id, title, kind: 'playlists', items: (items as RawPlaylist[]).map(mapPlaylist), more };
    case 'ARTIST_LIST':
    case 'USER_ARTIST_LIST':
      return { id, title, kind: 'artists', items: (items as RawArtist[]).map(mapArtist), more };
    case 'MIX_LIST':
      return { id, title, kind: 'mixes', items: (items as RawMix[]).map(mapMix), more };
    case 'PAGE_LINKS':
    case 'PAGE_LINKS_CLOUD':
    case 'PAGE_LINKS_IMAGE': {
      const links: BrowseLink[] = (items as { title?: string; apiPath?: string; imageId?: string; icon?: string }[])
        .filter((l) => l.title && l.apiPath)
        .map((l) => ({ title: l.title!, path: l.apiPath!.replace(/^pages\//, ''), image: l.imageId ?? null }));
      return { id, title: title || 'Genres & moods', kind: 'links', items: links, more: null };
    }
    case 'MIXED_TYPES_LIST':
      return guessSection(id, title, items.map((x) => (x as { item?: unknown }).item ?? x));
    default:
      return null;
  }
}
