import { randomBytes } from 'node:crypto';
import { AppError, UpstreamError, unavailable } from '../lib/errors.js';
import { http } from '../lib/http.js';
import { md5 } from '../lib/crypto.js';

export interface NdCreds {
  username: string;
  token: string; // md5(password + salt)
  salt: string;
}

export interface NdLoginPayload {
  id: string;
  name: string;
  username: string;
  isAdmin: boolean;
  subsonicSalt: string;
  subsonicToken: string;
}

export interface NdSong {
  id: string;
  title: string;
  artist?: string;
  album?: string;
  albumId?: string;
  artistId?: string;
  displayAlbumArtist?: string;
  albumArtists?: { id: string; name: string }[];
  duration?: number;
  track?: number;
  discNumber?: number;
  year?: number;
  isrc?: string[];
  musicBrainzId?: string;
  playCount?: number;
  played?: string;
  starred?: string;
  userRating?: number;
  created?: string;
}

export interface NdAlbum {
  id: string;
  name: string;
  artist?: string;
  artistId?: string;
  songCount?: number;
  year?: number;
  playCount?: number;
  starred?: string;
  created?: string;
}

export interface NdArtist {
  id: string;
  name: string;
  albumCount?: number;
  starred?: string;
}

export interface NdPlaylist {
  id: string;
  name: string;
  songCount?: number;
  owner?: string;
  changed?: string;
  coverArt?: string;
  readonly?: boolean;
  validUntil?: string;
  entry?: NdSong[];
}

/** Credentials stopped working (password changed, user removed). */
export class NavidromeAuthError extends AppError {
  constructor(message = 'Navidrome rejected the stored credentials.') {
    super(401, 'navidrome_auth', message);
  }
}

const AUTH_CODES = new Set([40, 41, 42, 43, 44]);
const SUBSONIC_NOT_FOUND = 70;
/** Songs sent in one playlist call. Big enough that rewriting a playlist is nearly always a single call, so it can't stop halfway. */
const PLAYLIST_BATCH = 2000;

export class NavidromeClient {
  constructor(private baseUrl: () => string) {}

  get configured(): boolean {
    return !!this.baseUrl();
  }

  private url(): string {
    const u = this.baseUrl();
    if (!u) throw unavailable('Navidrome is not configured yet. An admin can set it up in Settings.');
    return u;
  }

  /** Validate a username/password with Navidrome's own login endpoint. Returns null on bad credentials. */
  async login(username: string, password: string): Promise<NdLoginPayload | null> {
    const res = await http(`${this.url()}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ username, password }),
      service: 'navidrome',
      timeoutMs: 10_000,
    });
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    if (res.status === 429) {
      await res.body?.cancel().catch(() => {});
      throw new AppError(429, 'rate_limited', 'Navidrome is rate-limiting sign-ins. Wait a minute and try again.');
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new UpstreamError('navidrome', res.status, `Navidrome sign-in failed (${res.status}).`);
    }
    const body = (await res.json()) as Partial<NdLoginPayload>;
    if (!body.id || !body.username || !body.subsonicSalt || !body.subsonicToken) {
      throw new UpstreamError('navidrome', 502, 'Navidrome returned an unexpected sign-in response.');
    }
    return {
      id: body.id,
      name: body.name || body.username,
      username: body.username,
      isAdmin: !!body.isAdmin,
      subsonicSalt: body.subsonicSalt,
      subsonicToken: body.subsonicToken,
    };
  }

  static credsFromPassword(username: string, password: string): NdCreds {
    const salt = randomBytes(8).toString('hex');
    return { username, salt, token: md5(password + salt) };
  }

  async call<T = Record<string, unknown>>(creds: NdCreds, method: string, params: Record<string, string | number | string[] | undefined> = {}): Promise<T> {
    const body = new URLSearchParams();
    body.set('u', creds.username);
    body.set('t', creds.token);
    body.set('s', creds.salt);
    body.set('v', '1.16.1');
    body.set('c', 'Tidepool');
    body.set('f', 'json');
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) for (const item of v) body.append(k, item);
      else body.set(k, String(v));
    }
    const res = await http(`${this.url()}/rest/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body,
      service: 'navidrome',
      timeoutMs: 30_000,
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new UpstreamError('navidrome', res.status, `Navidrome ${method} failed (${res.status}).`);
    }
    const json = (await res.json()) as { 'subsonic-response'?: { status: string; error?: { code: number; message: string } } & Record<string, unknown> };
    const r = json['subsonic-response'];
    if (!r) throw new UpstreamError('navidrome', 502, 'Unexpected Navidrome response.');
    if (r.status !== 'ok') {
      const code = r.error?.code ?? 0;
      if (AUTH_CODES.has(code)) throw new NavidromeAuthError();
      throw new UpstreamError('navidrome', 502, `Navidrome ${method}: ${r.error?.message ?? 'error'}`, code);
    }
    return r as unknown as T;
  }

  /** Raw Subsonic GET for the native-app passthrough. The caller streams the response as-is. */
  async raw(creds: NdCreds, method: string, query: URLSearchParams, init: { range?: string; signal?: AbortSignal } = {}): Promise<Response> {
    const q = new URLSearchParams(query);
    q.set('u', creds.username);
    q.set('t', creds.token);
    q.set('s', creds.salt);
    if (!q.has('v')) q.set('v', '1.16.1');
    if (!q.has('c')) q.set('c', 'Tidepool');
    // identity: we pass bytes and Content-Length straight through, so nothing may be re-encoded on the way.
    const headers: Record<string, string> = { 'accept-encoding': 'identity' };
    if (init.range) headers.range = init.range;
    return http(`${this.url()}/rest/${method}?${q.toString()}`, { headers, signal: init.signal, service: 'navidrome', timeoutMs: 60_000 });
  }

  async ping(creds: NdCreds): Promise<void> {
    await this.call(creds, 'ping');
  }

  async getUser(creds: NdCreds, username: string): Promise<{ adminRole: boolean } | null> {
    try {
      const r = await this.call<{ user?: { adminRole?: boolean } }>(creds, 'getUser', { username });
      return r.user ? { adminRole: !!r.user.adminRole } : null;
    } catch (err) {
      if (err instanceof NavidromeAuthError) throw err;
      return null;
    }
  }

  /** Navidrome libraries this account can see (Subsonic calls them music folders). */
  async musicFolders(creds: NdCreds): Promise<{ id: number; name: string }[]> {
    const r = await this.call<{ musicFolders?: { musicFolder?: { id: number | string; name?: string }[] } }>(creds, 'getMusicFolders');
    return (r.musicFolders?.musicFolder ?? []).map((f) => ({ id: Number(f.id), name: f.name ?? String(f.id) })).filter((f) => Number.isFinite(f.id));
  }

  async searchSongs(creds: NdCreds, query: string, count: number, offset: number, musicFolderId?: number): Promise<NdSong[]> {
    const r = await this.call<{ searchResult3?: { song?: NdSong[] } }>(creds, 'search3', {
      query,
      musicFolderId,
      songCount: count,
      songOffset: offset,
      albumCount: 0,
      artistCount: 0,
    });
    return r.searchResult3?.song ?? [];
  }

  async search(creds: NdCreds, query: string, counts = { song: 20, album: 10, artist: 5 }, musicFolderId?: number) {
    const r = await this.call<{ searchResult3?: { song?: NdSong[]; album?: NdAlbum[]; artist?: NdArtist[] } }>(creds, 'search3', {
      query,
      musicFolderId,
      songCount: counts.song,
      albumCount: counts.album,
      artistCount: counts.artist,
    });
    return { songs: r.searchResult3?.song ?? [], albums: r.searchResult3?.album ?? [], artists: r.searchResult3?.artist ?? [] };
  }

  async albumList(creds: NdCreds, type: 'frequent' | 'recent' | 'newest' | 'starred' | 'highest' | 'random', size = 50, offset = 0): Promise<NdAlbum[]> {
    const r = await this.call<{ albumList2?: { album?: NdAlbum[] } }>(creds, 'getAlbumList2', { type, size, offset });
    return r.albumList2?.album ?? [];
  }

  async starred(creds: NdCreds): Promise<{ songs: NdSong[]; albums: NdAlbum[]; artists: NdArtist[] }> {
    const r = await this.call<{ starred2?: { song?: NdSong[]; album?: NdAlbum[]; artist?: NdArtist[] } }>(creds, 'getStarred2');
    return { songs: r.starred2?.song ?? [], albums: r.starred2?.album ?? [], artists: r.starred2?.artist ?? [] };
  }

  async album(creds: NdCreds, id: string): Promise<{ album: NdAlbum; songs: NdSong[] }> {
    const r = await this.call<{ album?: NdAlbum & { song?: NdSong[] } }>(creds, 'getAlbum', { id });
    if (!r.album) throw new UpstreamError('navidrome', 404, 'Album not found in Navidrome.');
    return { album: r.album, songs: r.album.song ?? [] };
  }

  async startScan(creds: NdCreds): Promise<void> {
    await this.call(creds, 'startScan');
  }

  async scanStatus(creds: NdCreds): Promise<{ scanning: boolean; count?: number }> {
    const r = await this.call<{ scanStatus?: { scanning: boolean; count?: number } }>(creds, 'getScanStatus');
    return r.scanStatus ?? { scanning: false };
  }

  async playlists(creds: NdCreds): Promise<NdPlaylist[]> {
    const r = await this.call<{ playlists?: { playlist?: NdPlaylist[] } }>(creds, 'getPlaylists');
    return r.playlists?.playlist ?? [];
  }

  /**
   * A playlist with its songs, or null when it's gone (or is someone else's private one). Any other
   * failure throws: a Navidrome that didn't answer must never look like a deleted or empty playlist.
   */
  async playlist(creds: NdCreds, id: string): Promise<NdPlaylist | null> {
    try {
      const r = await this.call<{ playlist?: NdPlaylist }>(creds, 'getPlaylist', { id });
      return r.playlist ?? null;
    } catch (err) {
      if (err instanceof UpstreamError && err.upstreamCode === SUBSONIC_NOT_FOUND) return null;
      throw err;
    }
  }

  /** Create (or replace the contents of) a playlist owned by `creds.username`. */
  async savePlaylist(creds: NdCreds, opts: { playlistId?: string | null; name: string; songIds: string[] }): Promise<string> {
    const first = opts.songIds.slice(0, PLAYLIST_BATCH);
    const r = await this.call<{ playlist?: { id: string } }>(creds, 'createPlaylist', {
      ...(opts.playlistId ? { playlistId: opts.playlistId } : { name: opts.name }),
      songId: first,
    });
    const id = r.playlist?.id ?? opts.playlistId;
    if (!id) throw new UpstreamError('navidrome', 502, 'Navidrome did not return a playlist id.');
    for (let i = PLAYLIST_BATCH; i < opts.songIds.length; i += PLAYLIST_BATCH) {
      await this.call(creds, 'updatePlaylist', { playlistId: id, songIdToAdd: opts.songIds.slice(i, i + PLAYLIST_BATCH) });
    }
    if (opts.playlistId) await this.call(creds, 'updatePlaylist', { playlistId: id, name: opts.name });
    return id;
  }

  /** Append songs to the end of an existing playlist (the caller must own it). */
  async appendToPlaylist(creds: NdCreds, playlistId: string, songIds: string[]): Promise<void> {
    for (let i = 0; i < songIds.length; i += PLAYLIST_BATCH) {
      await this.call(creds, 'updatePlaylist', { playlistId, songIdToAdd: songIds.slice(i, i + PLAYLIST_BATCH) });
    }
  }

  async health(creds: NdCreds | null): Promise<{ ok: boolean; message: string; latencyMs: number }> {
    const start = Date.now();
    try {
      const res = await http(`${this.url()}/rest/ping?f=json&v=1.16.1&c=Tidepool`, { service: 'navidrome', timeoutMs: 8_000 });
      const json = (await res.json()) as { 'subsonic-response'?: { serverVersion?: string; type?: string } };
      const ver = json['subsonic-response']?.serverVersion;
      if (creds) await this.ping(creds);
      return { ok: true, message: `Connected${ver ? ` (Navidrome ${ver})` : ''}${creds ? '' : ' · no service account yet'}`, latencyMs: Date.now() - start };
    } catch (err) {
      return { ok: false, message: err instanceof NavidromeAuthError ? 'Reachable, but the service credentials were rejected.' : (err as Error).message, latencyMs: Date.now() - start };
    }
  }
}
