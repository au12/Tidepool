import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Track } from '@tidepool/shared';
import { ApiError, post } from './api';
import { toast } from '../state/toast';
import { useLibraryScope } from '../state/scope';

/* ------------------------------------------------------------------ Navidrome (Subsonic) types */

export interface NdRef {
  id: string;
  name: string;
}

export interface NdSong {
  id: string;
  title: string;
  album?: string;
  albumId?: string;
  artist?: string;
  artistId?: string;
  artists?: NdRef[];
  displayArtist?: string;
  coverArt?: string;
  duration?: number;
  track?: number;
  discNumber?: number;
  year?: number;
  genre?: string;
  starred?: string;
  userRating?: number;
  playCount?: number;
  played?: string;
  suffix?: string;
  bitRate?: number;
  bitDepth?: number;
  samplingRate?: number;
  explicitStatus?: string;
  replayGain?: { trackGain?: number; albumGain?: number; trackPeak?: number; albumPeak?: number };
}

export interface NdAlbum {
  id: string;
  name: string;
  artist?: string;
  artistId?: string;
  artists?: NdRef[];
  displayArtist?: string;
  coverArt?: string;
  songCount?: number;
  duration?: number;
  year?: number;
  genre?: string;
  genres?: { name: string }[];
  starred?: string;
  playCount?: number;
  played?: string;
  created?: string;
  userRating?: number;
  song?: NdSong[];
  recordLabels?: { name: string }[];
  /** OpenSubsonic: album, ep, single, compilation, live… */
  releaseTypes?: string[];
}

export interface NdArtist {
  id: string;
  name: string;
  albumCount?: number;
  coverArt?: string;
  artistImageUrl?: string;
  starred?: string;
  album?: NdAlbum[];
}

export const SMART_PREVIEW_NAME = '⏳ Tidepool preview';

export interface NdPlaylist {
  id: string;
  name: string;
  comment?: string;
  owner?: string;
  public?: boolean;
  songCount?: number;
  duration?: number;
  coverArt?: string;
  changed?: string;
  /** Smart playlists: when Navidrome next re-evaluates the rules. */
  validUntil?: string;
  readonly?: boolean;
  entry?: NdSong[];
}

export interface NdGenre {
  value: string;
  songCount: number;
  albumCount: number;
}

export interface NdArtistInfo {
  biography?: string;
  largeImageUrl?: string;
  similarArtist?: NdArtist[];
}

export interface NdLyricLine {
  start?: number;
  value: string;
}

export interface NdCue {
  start: number;
  end?: number;
  value: string;
}

export interface NdLyrics {
  synced: boolean;
  line: NdLyricLine[];
  /** Word-by-word timing (OpenSubsonic songLyrics v2), keyed by line index. */
  words?: Record<number, NdCue[]>;
}

export type AlbumSort = 'newest' | 'recent' | 'frequent' | 'alphabeticalByName' | 'alphabeticalByArtist' | 'byYear' | 'starred' | 'random' | 'highest';

export const ALBUM_SORTS: { value: AlbumSort; label: string }[] = [
  { value: 'newest', label: 'Recently added' },
  { value: 'recent', label: 'Recently played' },
  { value: 'frequent', label: 'Most played' },
  { value: 'alphabeticalByName', label: 'Title' },
  { value: 'alphabeticalByArtist', label: 'Artist' },
  { value: 'byYear', label: 'Year' },
  { value: 'highest', label: 'Top rated' },
  { value: 'starred', label: 'Favorites' },
  { value: 'random', label: 'Shuffle' },
];

/* ------------------------------------------------------------------ calls */

type Params = Record<string, string | number | boolean | undefined | null | (string | number)[]>;

/** A read through Tidepool's Subsonic route (runs as the signed-in person's Navidrome account). */
export async function nd<T>(method: string, params: Params = {}, signal?: AbortSignal): Promise<T> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) for (const x of v) q.append(k, String(x));
    else q.set(k, String(v));
  }
  let res: Response;
  try {
    res = await fetch(`/api/subsonic/${method}?${q.toString()}`, { credentials: 'same-origin', headers: { accept: 'application/json' }, signal });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'offline', 'Can’t reach Tidepool. Check your connection.');
  }
  const data = (await res.json().catch(() => ({}))) as { 'subsonic-response'?: { status: string; error?: { message?: string } } & T; message?: string; error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'error', data.message ?? 'Navidrome didn’t answer.');
  const r = data['subsonic-response'];
  if (!r) throw new ApiError(502, 'navidrome', 'Navidrome sent something unexpected.');
  if (r.status !== 'ok') throw new ApiError(502, 'navidrome', r.error?.message ?? 'Navidrome said no.');
  return r;
}

/** A change (star, rate, scrobble, playlists, saved queue): a CSRF-checked POST. */
export async function ndWrite<T = unknown>(method: string, body: Params = {}): Promise<T> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) if (v !== undefined && v !== null) clean[k] = v;
  const r = await post<{ 'subsonic-response': T }>(`/api/subsonic/${method}`, clean);
  return r['subsonic-response'];
}

export const coverUrl = (id: string | undefined, size: number) => (id ? `/api/subsonic/getCoverArt?id=${encodeURIComponent(id)}&size=${size}` : null);

export function streamUrl(songId: string, quality: 'original' | '320' | '192' | '128'): string {
  const q = new URLSearchParams({ id: songId });
  if (quality === 'original') {
    // raw: the file exactly as it is, even if Navidrome has a default conversion for this player.
    q.set('format', 'raw');
  } else {
    q.set('format', 'mp3');
    q.set('maxBitRate', quality);
    q.set('estimateContentLength', 'true');
  }
  return `/api/subsonic/stream?${q.toString()}`;
}

export const downloadUrl = (id: string) => `/api/subsonic/download?id=${encodeURIComponent(id)}`;

/* ------------------------------------------------------------------ mapping to the player's Track */

export const ndId = (id: string) => `nd:${id}`;
export const isNd = (id: string | undefined | null) => !!id && id.startsWith('nd:');
export const rawId = (id: string) => (id.startsWith('nd:') ? id.slice(3) : id);

function songArtists(s: NdSong) {
  if (s.artists?.length) return s.artists.map((a) => ({ id: ndId(a.id), name: a.name }));
  return [{ id: ndId(s.artistId ?? ''), name: s.artist ?? s.displayArtist ?? 'Unknown artist' }];
}

export function songToTrack(s: NdSong): Track {
  const quality = s.bitDepth && s.bitDepth > 16 ? 'hires' : /flac|alac|wav|aiff|ape|wv/i.test(s.suffix ?? '') ? 'lossless' : s.bitRate && s.bitRate >= 256 ? 'high' : null;
  return {
    id: ndId(s.id),
    title: s.title,
    duration: s.duration ?? 0,
    explicit: s.explicitStatus === 'explicit',
    trackNumber: s.track,
    volumeNumber: s.discNumber,
    artists: songArtists(s),
    album: s.albumId ? { id: ndId(s.albumId), title: s.album ?? '', cover: s.coverArt ? ndId(s.coverArt) : null } : null,
    quality,
    streamable: true,
    nd: {
      songId: s.id,
      albumId: s.albumId,
      artistId: s.artistId,
      starred: !!s.starred,
      rating: s.userRating,
      playCount: s.playCount,
      year: s.year,
      genre: s.genre,
      suffix: s.suffix,
      bitRate: s.bitRate,
      bitDepth: s.bitDepth,
      samplingRate: s.samplingRate,
      trackGain: s.replayGain?.trackGain,
      albumGain: s.replayGain?.albumGain,
      trackPeak: s.replayGain?.trackPeak,
      albumPeak: s.replayGain?.albumPeak,
    },
  };
}

export const songsToTracks = (songs: NdSong[] | undefined) => (songs ?? []).map(songToTrack);

/** "FLAC 24/96", "MP3 320". */
export function qualityLabel(t: Track | null | undefined): string | null {
  const m = t?.nd;
  if (!m?.suffix) return null;
  const fmt = m.suffix.toUpperCase();
  if (m.bitDepth && m.samplingRate) return `${fmt} ${m.bitDepth}/${Math.round(m.samplingRate / 1000)}`;
  if (m.bitRate) return `${fmt} ${m.bitRate}`;
  return fmt;
}

/** Links inside the app: Navidrome items go to the library pages, Tidal ones to the catalog pages. */
export const albumHref = (id: string) => (isNd(id) ? `/library/album/${rawId(id)}` : `/album/${id}`);
export const artistHref = (id: string) => (isNd(id) ? `/library/artist/${rawId(id)}` : `/artist/${id}`);

export function albumArtist(a: NdAlbum): string {
  return a.displayArtist ?? a.artist ?? a.artists?.map((x) => x.name).join(', ') ?? '';
}

/* ------------------------------------------------------------------ queries */

const STALE = 2 * 60_000;

function useFolder(): number | undefined {
  return useLibraryScope((s) => s.folderId ?? undefined);
}

export const useMusicFolders = () =>
  useQuery({
    queryKey: ['nd', 'folders'],
    queryFn: async () => (await nd<{ musicFolders?: { musicFolder?: { id: number; name: string }[] } }>('getMusicFolders')).musicFolders?.musicFolder ?? [],
    staleTime: 30 * 60_000,
  });

export function useAlbumList(type: AlbumSort, size = 18, extra: { genre?: string; fromYear?: number; toYear?: number } = {}) {
  const folder = useFolder();
  return useQuery({
    queryKey: ['nd', 'albums', type, size, extra, folder],
    queryFn: async () => (await nd<{ albumList2?: { album?: NdAlbum[] } }>('getAlbumList2', { type, size, musicFolderId: folder, ...extra })).albumList2?.album ?? [],
    staleTime: type === 'random' ? Infinity : STALE,
  });
}

export function useAlbumPages(type: AlbumSort, extra: { genre?: string; fromYear?: number; toYear?: number } = {}) {
  const folder = useFolder();
  const size = 60;
  return useInfiniteQuery({
    queryKey: ['nd', 'albumPages', type, extra, folder],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) =>
      (await nd<{ albumList2?: { album?: NdAlbum[] } }>('getAlbumList2', { type, size, offset: pageParam, musicFolderId: folder, ...extra })).albumList2?.album ?? [],
    getNextPageParam: (last, all) => (last.length < size ? undefined : all.length * size),
    staleTime: type === 'random' ? Infinity : STALE,
  });
}

export const useNdAlbum = (id: string | undefined) =>
  useQuery({
    queryKey: ['nd', 'album', id],
    queryFn: async () => (await nd<{ album: NdAlbum }>('getAlbum', { id })).album,
    enabled: !!id,
    staleTime: STALE,
  });

export function useNdArtists() {
  const folder = useFolder();
  return useQuery({
    queryKey: ['nd', 'artists', folder],
    queryFn: async () => {
      const r = await nd<{ artists?: { index?: { name: string; artist?: NdArtist[] }[] } }>('getArtists', { musicFolderId: folder });
      return (r.artists?.index ?? []).map((i) => ({ letter: i.name, artists: i.artist ?? [] }));
    },
    staleTime: 10 * 60_000,
  });
}

export const useNdArtist = (id: string | undefined) =>
  useQuery({
    queryKey: ['nd', 'artist', id],
    queryFn: async () => (await nd<{ artist: NdArtist }>('getArtist', { id })).artist,
    enabled: !!id,
    staleTime: STALE,
  });

export const useArtistInfo = (id: string | undefined) =>
  useQuery({
    queryKey: ['nd', 'artistInfo', id],
    queryFn: async () => (await nd<{ artistInfo2?: NdArtistInfo }>('getArtistInfo2', { id, count: 12, includeNotPresent: false })).artistInfo2 ?? {},
    enabled: !!id,
    staleTime: 60 * 60_000,
  });

export const useTopSongs = (artist: string | undefined) =>
  useQuery({
    queryKey: ['nd', 'top', artist],
    queryFn: async () => songsToTracks((await nd<{ topSongs?: { song?: NdSong[] } }>('getTopSongs', { artist, count: 10 })).topSongs?.song),
    enabled: !!artist,
    staleTime: 30 * 60_000,
  });

export function useSongPages(query: string) {
  const folder = useFolder();
  const size = 100;
  return useInfiniteQuery({
    queryKey: ['nd', 'songs', query, folder],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) =>
      songsToTracks(
        (await nd<{ searchResult3?: { song?: NdSong[] } }>('search3', { query: query || '', songCount: size, songOffset: pageParam, albumCount: 0, artistCount: 0, musicFolderId: folder }))
          .searchResult3?.song,
      ),
    getNextPageParam: (last, all) => (last.length < size ? undefined : all.length * size),
    staleTime: STALE,
  });
}

export function useLibrarySearch(query: string) {
  const folder = useFolder();
  return useQuery({
    queryKey: ['nd', 'search', query, folder],
    queryFn: async ({ signal }) => {
      const r = await nd<{ searchResult3?: { song?: NdSong[]; album?: NdAlbum[]; artist?: NdArtist[] } }>(
        'search3',
        { query, songCount: 12, albumCount: 8, artistCount: 6, musicFolderId: folder },
        signal,
      );
      return { songs: songsToTracks(r.searchResult3?.song), albums: r.searchResult3?.album ?? [], artists: r.searchResult3?.artist ?? [] };
    },
    enabled: query.trim().length > 0,
    staleTime: STALE,
    placeholderData: (prev) => prev,
  });
}

export const useGenres = () =>
  useQuery({
    queryKey: ['nd', 'genres'],
    queryFn: async () =>
      ((await nd<{ genres?: { genre?: NdGenre[] } }>('getGenres')).genres?.genre ?? []).filter((g) => g.value).sort((a, b) => b.songCount - a.songCount),
    staleTime: 10 * 60_000,
  });

export function useGenreSongs(genre: string | undefined) {
  const folder = useFolder();
  return useQuery({
    queryKey: ['nd', 'genreSongs', genre, folder],
    queryFn: async () => songsToTracks((await nd<{ songsByGenre?: { song?: NdSong[] } }>('getSongsByGenre', { genre, count: 200, musicFolderId: folder })).songsByGenre?.song),
    enabled: !!genre,
    staleTime: STALE,
  });
}

export function useStarred() {
  const folder = useFolder();
  return useQuery({
    queryKey: ['nd', 'starred', folder],
    queryFn: async () => {
      const r = await nd<{ starred2?: { song?: NdSong[]; album?: NdAlbum[]; artist?: NdArtist[] } }>('getStarred2', { musicFolderId: folder });
      return { songs: songsToTracks(r.starred2?.song), albums: r.starred2?.album ?? [], artists: r.starred2?.artist ?? [] };
    },
    staleTime: STALE,
  });
}

export const useNdPlaylists = () =>
  useQuery({
    queryKey: ['nd', 'playlists'],
    // Tidepool's own scratch playlist for the smart playlist editor's live preview stays hidden.
    queryFn: async () => ((await nd<{ playlists?: { playlist?: NdPlaylist[] } }>('getPlaylists')).playlists?.playlist ?? []).filter((p) => p.name !== SMART_PREVIEW_NAME),
    staleTime: STALE,
  });

export const useNdPlaylist = (id: string | undefined) =>
  useQuery({
    queryKey: ['nd', 'playlist', id],
    queryFn: async () => (await nd<{ playlist: NdPlaylist }>('getPlaylist', { id })).playlist,
    enabled: !!id,
    staleTime: 30_000,
  });

export const useLyrics = (songId: string | undefined) =>
  useQuery({
    queryKey: ['nd', 'lyrics', songId],
    queryFn: async (): Promise<NdLyrics | null> => {
      try {
        type Structured = { synced: boolean; line?: NdLyricLine[]; cueLine?: { index: number; agentId?: string; cue?: NdCue[] }[] };
        const r = await nd<{ lyricsList?: { structuredLyrics?: Structured[] } }>('getLyricsBySongId', { id: songId, enhanced: true });
        const all = r.lyricsList?.structuredLyrics ?? [];
        const pick = all.find((l) => l.synced && l.cueLine?.length) ?? all.find((l) => l.synced && l.line?.length) ?? all.find((l) => l.line?.length);
        if (!pick) return null;
        let words: Record<number, NdCue[]> | undefined;
        if (pick.cueLine?.length) {
          words = {};
          // With several singers, the first cue line for a line index is the main one.
          for (const c of pick.cueLine) if (c.cue?.length && !words[c.index]) words[c.index] = c.cue;
        }
        return { synced: pick.synced, line: pick.line ?? [], words };
      } catch {
        return null;
      }
    },
    enabled: !!songId,
    staleTime: Infinity,
  });

/** Songs for "Shuffle all" and radio. */
export async function randomSongs(size = 200, folder?: number): Promise<Track[]> {
  return songsToTracks((await nd<{ randomSongs?: { song?: NdSong[] } }>('getRandomSongs', { size, musicFolderId: folder })).randomSongs?.song);
}

export async function similarSongs(id: string, count = 50): Promise<Track[]> {
  // getSimilarSongs takes a song, album or artist id (getSimilarSongs2 wants an artist).
  return songsToTracks((await nd<{ similarSongs?: { song?: NdSong[] } }>('getSimilarSongs', { id, count })).similarSongs?.song);
}

export async function albumTracks(id: string): Promise<Track[]> {
  return songsToTracks((await nd<{ album: NdAlbum }>('getAlbum', { id })).album.song);
}

export async function playlistTracks(id: string): Promise<Track[]> {
  return songsToTracks((await nd<{ playlist: NdPlaylist }>('getPlaylist', { id })).playlist.entry);
}

export async function artistTracks(id: string): Promise<Track[]> {
  const artist = (await nd<{ artist: NdArtist }>('getArtist', { id })).artist;
  const albums = [...(artist.album ?? [])].sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
  const lists = await Promise.all(albums.slice(0, 40).map((a) => albumTracks(a.id).catch(() => [] as Track[])));
  return lists.flat();
}

/* ------------------------------------------------------------------ changes */

function refreshLibrary(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: ['nd'] });
}

/** Favorite / unfavorite a song, album or artist. */
export function useStar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind, id, on }: { kind: 'song' | 'album' | 'artist'; id: string; on: boolean }) => {
      const key = kind === 'song' ? 'id' : kind === 'album' ? 'albumId' : 'artistId';
      await ndWrite(on ? 'star' : 'unstar', { [key]: id });
      return on;
    },
    onSuccess: (on) => {
      toast.success(on ? 'Added to Favorites' : 'Removed from Favorites');
      refreshLibrary(qc);
    },
    onError: (err) => toast.error((err as Error).message),
  });
}

export function useRate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, rating }: { id: string; rating: number }) => ndWrite('setRating', { id, rating }),
    onSuccess: () => refreshLibrary(qc),
    onError: (err) => toast.error((err as Error).message),
  });
}

export function usePlaylistActions() {
  const qc = useQueryClient();
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['nd', 'playlist'] }).then(() => qc.invalidateQueries({ queryKey: ['nd', 'playlists'] }));
    void qc.invalidateQueries({ queryKey: ['song-playlists'] });
  };
  return {
    create: async (name: string, songIds: string[] = []) => {
      const r = await ndWrite<{ playlist?: NdPlaylist }>('createPlaylist', { name, songId: songIds });
      done();
      return r.playlist;
    },
    add: async (playlistId: string, songIds: string[]) => {
      await ndWrite('updatePlaylist', { playlistId, songIdToAdd: songIds });
      done();
    },
    removeAt: async (playlistId: string, indexes: number[]) => {
      await ndWrite('updatePlaylist', { playlistId, songIndexToRemove: indexes });
      done();
    },
    /** Replace the whole song list (used for reordering). */
    setSongs: async (playlistId: string, songIds: string[]) => {
      await ndWrite('createPlaylist', { playlistId, songId: songIds });
      done();
    },
    update: async (playlistId: string, changes: { name?: string; comment?: string; public?: boolean }) => {
      await ndWrite('updatePlaylist', { playlistId, ...changes });
      done();
    },
    remove: async (id: string) => {
      await ndWrite('deletePlaylist', { id });
      done();
    },
  };
}
