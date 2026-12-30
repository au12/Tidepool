/**
 * Tidepool API contract, shared by the server and the web app.
 *
 * Every catalog object the server returns is "annotated": it carries the
 * caller's library state (`lib`) and any in-flight download request (`req`)
 * so the UI never has to make a second round-trip to draw a badge.
 */

import type { ShuffleStyle } from './shuffle';

export * from './shuffle';

/** A Tidal image UUID, or `u:<base64url>` for an absolute (allow-listed) URL. */
export type ImageRef = string;

export type QualityBadge = 'hires' | 'lossless' | 'high' | null;

export interface ArtistRef {
  id: string;
  name: string;
}

export type LibraryState = 'none' | 'partial' | 'full';

export interface LibraryStatus {
  state: LibraryState;
  have?: number;
  total?: number;
  /** Navidrome id of the matching song/album/artist, when we know it. */
  navidromeId?: string;
}

export type RequestKind = 'track' | 'album' | 'playlist' | 'artist' | 'mix';

export type RequestStatus =
  | 'pending_approval'
  | 'queued'
  | 'downloading'
  | 'processing'
  | 'importing'
  | 'available'
  | 'failed'
  | 'denied'
  | 'canceled';

export const ACTIVE_REQUEST_STATUSES: RequestStatus[] = [
  'pending_approval',
  'queued',
  'downloading',
  'processing',
  'importing',
];

export interface RequestRef {
  id: string;
  status: RequestStatus;
  progress?: Progress | null;
}

export interface Progress {
  current: number;
  total: number;
}

export interface Track {
  id: string;
  title: string;
  version?: string | null;
  duration: number;
  explicit: boolean;
  isrc?: string | null;
  trackNumber?: number;
  volumeNumber?: number;
  artists: ArtistRef[];
  album?: { id: string; title: string; cover?: ImageRef | null; color?: string | null } | null;
  quality: QualityBadge;
  atmos?: boolean;
  mixId?: string | null;
  popularity?: number;
  streamable: boolean;
  lib?: LibraryStatus;
  req?: RequestRef | null;
  /** Set for songs from the Navidrome library (ids then start with "nd:"). */
  nd?: NdTrackMeta;
}

export interface NdTrackMeta {
  songId: string;
  albumId?: string;
  artistId?: string;
  starred?: boolean;
  rating?: number;
  playCount?: number;
  year?: number;
  genre?: string;
  suffix?: string;
  bitRate?: number;
  bitDepth?: number;
  samplingRate?: number;
  trackGain?: number;
  albumGain?: number;
  trackPeak?: number;
  albumPeak?: number;
}

export interface Album {
  id: string;
  title: string;
  version?: string | null;
  cover?: ImageRef | null;
  color?: string | null;
  artists: ArtistRef[];
  releaseDate?: string | null;
  type: string;
  numberOfTracks: number;
  duration?: number;
  explicit: boolean;
  upc?: string | null;
  quality: QualityBadge;
  lib?: LibraryStatus;
  req?: RequestRef | null;
}

export interface Artist {
  id: string;
  name: string;
  picture?: ImageRef | null;
  popularity?: number;
  mixId?: string | null;
  lib?: LibraryStatus;
}

export interface Playlist {
  id: string;
  title: string;
  description?: string | null;
  image?: ImageRef | null;
  numberOfTracks: number;
  duration?: number;
  creator?: string | null;
  lastUpdated?: string | null;
  editorial: boolean;
  req?: RequestRef | null;
}

export interface Mix {
  id: string;
  title: string;
  subtitle?: string | null;
  image?: ImageRef | null;
}

export type CatalogItem =
  | { kind: 'track'; item: Track }
  | { kind: 'album'; item: Album }
  | { kind: 'artist'; item: Artist }
  | { kind: 'playlist'; item: Playlist }
  | { kind: 'mix'; item: Mix };

export interface SearchResults {
  query: string;
  top: CatalogItem[];
  tracks: Track[];
  albums: Album[];
  artists: Artist[];
  playlists: Playlist[];
}

export interface AlbumDetail {
  album: Album;
  tracks: Track[];
  review?: string | null;
  copyright?: string | null;
  moreByArtist: Album[];
}

export interface ArtistDetail {
  artist: Artist;
  bio?: string | null;
  topTracks: Track[];
  albums: Album[];
  singles: Album[];
  appearsOn: Album[];
  similar: Artist[];
  follow: FollowInfo | null;
}

export interface PlaylistDetail {
  playlist: Playlist;
  tracks: Track[];
  mirror: MirrorInfo | null;
  /** Times this person asked to add this playlist's songs to one of their Navidrome playlists. */
  appends?: PlaylistAppendInfo[];
}

export interface MixDetail {
  mix: Mix;
  tracks: Track[];
}

export interface BrowseLink {
  title: string;
  path: string;
  image?: ImageRef | null;
  color?: string | null;
}

export type BrowseSection =
  | { id: string; title: string; kind: 'albums'; items: Album[]; more?: string | null }
  | { id: string; title: string; kind: 'tracks'; items: Track[]; more?: string | null }
  | { id: string; title: string; kind: 'playlists'; items: Playlist[]; more?: string | null }
  | { id: string; title: string; kind: 'artists'; items: Artist[]; more?: string | null }
  | { id: string; title: string; kind: 'mixes'; items: Mix[]; more?: string | null }
  | { id: string; title: string; kind: 'links'; items: BrowseLink[]; more?: string | null };

export interface BrowsePage {
  path: string;
  title: string;
  sections: BrowseSection[];
}

export type RequestSource =
  | 'manual'
  | 'deck'
  | 'follow'
  | 'import'
  | 'collection'
  | 'mirror'
  | 'digest'
  | 'library';

export interface DownloadRequest {
  id: string;
  kind: RequestKind;
  tidalId: string;
  title: string;
  subtitle?: string | null;
  image?: ImageRef | null;
  status: RequestStatus;
  progress?: Progress | null;
  error?: string | null;
  reason?: string | null;
  trackCount?: number | null;
  source: RequestSource;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  user: { id: string; name: string };
  decidedBy?: string | null;
  listenUrl?: string | null;
}

export interface CreateRequestBody {
  kind: RequestKind;
  id: string;
  source?: RequestSource;
}

export interface CreateRequestResult {
  request: DownloadRequest;
  /** True when the item was already in the library or already in flight. */
  deduped: boolean;
}

export const THEMES = ['samurai', 'midnight', 'steel', 'classic'] as const;
export type ThemeName = (typeof THEMES)[number];
export type ThemeId = 'system' | ThemeName;

export interface UserPrefs {
  downloadOnLove: boolean;
  previewQuality: 'auto' | 'data-saver' | 'high' | 'lossless';
  skipIntro: boolean;
  /** 'system' follows the device: Samurai when dark, Steel when light. */
  theme: ThemeId;
  reduceMotion: boolean;
  /** Navidrome playback: original file, or transcode to MP3 at this bitrate. */
  streamQuality: 'original' | '320' | '192' | '128';
  /** Separate setting for mobile data (used when the browser says the connection is cellular). */
  streamQualityCellular: 'original' | '320' | '192' | '128';
  replayGain: 'off' | 'track' | 'album';
  /** Tell Navidrome (and its Last.fm/ListenBrainz links) what was played. */
  scrobble: boolean;
  /** Start the next song the moment this one ends (the next one loads in the background). */
  gapless: boolean;
  listenbrainzUser: string | null;
  lastfmUser: string | null;
  notify: {
    digest: boolean;
    ready: boolean;
    releases: boolean;
    approvals: boolean;
  };
  digestDay: number;
  digestHour: number;
  timezone: string | null;
  /** Follow (for new-release alerts) every artist you star in your library. */
  followStarred: boolean;
  /** Let the family see what you're playing and mix your favorites into Blend. Off until you turn it on. */
  shareListening: boolean;
  /** When the queue runs out, keep going with similar songs. */
  autoplay: boolean;
  /** How shuffle mixes songs: 'classic' is the original iPod's, 'modern' the device's own random order. */
  shuffleStyle: ShuffleStyle;
  /**
   * The car playlist: Android Auto's Add to playlist button puts songs here. Adding one of its
   * songs to any other playlist takes it out of this one, so it works like an inbox.
   */
  carPlaylistId: string | null;
}

export const DEFAULT_PREFS: UserPrefs = {
  downloadOnLove: false,
  previewQuality: 'auto',
  skipIntro: true,
  theme: 'system',
  reduceMotion: false,
  streamQuality: 'original',
  streamQualityCellular: '192',
  replayGain: 'off',
  scrobble: true,
  gapless: true,
  listenbrainzUser: null,
  lastfmUser: null,
  notify: { digest: true, ready: true, releases: true, approvals: true },
  digestDay: 5,
  digestHour: 9,
  timezone: null,
  followStarred: true,
  shareListening: false,
  autoplay: true,
  shuffleStyle: 'classic',
  carPlaylistId: null,
};

export interface FeatureFlags {
  spotify: boolean;
  discogs: boolean;
  lastfm: boolean;
  push: boolean;
  tidalOfficial: boolean;
}

export interface Me {
  id: string;
  username: string;
  name: string;
  isAdmin: boolean;
  /** Whether this request came from a network allowed to change admin settings. */
  adminNetwork: boolean;
  mfa: { totpEnabled: boolean; passkeys: number; totpRequired: boolean };
  prefs: UserPrefs;
  features: FeatureFlags;
  csrf: string;
  credsValid: boolean;
  pendingApprovals: number;
  /** Addresses the apps can use: the home (LAN) one is tried first when it answers. */
  addresses: { home: string | null; away: string | null };
}

export type LoginResult =
  | { status: 'ok'; me: Me }
  | { status: 'mfa'; mfaToken: string }
  | { status: 'enroll'; enrollToken: string; secret: string; otpauthUrl: string; qrSvg: string };

export interface SessionInfo {
  id: string;
  current: boolean;
  device: string;
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
  method: string;
}

export interface PasskeyInfo {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  backedUp: boolean;
}

export interface SecurityOverview {
  sessions: SessionInfo[];
  passkeys: PasskeyInfo[];
  totp: { enabled: boolean; required: boolean; recoveryRemaining: number };
}

export type FindReason =
  | { type: 'similar-artist'; seed: string }
  | { type: 'further-out'; seed: string }
  | { type: 'artist-radio'; seed: string }
  | { type: 'radio'; seed: string }
  | { type: 'listenbrainz' }
  | { type: 'lastfm'; seed: string }
  | { type: 'loved'; seed: string }
  | { type: 'new-release'; seed: string }
  | { type: 'trending' };

export interface FindItem {
  track: Track;
  reason: FindReason;
  score: number;
}

export interface ForYou {
  generatedAt: string | null;
  greetingName: string;
  finds: FindItem[];
  newReleases: Album[];
  rails: { title: string; seed: Artist | null; tracks: Track[] }[];
  /** "Artists like X": artists you don't have yet, from Tidal's similar artists. */
  artistRails: { title: string; seed: Artist | null; artists: Artist[] }[];
  warming: boolean;
}

export interface DeckCard {
  track: Track;
  reason?: FindReason | null;
}

export interface DeckPage {
  source: string;
  title: string;
  cards: DeckCard[];
  cursor: string | null;
}

export type Verdict = 'love' | 'skip' | 'unlove';

export interface FeedbackBody {
  trackId: string;
  verdict: Verdict;
  source?: string;
}

export interface FollowInfo {
  artistId: string;
  name: string;
  picture?: ImageRef | null;
  autoGrab: boolean;
  /** Which new releases auto-grab takes: albums only, albums and EPs, or everything (singles too). */
  grabTypes: 'albums' | 'albums_eps' | 'all';
  /** Also fetch older albums missing from the library, a few at a time. */
  keepComplete: boolean;
  /** Followed because you starred the artist in your library. */
  fromStars: boolean;
  createdAt: string;
  lastCheckedAt?: string | null;
}

export type ResolveResult =
  | { kind: 'track' | 'album' | 'artist' | 'playlist' | 'mix'; id: string; title?: string | null }
  | { kind: 'import'; source: 'spotify' | 'apple'; url: string }
  | { kind: 'search'; query: string };

export type ImportSource = 'spotify' | 'apple';

export type ImportItemStatus = 'matched' | 'review' | 'missing' | 'skipped';

export interface ImportItem {
  index: number;
  source: { title: string; artists: string[]; album?: string | null; duration?: number | null; isrc?: string | null };
  match: Track | null;
  confidence: number;
  status: ImportItemStatus;
}

export type ImportStatus = 'fetching' | 'matching' | 'ready' | 'committed' | 'failed';

export interface ImportSummary {
  id: string;
  source: ImportSource;
  url: string;
  title: string;
  image?: string | null;
  status: ImportStatus;
  error?: string | null;
  total: number;
  matched: number;
  review: number;
  missing: number;
  createdAt: string;
  mirrorId?: string | null;
}

export interface ImportDetail extends ImportSummary {
  items: ImportItem[];
}

export interface MirrorInfo {
  id: string;
  playlistId: string;
  kind: 'tidal' | 'import';
  title: string;
  image?: ImageRef | null;
  navidromePlaylistId: string | null;
  trackCount: number;
  availableCount: number;
  lastSyncedAt: string | null;
  status: 'waiting' | 'synced' | 'error';
  error?: string | null;
}

/** A Navidrome playlist the signed-in person owns (so Tidepool can add songs to it). */
export interface NavidromePlaylistOption {
  id: string;
  name: string;
  songCount: number;
}

/** One of your playlists, and which of the asked-about songs it already holds. */
export interface PlaylistMembership {
  id: string;
  name: string;
  songCount: number;
  coverArt: string | null;
  changed: string | null;
  /** The asked-about song ids this playlist already has. Tidepool never adds these twice. */
  contains: string[];
}

/**
 * A playlist you can see and every song in it. The clients keep this list so a song's menu knows
 * at once which playlists the song is on.
 */
export interface SongPlaylist {
  id: string;
  name: string;
  /** own: yours. family: a family playlist. smart: Navidrome fills it from rules. shared: someone else's. */
  kind: 'own' | 'family' | 'smart' | 'shared';
  /** Whose it is, for shared ones. */
  owner: string | null;
  coverArt: string | null;
  songCount: number;
  /** Whether you can add songs to it and take them out. */
  removable: boolean;
  /** When it last changed, to list the ones in use first. */
  changed: string | null;
  /** Every library song that counts as being on it: its own songs, plus other copies of them (see `copies`). */
  songIds: string[];
  /** Other copies of its songs (the same song on another album or single) → the copy that's on the playlist. */
  copies: Record<string, string>;
  /** Navidrome didn't answer for this playlist and nothing is known about its songs. */
  problem?: boolean;
}

export interface PlaylistChange {
  added: { id: string; name: string; count: number }[];
  removed: { id: string; name: string; count: number }[];
  /** Playlists that couldn't be changed, and why. */
  failed: { id: string; name: string; message: string }[];
  /** Send this to /api/playlists/undo to put what was removed back where it was (for 30 minutes). */
  undo: string | null;
}

/** The Tidal release that matches a library album (for the "In my library / Full album" switch). */
export interface AlbumLink {
  tidalId: string | null;
  total: number;
}

/**
 * "Add this Tidal playlist's songs to my Navidrome playlist": Tidepool downloads what's
 * missing, waits for Navidrome to pick the songs up, then appends any that aren't already in it.
 */
export interface PlaylistAppendInfo {
  id: string;
  playlistId: string; // Tidal playlist id
  title: string;
  image?: ImageRef | null;
  navidromePlaylistId: string;
  navidromePlaylistName: string;
  trackCount: number;
  addedCount: number;
  alreadyThereCount: number;
  /** Songs not in the library (yet). Once status is 'done' these couldn't be found. */
  missingCount: number;
  status: 'waiting' | 'done' | 'error';
  error?: string | null;
  createdAt: string;
  lastSyncedAt: string | null;
}

export type CollectionStatus =
  | 'pending'
  | 'in-library'
  | 'ready'
  | 'review'
  | 'not-on-tidal'
  | 'requested';

export interface CollectionItem {
  releaseId: number;
  title: string;
  artist: string;
  year: number | null;
  format: string | null;
  cover: ImageRef | null;
  barcode: string | null;
  match: Album | null;
  confidence: number;
  status: CollectionStatus;
}

export interface CollectionOverview {
  account: { username: string; lastSyncAt: string | null; status: string; error?: string | null } | null;
  syncing: boolean;
  progress: Progress | null;
  counts: Record<CollectionStatus, number>;
  items: CollectionItem[];
}

export interface AdminSettingField<T = string> {
  value: T;
  /** Forced by a break-glass container variable (only ADMIN_CIDRS); read-only in the UI. */
  locked: boolean;
}

export interface AdminSettings {
  publicUrl: AdminSettingField;
  navidromeUrl: AdminSettingField;
  navidromePublicUrl: AdminSettingField;
  listenUrlTemplate: AdminSettingField;
  navidromeServiceUser: AdminSettingField;
  navidromeServicePassword: AdminSettingField;
  triggerScan: AdminSettingField<boolean>;
  previewQuality: AdminSettingField<'LOW' | 'HIGH' | 'LOSSLESS'>;
  memberMaxTracks: AdminSettingField<number>;
  memberDailyRequests: AdminSettingField<number>;
  memberArtistNeedsApproval: AdminSettingField<boolean>;
  adminCidrs: AdminSettingField;
  spotifyClientId: AdminSettingField;
  spotifyClientSecret: AdminSettingField;
  lastfmApiKey: AdminSettingField;
  tidalClientId: AdminSettingField;
  tidalClientSecret: AdminSettingField;
  discogsUserAgent: AdminSettingField;
  libraryFolders: AdminSettingField;
  autoMergeAlbums: AdminSettingField<boolean>;
  autoGenreRules: AdminSettingField<boolean>;
  libraryTidarrs: AdminSettingField;
  fillLyrics: AdminSettingField<boolean>;
  libTrashDays: AdminSettingField<number>;
  debugMode: AdminSettingField<boolean>;
  fillArtistImages: AdminSettingField<boolean>;
  autoGrabMonthlyCap: AdminSettingField<number>;
  homeUrl: AdminSettingField;
  autoBackups: AdminSettingField<boolean>;
  castBaseUrl: AdminSettingField;
}

export interface AdminUser {
  id: string;
  username: string;
  name: string;
  isAdmin: boolean;
  lastLoginAt: string | null;
  requests: number;
  activeSessions: number;
  passkeys: number;
  totpEnabled: boolean;
  credsValid: boolean;
  /** The tidarr this person's downloads go to; null means the default one. */
  tidarrInstanceId: string | null;
  /** Admin in Navidrome. */
  navidromeAdmin: boolean;
  /** Tidepool role set in Admin › People; null follows Navidrome. */
  adminOverride: boolean | null;
}

/** One tidarr (download engine). Each usually saves into its own music folder. */
export interface TidarrInstance {
  id: string;
  name: string;
  url: string;
  hasApiKey: boolean;
  /** New people, and anyone not assigned elsewhere, download here. Catalog lookups use it too. */
  isDefault: boolean;
  /** People assigned to it explicitly. */
  people: number;
  activeDownloads: number;
}

export interface TidarrInstanceInput {
  name: string;
  url: string;
  /** Omit (or send the mask) to keep the stored key; empty string clears it. */
  apiKey?: string;
  isDefault?: boolean;
}

export interface AuditEntry {
  id: number;
  ts: string;
  user: string | null;
  ip: string | null;
  action: string;
  detail: string | null;
}

export interface ServiceHealth {
  ok: boolean;
  message: string;
  latencyMs?: number;
}

export interface AdminStatus {
  version: string;
  /** The default tidarr (kept for older clients). */
  tidarr: ServiceHealth;
  tidarrInstances: { id: string; name: string; isDefault: boolean; health: ServiceHealth }[];
  navidrome: ServiceHealth;
  library: { tracks: number; albums: number; artists: number; lastSyncAt: string | null; syncing: boolean };
  jobs: { name: string; lastRunAt: string | null; lastStatus: string | null; nextRunAt: string | null }[];
}

export type ServerEvent =
  | { type: 'request'; request: DownloadRequest }
  | { type: 'approvals'; pending: number }
  | { type: 'library'; changed: { tidalIds: string[] } }
  | { type: 'foryou'; ready: boolean }
  | { type: 'import'; import: ImportSummary }
  | { type: 'collection'; progress: Progress | null; syncing: boolean }
  | { type: 'libop'; op: LibOp }
  | { type: 'connect'; devices: ConnectDevice[] }
  | { type: 'connect-command'; command: ConnectCommand }
  | { type: 'notice'; level: 'info' | 'success' | 'warning' | 'error'; message: string }
  | { type: 'cast'; deviceId: string; state: CastState | null };

/* ------------------------------------------------------------------ casting */

/** A speaker Tidepool plays to itself (UPnP / DLNA), so every app and browser can use it. */
export interface CastDevice {
  id: string;
  name: string;
  kind: 'upnp';
  /** The renderer's UPnP identity, so apps can match what they find themselves. */
  udn: string;
  manufacturer: string;
  model: string;
  host: string;
  /** How songs are sent: auto (original when the speaker plays the format, else MP3 320), original, or mp3. */
  format: 'auto' | 'original' | 'mp3';
  canNext: boolean;
  hasVolume: boolean;
  /** Someone is playing to it right now. */
  busy: { username: string; mine: boolean } | null;
  /** For the icon: an AV receiver, a TV, or any other speaker. */
  icon: 'receiver' | 'tv' | 'speaker';
  /** Tidepool can switch it on and to standby (Denon / Marantz, Yamaha MusicCast, Onkyo / Pioneer). */
  canPowerOff: boolean;
  /** When casting to it stops: leave it on, standby if Tidepool switched it on, or always standby. */
  powerOff: 'never' | 'woken' | 'always';
  /** An admin removed it from the lists (admin view only). */
  hidden: boolean;
  /** Last answered a search (ISO time), or null if it hasn't since it was added. */
  lastSeen: string | null;
}

export type CastPlayState = 'loading' | 'playing' | 'paused' | 'stopped' | 'ended' | 'error';

export interface CastState {
  deviceId: string;
  deviceName: string;
  state: CastPlayState;
  /** Navidrome song ids, in play order. */
  queue: string[];
  index: number;
  songId: string | null;
  position: number;
  duration: number;
  /** 0–100, or null if the speaker has no volume control. */
  volume: number | null;
  error: string | null;
  /** Server time of this snapshot (ms), so clients can run the clock between updates. */
  at: number;
}

/* ------------------------------------------------------------------ smart playlists (Navidrome's rules) */

/** One condition, e.g. { inTheLast: { lastplayed: 30 } } or a nested { any: [...] } group. */
export type SmartRule = { [op: string]: Record<string, unknown> | SmartRule[] };

export interface SmartRules {
  all?: SmartRule[];
  any?: SmartRule[];
  /** Comma-separated fields; a leading "-" sorts that field descending. "random" shuffles. */
  sort?: string;
  order?: 'asc' | 'desc';
  limit?: number;
  limitPercent?: number;
}

export interface SmartPlaylist {
  id: string;
  name: string;
  comment: string;
  public: boolean;
  rules: SmartRules;
  songCount: number;
  duration: number;
  evaluatedAt: string | null;
}

export interface SmartPreview {
  count: number;
  duration: number;
  /** The first 100 songs, as Navidrome's Subsonic API returns them. */
  songs: { id: string; title: string; [k: string]: unknown }[];
}

export interface CastDiscovery {
  found: { location: string; name: string; model: string; manufacturer: string; host: string; added: boolean }[];
  /** Speakers that were new and are now in everyone's Play on list. */
  addedNow?: number;
  /** The networks Tidepool searched address by address ("10.0.10.x"). */
  swept?: string[];
  /** Multicast discovery reached the network (false usually means Docker bridge networking). */
  multicast: boolean;
}

export interface ApiErrorBody {
  error: string;
  message: string;
  details?: unknown;
}

export function imageUrl(ref: ImageRef | null | undefined, size: number): string | null {
  if (!ref) return null;
  // Navidrome art ("nd:<coverArt id>") comes straight from Navidrome through the Subsonic route.
  if (ref.startsWith('nd:')) return `/api/subsonic/getCoverArt?id=${encodeURIComponent(ref.slice(3))}&size=${size}`;
  // Internet radio logos come through Tidepool (they live all over the web).
  if (ref.startsWith('radio:')) return `/api/radio/${encodeURIComponent(ref.slice(6))}/icon`;
  return `/img/${encodeURIComponent(ref)}/${size}`;
}

export function artistNames(artists: ArtistRef[] | undefined, max = 3): string {
  if (!artists || artists.length === 0) return '';
  const names = artists.slice(0, max).map((a) => a.name);
  return names.join(', ');
}

/* ------------------------------------------------------------------ library tools */

export interface LibFolder {
  libraryId: number;
  name: string;
  /** Path as Navidrome sees it, e.g. /music. */
  navidromePath: string;
  /** Matching folder inside the Tidepool container, e.g. /media/Music. */
  folder: string | null;
  detected: boolean;
  songs: number;
  /** Tidepool can create files in the folder (null when no folder is linked). */
  writable: boolean | null;
}

/** Admin → Status: filling missing Navidrome artist pictures from Tidal. */
export interface ArtistPicturesStatus {
  enabled: boolean;
  running: boolean;
  done: number;
  total: number;
  added: number;
  lastRun: string | null;
  message: string | null;
}

export interface LibToolsStatus {
  mounted: boolean;
  mediaDir: string;
  ready: boolean;
  message: string | null;
  folders: LibFolder[];
  candidates: string[];
  autoMerge: boolean;
  autoGenreRules: boolean;
  fillLyrics: boolean;
  /** Days removed files stay in the trash; 0 keeps them until you empty it. */
  trashDays: number;
}

/** The tags Navidrome uses to decide which songs form one album, read from one of its files. */
export interface AlbumIdentity {
  albumArtist: string;
  mbAlbumId: string;
  /** The release date as Navidrome works it out (Picard-style tags put it in DATE). */
  releaseDate: string;
  originalDate: string;
  albumVersion: string;
}

export interface DupAlbum {
  id: string;
  name: string;
  artist: string;
  songCount: number;
  year: number | null;
  quality: string;
  folder: string;
  coverId: string;
  identity?: AlbumIdentity | null;
}

export interface DupGroup {
  key: string;
  libraryId: number;
  libraryName: string;
  name: string;
  artist: string;
  /** same: identical names, almost surely one album split in two. edition: names differ only by an edition note. */
  confidence: 'same' | 'edition';
  albums: DupAlbum[];
  targetId: string;
  /** Plain-words reasons Navidrome shows these as separate albums. */
  reasons: string[];
  /** Albums ticked to merge by default: same name as the one to keep (other editions are left out). */
  include: string[];
}

/** One copy of a song that's in the library more than once. */
export interface DupSongCopy {
  id: string;
  title: string;
  artist: string;
  album: string;
  albumId: string;
  path: string;
  quality: string;
  duration: number;
  size: number;
  track: number;
}

/** The same song (title, artist and length) more than once in one library. */
export interface DupSongGroup {
  key: string;
  libraryId: number;
  libraryName: string;
  title: string;
  artist: string;
  /** Best first: lossless and higher resolution, then the copy on a full album. */
  copies: DupSongCopy[];
  keepId: string;
}

export type MergeActionKind = 'move' | 'replace' | 'remove-duplicate';

export interface MergeAction {
  kind: MergeActionKind;
  songId: string;
  title: string;
  fromAlbum: string;
  /** Why: e.g. "already on the album in better quality". */
  note: string;
  from: string;
  to: string | null;
}

export interface MergePlan {
  key: string;
  target: DupAlbum;
  sources: DupAlbum[];
  /** Album-wide tags every merged song gets. */
  tags: { album: string; albumArtist: string; year: number | null; genres: string[] };
  /** Album-wide tags that differ today, and the one value they all get. */
  fields: { label: string; values: string[]; to: string }[];
  actions: MergeAction[];
  warnings: string[];
  moveFiles: boolean;
  /** Songs whose tags change (including ones already on the album to keep). */
  retagged: number;
  /** Songs on the album afterwards. */
  songsAfter: number;
}

/** The tags Get Info can change, as they are in the file. */
export interface EditableTags {
  title: string;
  artists: string[];
  album: string;
  albumArtists: string[];
  year: number;
  genres: string[];
  track: number;
  trackCount: number;
  disc: number;
  discCount: number;
  composers: string[];
  comment: string;
  bpm: number;
  label: string;
}

/** One song's tags read from its file (Get Info). */
export interface SongTags {
  id: string;
  /** Path inside its library folder. */
  path: string;
  tags: EditableTags | null;
  /** Why the file couldn't be read, when tags is null. */
  error: string | null;
}

/** A change to some songs' tags: each song with only the fields to change. */
export interface TagEdit {
  id: string;
  patch: Partial<EditableTags>;
}

/** What an edit would do, song by song (only songs that would change). */
export interface TagEditPlan {
  songs: { id: string; title: string; path: string; changes: { field: keyof EditableTags; before: unknown; after: unknown }[] }[];
  unchanged: number;
  /** Songs whose files couldn't be found or read. */
  problems: string[];
}

export interface LibOp {
  id: string;
  kind: 'merge' | 'genre' | 'retag' | 'upgrade' | 'undo';
  summary: string;
  status: 'running' | 'done' | 'failed' | 'undone';
  files: number;
  auto: boolean;
  by: string | null;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
  canUndo: boolean;
  /** Changes made together by one "Fix all". */
  batchId: string | null;
  /** For an undo: the change it undid. Undoing an undo redoes the change. */
  undoes: string | null;
  /** Things left alone, like a tag changed by something else since. */
  warnings: string[];
}

/** One file a change touched, for the History details. */
export interface LibOpFile {
  action: 'retag' | 'move' | 'trash';
  path: string;
  to: string | null;
  changes: { field: string; before: unknown; after: unknown }[];
}

export interface GenreRow {
  id: string;
  name: string;
  albums: number;
  songs: number;
}

export interface GenreSuggestion {
  /** Spellings that look like the same genre, most used first. */
  names: string[];
  to: string;
  songs: number;
}

export interface GenreRule {
  from: string;
  to: string;
}

export interface GenreOverview {
  genres: GenreRow[];
  suggestions: GenreSuggestion[];
  rules: GenreRule[];
  albumsWithoutGenre: number;
}

export interface AlbumGenreRow {
  id: string;
  name: string;
  artist: string;
  year: number | null;
  genres: string[];
  coverId: string;
  /** Best guess, from the artist's other albums, Last.fm or MusicBrainz. */
  suggested: string[];
  suggestedFrom: string | null;
}

export interface PartialAlbum {
  albumId: string;
  name: string;
  artist: string;
  have: number;
  total: number;
  tidalId: string | null;
  coverId: string;
  quality: string;
  requested: boolean;
}

/* ---------------------------------------------------------------- backups */

export interface BackupInfo {
  name: string;
  size: number;
  createdAt: string;
  kind: 'nightly' | 'before-restore';
}

export interface BackupsStatus {
  auto: boolean;
  keep: number;
  folder: string;
  backups: BackupInfo[];
  lastError: string | null;
}

/* ---------------------------------------------------------------- household */

/** A Subsonic song as the web player and apps use it (only the fields Tidepool relies on). */
export interface SubsonicSong {
  id: string;
  title: string;
  artist?: string;
  artistId?: string;
  album?: string;
  albumId?: string;
  coverArt?: string;
  duration?: number;
  track?: number;
  year?: number;
  suffix?: string;
  bitRate?: number;
  [key: string]: unknown;
}

export interface FamilyMember {
  id: string;
  name: string;
}

export interface FamilyPlaylist {
  id: string;
  name: string;
  songCount: number;
  createdBy: FamilyMember | null;
  contributors: FamilyMember[];
  createdAt: string;
  updatedAt: string | null;
}

export interface FamilyPlaylistDetail extends FamilyPlaylist {
  songs: (SubsonicSong & { addedBy: FamilyMember | null; addedAt: string | null })[];
}

export interface BlendMix {
  members: FamilyMember[];
  songs: (SubsonicSong & { from: FamilyMember })[];
  generatedAt: string;
}

export interface NowPlayingEntry {
  member: FamilyMember;
  song: SubsonicSong;
  minutesAgo: number;
  player: string | null;
}

/* ---------------------------------------------------------------- radio */

export interface RadioStation {
  id: string;
  name: string;
  homePageUrl: string | null;
  favicon: string | null;
  tags: string[];
  country: string | null;
  codec: string | null;
  bitrate: number | null;
}

export interface RadioSearchResult extends Omit<RadioStation, 'id'> {
  uuid: string;
  streamUrl: string;
}

/* ---------------------------------------------------------------- Tidepool Connect */

export type ConnectKind = 'web' | 'ios' | 'android' | 'mac' | 'upnp';

export interface ConnectState {
  playing: boolean;
  song: SubsonicSong | null;
  positionMs: number;
  durationMs: number;
  /** 0..1 */
  volume: number;
  index: number;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';
  /** Bumped whenever the queue changes, so the queue itself is only sent then. */
  queueVersion: number;
  /** When the device sent this (ms since epoch); the position moves on from here while playing. */
  at: number;
}

export interface ConnectDevice {
  id: string;
  name: string;
  kind: ConnectKind;
  online: boolean;
  state: ConnectState | null;
  queueLength: number;
  lastSeen: string;
}

export type ConnectAction = 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'seek' | 'volume' | 'load' | 'jump';

export interface ConnectCommand {
  id: string;
  /** Device that sent it (or null for the server). */
  from: string | null;
  action: ConnectAction;
  positionMs?: number;
  volume?: number;
  index?: number;
  /** For 'load': the queue to play, where to start and whether to start playing. */
  queue?: SubsonicSong[];
  autoplay?: boolean;
  shuffle?: boolean;
  repeat?: 'off' | 'all' | 'one';
}

/* ---------------------------------------------------------------- equalizer */

export type EqFilterType = 'peak' | 'lowshelf' | 'highshelf';

export interface EqFilter {
  type: EqFilterType;
  /** Hz */
  freq: number;
  /** dB */
  gain: number;
  q: number;
}

export interface EqProfile {
  name: string;
  source: string | null;
  /** dB, usually negative so boosts don't clip. */
  preamp: number;
  filters: EqFilter[];
}

export interface EqSearchResult {
  name: string;
  source: string;
  /** Path inside the AutoEq results folder. */
  path: string;
}

/* ------------------------------------------------------------------ MusicBrainz, genre ideas */

export interface MbReleaseHit {
  id: string;
  title: string;
  artist: string;
  date: string;
  country: string;
  format: string;
  trackCount: number;
  label: string;
  catalogNumber: string;
  status: string;
  disambiguation: string;
  releaseGroupId: string;
  primaryType: string;
  score: number;
}

export interface MbTrack {
  disc: number;
  position: number;
  title: string;
  length: number;
  recordingId: string;
  trackId: string;
  artist: string;
  artistId: string;
}

export interface MbRelease extends MbReleaseHit {
  artistId: string;
  originalDate: string;
  releaseType: string;
  discCount: number;
  tracks: MbTrack[];
  genres: { name: string; count: number }[];
}

export interface MbGenre {
  name: string;
  count: number;
}


export interface MbMatches {
  album: { id: string; name: string; artist: string; songs: number; coverId: string };
  /** The release the files are tagged with now, if any. */
  current: string;
  candidates: MbReleaseHit[];
}

export interface MbPlan {
  album: { id: string; name: string; artist: string };
  release: MbRelease;
  songs: { id: string; title: string; path: string; track: string | null; changes: { field: string; before: unknown; after: unknown }[] }[];
  unchanged: number;
  /** Songs that matched no track of the release: they get the album details only. */
  unmatched: string[];
  problems: string[];
}

export interface GenreIdeas {
  target: { kind: 'album' | 'artist'; id: string; name: string; artist: string };
  albums: { id: string; name: string; genres: string[]; coverId: string }[];
  current: string[];
  suggestions: { name: string; votes: number; sources: string[]; inLibrary: boolean }[];
  libraryGenres: string[];
  errors: string[];
}

/* ---------------------------------------------------------------- diagnostics */

export interface DiagPacketInfo {
  id: string;
  by: string | null;
  platform: string;
  appVersion: string | null;
  device: string | null;
  note: string | null;
  size: number;
  createdAt: string;
}

export interface DiagServerSummary {
  version: string;
  startedAt: string;
  uptimeSec: number;
  debugMode: boolean;
  node: string;
  platform: string;
  memory: { rssMb: number; heapUsedMb: number; heapTotalMb: number; externalMb: number; containerLimitMb: number | null; hostTotalMb: number; hostFreeMb: number };
  cpu: { cores: number; load: number[]; hostUptimeSec: number };
  eventLoop: { lagMs: number; maxLagMs: number };
  logCounts: { warnings: number; errors: number };
  /** Warnings and errors grouped by message, newest first. */
  problems: { level: 'warn' | 'error'; message: string; count: number; last: string; detail: Record<string, unknown> | null }[];
  routes: { route: string; count: number; errors: number; clientErrors: number; avgMs: number; p95Ms: number; maxMs: number }[];
  /** Runs that ended without a clean shutdown (crash, out of memory, container killed). */
  crashes: { startedAt: string; lastAlive: string; version: string; rssMb: number }[];
  moments: { at: string; by: string | null; note: string; where: string | null }[];
  packets: DiagPacketInfo[];
}

/** What an app sends with "Send diagnostics" (every field optional; secrets are stripped on arrival). */
export interface DiagPacket {
  platform: 'web' | 'ios' | 'android' | 'mac';
  appVersion?: string;
  build?: string;
  note?: string;
  device?: Record<string, unknown>;
  /** Recent events, oldest first: errors, failed requests, playback failures, crashes, launches. */
  events?: { at: string; kind: string; message: string; detail?: unknown }[];
  /** Numbers: memory, storage, network, battery, launch counts, crash counts. */
  metrics?: Record<string, unknown>;
  /** Platform crash and hang reports (MetricKit on Apple, ApplicationExitInfo on Android). */
  reports?: unknown[];
  /** Current state: what was playing, casting, connection, settings that matter. */
  state?: Record<string, unknown>;
}
