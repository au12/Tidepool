import { mkdirSync } from 'node:fs';
import path from 'node:path';

declare const __TIDEPOOL_VERSION__: string;

export const VERSION: string = typeof __TIDEPOOL_VERSION__ !== 'undefined' ? __TIDEPOOL_VERSION__ : 'dev';

function str(name: string, fallback = ''): string {
  const v = process.env[name];
  return v === undefined || v.trim() === '' ? fallback : v.trim();
}

function int(name: string, fallback: number): number {
  const v = Number.parseInt(str(name), 10);
  return Number.isFinite(v) ? v : fallback;
}

function list(name: string, fallback: string[]): string[] {
  const v = str(name);
  if (!v) return fallback;
  return v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function trimSlash(u: string): string {
  return u.replace(/\/+$/, '');
}

const DEFAULT_ADMIN_CIDRS = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '127.0.0.0/8',
  '::1/128',
  'fc00::/7',
];

export interface StaticConfig {
  env: 'production' | 'development' | 'test';
  port: number;
  host: string;
  configDir: string;
  /** Where the music folders are mounted (for library tools). */
  mediaDir: string;
  dbPath: string;
  cacheDir: string;
  webDir: string;
  logLevel: string;
  trustProxy: string[];
  tz: string;
  /**
   * Old-style environment variables for settings that now live in Admin → Settings.
   * They are copied into the database once (when the setting has never been saved) and
   * ignored after that, so existing installs keep working after an upgrade.
   */
  legacyEnv: Record<string, string>;
  /** Break-glass overrides that win over the database (only ADMIN_CIDRS, for lockouts). */
  lockedOverrides: Record<string, string>;
  /** Dev/test knobs (not shown in the UI). */
  tidalResourcesUrl: string;
  extraAudioHosts: string[];
  songlinkUrl: string;
  spotifyApiUrl: string;
  spotifyAccountsUrl: string;
  spotifyWebUrl: string;
  discogsApiUrl: string;
  listenbrainzApiUrl: string;
  lastfmApiUrl: string;
  tidalOpenApiUrl: string;
  tidalAuthUrl: string;
  appleMusicHost: string;
  allowInsecureUpstreams: boolean;
  defaultAdminCidrs: string[];
}

/**
 * Environment variables from before settings moved into the app. Each one is imported into
 * Admin → Settings on the first start that sees it, then ignored. tidarrUrl / tidarrApiKey seed
 * the first download engine (see services/tidarrs.ts).
 */
export const LEGACY_SETTING_ENV: Record<string, string> = {
  publicUrl: 'PUBLIC_URL',
  tidarrUrl: 'TIDARR_URL',
  tidarrApiKey: 'TIDARR_API_KEY',
  navidromeUrl: 'NAVIDROME_URL',
  navidromePublicUrl: 'NAVIDROME_PUBLIC_URL',
  listenUrlTemplate: 'NAVIDROME_LISTEN_URL_TEMPLATE',
  navidromeServiceUser: 'NAVIDROME_SERVICE_USER',
  navidromeServicePassword: 'NAVIDROME_SERVICE_PASSWORD',
  triggerScan: 'NAVIDROME_TRIGGER_SCAN',
  previewQuality: 'PREVIEW_QUALITY',
  memberMaxTracks: 'MEMBER_MAX_TRACKS',
  memberDailyRequests: 'MEMBER_DAILY_REQUESTS',
  memberArtistNeedsApproval: 'MEMBER_ARTIST_NEEDS_APPROVAL',
  spotifyClientId: 'SPOTIFY_CLIENT_ID',
  spotifyClientSecret: 'SPOTIFY_CLIENT_SECRET',
  lastfmApiKey: 'LASTFM_API_KEY',
  tidalClientId: 'TIDAL_CLIENT_ID',
  tidalClientSecret: 'TIDAL_CLIENT_SECRET',
  discogsUserAgent: 'DISCOGS_USER_AGENT',
};

export function loadConfig(): StaticConfig {
  const nodeEnv = str('NODE_ENV', 'production');
  const env: StaticConfig['env'] = nodeEnv === 'development' ? 'development' : nodeEnv === 'test' ? 'test' : 'production';
  const configDir = path.resolve(str('CONFIG_DIR', env === 'production' ? '/config' : './data'));
  mkdirSync(configDir, { recursive: true, mode: 0o750 });
  const cacheDir = path.join(configDir, 'cache');
  mkdirSync(cacheDir, { recursive: true, mode: 0o750 });

  const legacyEnv: Record<string, string> = {};
  for (const [key, envName] of Object.entries(LEGACY_SETTING_ENV)) {
    const v = str(envName);
    if (v) legacyEnv[key] = key.endsWith('Url') ? trimSlash(v) : v;
  }
  // ADMIN_CIDRS stays an env override on purpose: it is how you get back in after a network
  // change locks you out of Admin → Settings.
  const lockedOverrides: Record<string, string> = {};
  if (str('ADMIN_CIDRS')) lockedOverrides.adminCidrs = str('ADMIN_CIDRS');

  return {
    env,
    port: int('PORT', 8433),
    host: str('HOST', '0.0.0.0'),
    configDir,
    mediaDir: path.resolve(str('MEDIA_DIR', env === 'production' ? '/media' : './media')),
    dbPath: path.join(configDir, 'tidepool.db'),
    cacheDir,
    webDir: path.resolve(str('WEB_DIR', env === 'production' ? '/app/web' : '../web/dist')),
    logLevel: str('LOG_LEVEL', env === 'development' ? 'debug' : 'info'),
    trustProxy: list('TRUST_PROXY', ['loopback', 'linklocal', 'uniquelocal']),
    tz: str('TZ', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
    legacyEnv,
    lockedOverrides,
    tidalResourcesUrl: trimSlash(str('TIDAL_RESOURCES_URL', 'https://resources.tidal.com')),
    extraAudioHosts: list('EXTRA_AUDIO_HOSTS', []),
    songlinkUrl: trimSlash(str('SONGLINK_URL', 'https://api.song.link/v1-alpha.1')),
    spotifyApiUrl: trimSlash(str('SPOTIFY_API_URL', 'https://api.spotify.com/v1')),
    spotifyAccountsUrl: trimSlash(str('SPOTIFY_ACCOUNTS_URL', 'https://accounts.spotify.com')),
    spotifyWebUrl: trimSlash(str('SPOTIFY_WEB_URL', 'https://open.spotify.com')),
    discogsApiUrl: trimSlash(str('DISCOGS_API_URL', 'https://api.discogs.com')),
    listenbrainzApiUrl: trimSlash(str('LISTENBRAINZ_API_URL', 'https://api.listenbrainz.org')),
    lastfmApiUrl: trimSlash(str('LASTFM_API_URL', 'https://ws.audioscrobbler.com/2.0')),
    tidalOpenApiUrl: trimSlash(str('TIDAL_OPENAPI_URL', 'https://openapi.tidal.com/v2')),
    tidalAuthUrl: trimSlash(str('TIDAL_AUTH_URL', 'https://auth.tidal.com/v1/oauth2')),
    appleMusicHost: str('APPLE_MUSIC_HOST', 'music.apple.com'),
    allowInsecureUpstreams: str('ALLOW_INSECURE_UPSTREAMS') === 'true',
    defaultAdminCidrs: DEFAULT_ADMIN_CIDRS,
  };
}
