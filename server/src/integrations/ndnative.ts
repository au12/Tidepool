import { UpstreamError, unavailable } from '../lib/errors.js';
import { http } from '../lib/http.js';

/** A song as Navidrome's own (non-Subsonic) API returns it. Only the fields Tidepool uses. */
export interface NnSong {
  id: string;
  libraryId: number;
  libraryPath?: string;
  libraryName?: string;
  folderId?: string;
  path: string;
  title: string;
  album: string;
  albumId: string;
  artist: string;
  albumArtist: string;
  albumArtistId?: string;
  trackNumber: number;
  discNumber: number;
  year: number;
  date?: string;
  releaseDate?: string;
  size: number;
  suffix: string;
  duration: number;
  bitRate: number;
  sampleRate: number;
  bitDepth?: number;
  genre: string;
  genres?: { id: string; name: string }[];
  mbzRecordingID?: string;
  mbzAlbumId?: string;
  missing?: boolean;
}

export interface NnAlbum {
  id: string;
  libraryId: number;
  libraryName?: string;
  name: string;
  albumArtist: string;
  albumArtistId?: string;
  songCount: number;
  duration?: number;
  maxYear?: number;
  minYear?: number;
  date?: string;
  genre?: string;
  genres?: { id: string; name: string }[];
  mbzAlbumId?: string;
  mbzAlbumType?: string;
  compilation?: boolean;
  folderIds?: string[];
  missing?: boolean;
  createdAt?: string;
}

export interface NnGenre {
  id: string;
  name: string;
  albumCount?: number;
  songCount?: number;
}

/** An artist row from Navidrome's own API. The image fields only exist on newer Navidrome. */
export interface NnArtist {
  id: string;
  name: string;
  albumCount?: number;
  songCount?: number;
  missing?: boolean;
  /** File name of a picture someone uploaded (Navidrome 0.61+). */
  uploadedImage?: string;
  /** Set once Navidrome has found a picture (artwork pipeline, late 2026). */
  imageHash?: string;
  /** Navidrome looked everywhere and found no picture. */
  imageAbsent?: boolean;
  smallImageUrl?: string;
  mediumImageUrl?: string;
  largeImageUrl?: string;
}

export interface NnLibrary {
  id: number;
  name: string;
  path: string;
  totalSongs?: number;
  lastScanAt?: string;
}

const PAGE = 500;

/**
 * Navidrome's native REST API (the one its own web UI uses), signed in as the service account.
 * Tidepool uses it only for library maintenance, because it exposes real file paths and
 * library roots that the Subsonic API hides.
 */
export class NavidromeNative {
  private token: string | null = null;

  constructor(
    private baseUrl: () => string,
    private creds: () => { username: string; password: string } | null,
  ) {}

  reset(): void {
    this.token = null;
  }

  get configured(): boolean {
    return !!this.baseUrl() && !!this.creds();
  }

  private url(): string {
    const u = this.baseUrl();
    if (!u) throw unavailable('Navidrome is not configured yet.');
    return u;
  }

  private async login(): Promise<string> {
    const c = this.creds();
    if (!c) throw unavailable('Library tools need the Navidrome service account (an admin) in Admin, Settings.');
    const res = await http(`${this.url()}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ username: c.username, password: c.password }),
      service: 'navidrome',
      timeoutMs: 10_000,
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new UpstreamError('navidrome', res.status, res.status === 401 ? 'Navidrome rejected the service account.' : `Navidrome sign-in failed (${res.status}).`);
    }
    const body = (await res.json()) as { token?: string; isAdmin?: boolean };
    if (!body.token) throw new UpstreamError('navidrome', 502, 'Navidrome did not return a session token.');
    if (body.isAdmin === false) throw unavailable('The Navidrome service account must be a Navidrome admin for library tools.');
    this.token = body.token;
    return body.token;
  }

  private async request(
    method: string,
    path: string,
    query?: Record<string, string | number | (string | number)[] | undefined>,
    retry = true,
    body?: { data: FormData; timeoutMs?: number },
  ): Promise<Response> {
    const token = this.token ?? (await this.login());
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v === undefined) continue;
      if (Array.isArray(v)) for (const x of v) q.append(k, String(x));
      else q.set(k, String(v));
    }
    const res = await http(`${this.url()}${path}${q.size ? `?${q}` : ''}`, {
      method,
      headers: { accept: 'application/json', 'x-nd-authorization': `Bearer ${token}` },
      body: body?.data,
      service: 'navidrome',
      timeoutMs: body?.timeoutMs ?? 60_000,
    });
    const fresh = res.headers.get('x-nd-authorization');
    if (fresh?.startsWith('Bearer ')) this.token = fresh.slice(7);
    if (res.status === 401 && retry) {
      await res.body?.cancel().catch(() => {});
      this.token = null;
      return this.request(method, path, query, false, body);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new UpstreamError('navidrome', res.status, `Navidrome ${path} failed (${res.status}).`);
    }
    return res;
  }

  private async get<T>(path: string, query?: Record<string, string | number | (string | number)[] | undefined>): Promise<T> {
    const res = await this.request('GET', path, query);
    return (await res.json()) as T;
  }

  /** Every row of a list endpoint, in pages. */
  private async all<T>(path: string, query: Record<string, string | number | undefined> = {}, max = 200_000): Promise<T[]> {
    const out: T[] = [];
    for (let start = 0; start < max; start += PAGE) {
      const page = await this.get<T[]>(path, { ...query, _start: start, _end: start + PAGE });
      out.push(...page);
      if (page.length < PAGE) break;
    }
    return out;
  }

  libraries(): Promise<NnLibrary[]> {
    return this.get<NnLibrary[]>('/api/library');
  }

  albums(libraryId?: number): Promise<NnAlbum[]> {
    return this.all<NnAlbum>('/api/album', { _sort: 'name', _order: 'ASC', missing: 'false', library_id: libraryId });
  }

  album(id: string): Promise<NnAlbum> {
    return this.get<NnAlbum>(`/api/album/${encodeURIComponent(id)}`);
  }

  albumSongs(albumId: string): Promise<NnSong[]> {
    return this.all<NnSong>('/api/song', { album_id: albumId, _sort: 'album', _order: 'ASC' });
  }

  song(id: string): Promise<NnSong> {
    return this.get<NnSong>(`/api/song/${encodeURIComponent(id)}`);
  }

  /** Songs whose path starts with `path` in one library. */
  songsAtPath(libraryId: number, path: string): Promise<NnSong[]> {
    return this.all<NnSong>('/api/song', { path, library_id: libraryId }, 2_000);
  }

  genres(): Promise<NnGenre[]> {
    return this.all<NnGenre>('/api/genre', { _sort: 'name', _order: 'ASC' });
  }

  genreSongs(genreId: string): Promise<NnSong[]> {
    return this.all<NnSong>('/api/song', { genre_id: genreId, missing: 'false' });
  }

  /** A few songs from a library, to work out which folder it lives in. */
  allSongsSample(libraryId: number): Promise<NnSong[]> {
    return this.get<NnSong[]>('/api/song', { library_id: libraryId, missing: 'false', _sort: 'random', _start: 0, _end: 12 });
  }

  allSongs(libraryId?: number): Promise<NnSong[]> {
    return this.all<NnSong>('/api/song', { library_id: libraryId, missing: 'false', _sort: 'album', _order: 'ASC' });
  }

  /** Forget files Navidrome lists as missing (only the ones Tidepool moved away). */
  async deleteMissing(ids: string[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 100) {
      const res = await this.request('DELETE', '/api/missing', { id: ids.slice(i, i + 100) }).catch(() => null);
      await res?.body?.cancel().catch(() => {});
    }
  }

  artists(): Promise<NnArtist[]> {
    return this.all<NnArtist>('/api/artist', { _sort: 'name', _order: 'ASC' });
  }

  artist(id: string): Promise<NnArtist> {
    return this.get<NnArtist>(`/api/artist/${encodeURIComponent(id)}`);
  }

  /**
   * Give an artist a picture, the same way the Upload button on Navidrome's artist page does
   * (Navidrome 0.61+). It is kept in Navidrome's data folder, not with the music.
   * Returns false when this Navidrome has no picture upload.
   */
  async uploadArtistImage(id: string, image: Buffer, type: string): Promise<boolean> {
    const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(image)], { type }), `artist.${ext}`);
    try {
      const res = await this.request('POST', `/api/artist/${encodeURIComponent(id)}/image`, undefined, true, { data: form, timeoutMs: 30_000 });
      await res.body?.cancel().catch(() => {});
      return true;
    } catch (err) {
      // Older Navidrome: the route doesn't exist (404/405), or the app shell answers.
      if (err instanceof UpstreamError && [404, 405].includes(err.upstreamStatus)) return false;
      throw err;
    }
  }

  /** Ask Navidrome to re-read artwork and external info for an album (newer Navidrome only). */
  async refreshAlbumMetadata(id: string): Promise<void> {
    const res = await this.request('POST', `/api/metadata/album/${encodeURIComponent(id)}/refresh`).catch(() => null);
    await res?.body?.cancel().catch(() => {});
  }
}
