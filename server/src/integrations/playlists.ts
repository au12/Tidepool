import { badRequest, UpstreamError } from '../lib/errors.js';
import { http } from '../lib/http.js';

export interface ExternalTrack {
  title: string;
  artists: string[];
  album?: string | null;
  duration?: number | null; // seconds
  isrc?: string | null;
}

export interface ExternalPlaylist {
  title: string;
  image: string | null;
  tracks: ExternalTrack[];
  note?: string;
}

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

function scriptById(html: string, id: string): string | null {
  const re = new RegExp(`<script[^>]*\\bid=["']${id.replace(/[-:]/g, (c) => `\\${c}`)}["'][^>]*>([\\s\\S]*?)</script>`, 'i');
  return re.exec(html)?.[1] ?? null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/* --------------------------------------------------------------------- Spotify */

interface SpotifyEntity {
  type?: string;
  name?: string;
  title?: string;
  coverArt?: { sources?: { url: string; width?: number }[] };
  images?: { url: string; width?: number }[];
  trackList?: { title: string; subtitle?: string; duration?: number; artists?: { name: string }[] }[];
}

/**
 * Spotify's Feb-2026 Web API rules only expose playlist contents for the signed-in user's own
 * playlists, so we read the public embed page instead (same data the embed widget shows).
 */
export async function fetchSpotifyPlaylist(id: string, base = 'https://open.spotify.com'): Promise<ExternalPlaylist> {
  if (!/^[A-Za-z0-9]{10,40}$/.test(id)) throw badRequest('That doesn’t look like a Spotify playlist link.');
  const res = await http(`${base}/embed/playlist/${id}`, {
    headers: { 'user-agent': BROWSER_UA, accept: 'text/html', 'accept-language': 'en-US,en;q=0.9' },
    service: 'spotify',
    timeoutMs: 15_000,
    retries: 2,
  });
  if (res.status === 404) throw badRequest('Spotify says that playlist doesn’t exist (or it’s private).');
  if (!res.ok) throw new UpstreamError('spotify', res.status, `Spotify returned ${res.status}.`);
  const html = await res.text();
  return parseSpotifyEmbed(html);
}

export function parseSpotifyEmbed(html: string): ExternalPlaylist {
  let entity: SpotifyEntity | undefined;
  const next = scriptById(html, '__NEXT_DATA__');
  if (next) {
    try {
      entity = JSON.parse(next).props?.pageProps?.state?.data?.entity;
    } catch {
      entity = undefined;
    }
  }
  for (const id of ['resource', 'initial-state']) {
    if (entity) break;
    const raw = scriptById(html, id);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(Buffer.from(raw.trim(), 'base64').toString('utf8'));
      entity = parsed?.data?.entity ?? parsed;
    } catch {
      entity = undefined;
    }
  }
  if (!entity?.trackList) throw new UpstreamError('spotify', 502, 'Couldn’t read that Spotify playlist. Is it public?');
  const imgs = entity.coverArt?.sources ?? entity.images ?? [];
  const image = [...imgs].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url ?? null;
  const tracks: ExternalTrack[] = entity.trackList.map((t) => ({
    title: t.title,
    artists: t.artists?.length ? t.artists.map((a) => a.name) : (t.subtitle ?? '').split(/,\s*|\s+&\s+/).filter(Boolean),
    duration: t.duration ? Math.round(t.duration / 1000) : null,
    isrc: null,
  }));
  return {
    title: entity.name ?? entity.title ?? 'Spotify playlist',
    image,
    tracks,
    note: tracks.length >= 100 ? 'Spotify only shares the first 100 songs of a playlist this way.' : undefined,
  };
}

/* --------------------------------------------------------------------- Apple Music */

interface AppleCandidate {
  title: string;
  artist: string;
  duration: number | null;
}

/** Walk any JSON value collecting song-like objects; returns the biggest coherent list. */
function collectSongs(node: unknown, out: AppleCandidate[][]): void {
  if (Array.isArray(node)) {
    const songs = node
      .map((x) => {
        if (!x || typeof x !== 'object') return null;
        const o = x as Record<string, unknown>;
        const attrs = (o.attributes as Record<string, unknown> | undefined) ?? o;
        const title = (attrs.title ?? attrs.name) as string | undefined;
        const artist = (attrs.artistName ?? (attrs.subtitleLinks as { title?: string }[] | undefined)?.[0]?.title) as string | undefined;
        const dur = (attrs.durationInMillis ?? attrs.duration) as number | undefined;
        if (typeof title === 'string' && typeof artist === 'string') return { title, artist, duration: typeof dur === 'number' ? Math.round(dur > 10_000 ? dur / 1000 : dur) : null };
        return null;
      })
      .filter((x): x is AppleCandidate => !!x);
    if (songs.length >= 2) out.push(songs);
    for (const x of node) collectSongs(x, out);
  } else if (node && typeof node === 'object') {
    for (const v of Object.values(node as Record<string, unknown>)) collectSongs(v, out);
  }
}

function isoDurationToSec(d: string | undefined): number | null {
  if (!d) return null;
  const m = /^P(?:T)?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(d);
  if (!m) return null;
  return Math.round((Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)));
}

/** Best-effort parse of a public music.apple.com playlist page (no Apple developer account needed). */
export async function fetchApplePlaylist(url: string): Promise<ExternalPlaylist> {
  const res = await http(url, {
    headers: { 'user-agent': BROWSER_UA, accept: 'text/html', 'accept-language': 'en-US,en;q=0.9' },
    service: 'apple-music',
    timeoutMs: 15_000,
    retries: 2,
  });
  if (res.status === 404) throw badRequest('Apple Music says that playlist doesn’t exist (or it’s private).');
  if (!res.ok) throw new UpstreamError('apple-music', res.status, `Apple Music returned ${res.status}.`);
  return parseApplePage(await res.text());
}

export function parseApplePage(html: string): ExternalPlaylist {
  let title = 'Apple Music playlist';
  let image: string | null = null;
  const og = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html);
  if (og) title = decodeEntities(og[1]!).replace(/\s+on Apple Music$/i, '').trim() || title;
  const ogImg = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html);
  if (ogImg) image = decodeEntities(ogImg[1]!);

  // 1) The app's serialized server data (richest: title, artist and duration per song)
  const serialized = scriptById(html, 'serialized-server-data');
  if (serialized) {
    try {
      const lists: AppleCandidate[][] = [];
      collectSongs(JSON.parse(serialized), lists);
      const best = lists.sort((a, b) => b.length - a.length)[0];
      if (best?.length) {
        return { title, image, tracks: best.map((s) => ({ title: s.title, artists: [s.artist], duration: s.duration })) };
      }
    } catch {
      /* try JSON-LD */
    }
  }

  // 2) schema.org JSON-LD
  const ldRe = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (let m = ldRe.exec(html); m; m = ldRe.exec(html)) {
    try {
      const ld = JSON.parse(m[1]!);
      const pl = Array.isArray(ld) ? ld.find((x) => x['@type'] === 'MusicPlaylist') : ld;
      if (pl?.['@type'] !== 'MusicPlaylist' || !Array.isArray(pl.track)) continue;
      if (pl.name) title = pl.name;
      const tracks: ExternalTrack[] = pl.track.map((t: { name: string; duration?: string; byArtist?: { name: string } | { name: string }[] }) => ({
        title: t.name,
        artists: t.byArtist ? (Array.isArray(t.byArtist) ? t.byArtist.map((a) => a.name) : [t.byArtist.name]) : [],
        duration: isoDurationToSec(t.duration),
      }));
      if (tracks.length) return { title, image, tracks };
    } catch {
      /* keep looking */
    }
  }
  throw new UpstreamError('apple-music', 502, 'Couldn’t read that Apple Music playlist. Is it public?');
}
