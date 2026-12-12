import type { ResolveResult } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { badRequest } from '../lib/errors.js';
import { hostMatches, httpJson, parseHttpUrl } from '../lib/http.js';

/** Hosts we are willing to hand to song.link. We never fetch these URLs ourselves. */
const MUSIC_HOSTS = [
  'open.spotify.com',
  'spotify.link',
  'play.spotify.com',
  'music.apple.com',
  'geo.music.apple.com',
  'itunes.apple.com',
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'deezer.com',
  'www.deezer.com',
  'deezer.page.link',
  'link.deezer.com',
  'soundcloud.com',
  'on.soundcloud.com',
  'm.soundcloud.com',
  'music.amazon.com',
  'amazon.com',
  'www.amazon.com',
  'pandora.com',
  'www.pandora.com',
  'song.link',
  'album.link',
  'odesli.co',
  'napster.com',
  'audiomack.com',
  'anghami.com',
  'boomplay.com',
];

interface SonglinkResponse {
  entityUniqueId?: string;
  linksByPlatform?: Record<string, { url: string; entityUniqueId: string }>;
  entitiesByUniqueId?: Record<string, { type?: string; title?: string; artistName?: string; apiProvider?: string }>;
}

export function parseTidalUrl(input: string): ResolveResult | null {
  const u = parseHttpUrl(input);
  if (!u || !hostMatches(u.hostname, ['tidal.com', 'listen.tidal.com', 'www.tidal.com', 'link.tidal.com'])) return null;
  const m = /\/(track|album|artist|playlist|mix)\/([\w-]+)/.exec(u.pathname);
  if (!m) return null;
  return { kind: m[1] as 'track' | 'album' | 'artist' | 'playlist' | 'mix', id: m[2]! };
}

export function detectImport(input: string): { source: 'spotify' | 'apple'; url: string; id: string } | null {
  const trimmed = input.trim();
  const spUri = /^spotify:playlist:([A-Za-z0-9]{10,40})$/.exec(trimmed);
  if (spUri) return { source: 'spotify', url: `https://open.spotify.com/playlist/${spUri[1]}`, id: spUri[1]! };
  const u = parseHttpUrl(trimmed);
  if (!u) return null;
  if (u.hostname === 'open.spotify.com') {
    const m = /\/playlist\/([A-Za-z0-9]{10,40})/.exec(u.pathname);
    if (m) return { source: 'spotify', url: `https://open.spotify.com/playlist/${m[1]}`, id: m[1]! };
  }
  if (u.hostname === 'music.apple.com') {
    const m = /^\/([a-z]{2})\/playlist\/([^/]+)\/(pl\.[\w-]{6,80})$/i.exec(u.pathname.replace(/\/+$/, ''));
    if (m) return { source: 'apple', url: `https://music.apple.com/${m[1]!.toLowerCase()}/playlist/${encodeURIComponent(decodeURIComponent(m[2]!))}/${m[3]}`, id: m[3]! };
  }
  return null;
}

export class LinkService {
  constructor(private ctx: Ctx) {}

  async resolve(input: string): Promise<ResolveResult> {
    const text = input.trim();
    if (!text || text.length > 2000) throw badRequest('Paste a link to a song, album, artist or playlist.');

    // Shared text often wraps the URL ("Check this out: https://…")
    const urlMatch = /https?:\/\/[^\s<>"]+/i.exec(text);
    const candidate = urlMatch ? urlMatch[0].replace(/[).,!?]+$/, '') : text;

    const tidal = parseTidalUrl(candidate);
    if (tidal) return tidal;

    const imp = detectImport(candidate);
    if (imp) return { kind: 'import', source: imp.source, url: imp.url };

    const u = parseHttpUrl(candidate);
    if (!u) {
      // Not a link at all: treat as a search
      return { kind: 'search', query: text.slice(0, 200) };
    }
    if (!hostMatches(u.hostname, MUSIC_HOSTS)) throw badRequest('That link isn’t from a music service Tidepool knows.');

    const q = new URLSearchParams({ url: u.toString(), userCountry: (await this.ctx.tidarr.info().catch(() => ({ country: 'US' }))).country });
    let r: SonglinkResponse;
    try {
      r = await httpJson<SonglinkResponse>(`${this.ctx.cfg.songlinkUrl}/links?${q.toString()}`, { service: 'song.link', timeoutMs: 12_000 });
    } catch {
      throw badRequest('Couldn’t look up that link right now. Try searching instead.');
    }
    const tidalLink = r.linksByPlatform?.tidal?.url;
    if (tidalLink) {
      const parsed = parseTidalUrl(tidalLink);
      if (parsed) return parsed;
    }
    const tidalEntity = Object.keys(r.entitiesByUniqueId ?? {}).find((k) => k.startsWith('TIDAL_'));
    if (tidalEntity) {
      const [type, id] = tidalEntity.replace(/^TIDAL_/, '').split('::');
      if (id) return { kind: type === 'ALBUM' ? 'album' : 'track', id };
    }
    const entity = r.entityUniqueId ? r.entitiesByUniqueId?.[r.entityUniqueId] : undefined;
    if (entity?.title) return { kind: 'search', query: `${entity.artistName ?? ''} ${entity.title}`.trim() };
    throw badRequest('Couldn’t find that on Tidal.');
  }
}
