import type { RadioSearchResult, RadioStation } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import type { NdCreds } from '../integrations/navidrome.js';
import { http, httpJson, USER_AGENT } from '../lib/http.js';
import { badRequest, notFound, unavailable } from '../lib/errors.js';
import type { UserRow } from '../security/sessions.js';
import { lookup } from 'node:dns/promises';
import { ipInCidrs, parseCidrList } from '../lib/ip.js';

const PRIVATE = parseCidrList(['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16', '100.64.0.0/10', '0.0.0.0/8', '::1/128', 'fc00::/7', 'fe80::/10']);

/** Whether a URL points inside the home network (or at this machine). */
async function isPrivateUrl(url: string): Promise<boolean> {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
    const addrs = await lookup(host, { all: true });
    return addrs.some((a) => ipInCidrs(a.address, PRIVATE));
  } catch {
    return false;
  }
}

/** Audio types a radio stream may come back as; anything else isn't relayed. */
const AUDIO_TYPE = /^(audio\/|application\/ogg|application\/octet-stream|video\/mp2t)/i;

interface NdStation {
  id: string;
  name: string;
  streamUrl: string;
  homePageUrl?: string;
}

interface RbStation {
  stationuuid: string;
  name: string;
  url_resolved?: string;
  url: string;
  homepage?: string;
  favicon?: string;
  tags?: string;
  country?: string;
  codec?: string;
  bitrate?: number;
  votes?: number;
}

const RADIO_BROWSER = 'https://all.api.radio-browser.info';

/** Pull the first stream address out of a .pls / .m3u playlist. */
export function firstStreamFromPlaylist(text: string): string | null {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const pls = /^File\d+=(.+)$/i.exec(line);
    const url = pls ? pls[1]!.trim() : line;
    if (/^https?:\/\//i.test(url)) return url;
  }
  return null;
}

/** Parse "StreamTitle='Artist - Song';" from an ICY metadata block. */
export function parseIcyTitle(block: string): string | null {
  const m = /StreamTitle='(.*?)';/s.exec(block);
  const t = m?.[1]?.trim();
  return t ? t : null;
}

/**
 * Internet radio. Stations live in Navidrome (so every Subsonic app sees them too); Tidepool
 * finds new ones through radio-browser.info and plays them through its own server, because
 * most stations are plain http and wouldn't play on an https page or in the apps otherwise.
 * Only stations saved in Navidrome can be played, so this can't be used to fetch other URLs.
 */
export class RadioService {
  constructor(private ctx: Ctx) {}

  private creds(user: UserRow): NdCreds {
    const c = this.ctx.users.creds(user) ?? this.ctx.users.serviceCreds('read');
    if (!c) throw unavailable('Navidrome isn’t connected yet.');
    return c;
  }

  private service(): NdCreds {
    const c = this.ctx.users.serviceCreds('admin');
    if (!c) throw unavailable('Adding stations needs the Navidrome service account (Admin → Settings).');
    return c;
  }

  private async raw(user: UserRow): Promise<NdStation[]> {
    const r = await this.ctx.navidrome.call<{ internetRadioStations?: { internetRadioStation?: NdStation[] } }>(this.creds(user), 'getInternetRadioStations');
    return r.internetRadioStations?.internetRadioStation ?? [];
  }

  private meta(): Record<string, { favicon?: string; tags?: string; country?: string; codec?: string; bitrate?: number }> {
    return this.ctx.kv.get('radio:meta') ?? {};
  }

  async list(user: UserRow): Promise<RadioStation[]> {
    const meta = this.meta();
    return (await this.raw(user)).map((s) => {
      const m = meta[s.streamUrl] ?? {};
      return {
        id: s.id,
        name: s.name,
        homePageUrl: s.homePageUrl ?? null,
        favicon: m.favicon ?? null,
        tags: m.tags ? m.tags.split(',').filter(Boolean).slice(0, 4) : [],
        country: m.country ?? null,
        codec: m.codec ?? null,
        bitrate: m.bitrate ?? null,
      };
    });
  }

  async search(q: string, tag?: string): Promise<RadioSearchResult[]> {
    const query = q.trim();
    if (!query && !tag) return [];
    const params = new URLSearchParams({ limit: '30', hidebroken: 'true', order: 'votes', reverse: 'true' });
    if (query) params.set('name', query);
    if (tag) params.set('tag', tag);
    const key = `radio:search:${params}`;
    const cached = this.ctx.kv.get<RadioSearchResult[]>(key);
    if (cached) return cached;
    const rows = await httpJson<RbStation[]>(`${RADIO_BROWSER}/json/stations/search?${params}`, { service: 'radio-browser', timeoutMs: 10_000, retries: 1 });
    const out = rows.map((r) => ({
      uuid: r.stationuuid,
      name: r.name.trim(),
      streamUrl: r.url_resolved || r.url,
      homePageUrl: r.homepage || null,
      favicon: r.favicon || null,
      tags: (r.tags ?? '').split(',').filter(Boolean).slice(0, 4),
      country: r.country || null,
      codec: r.codec || null,
      bitrate: r.bitrate || null,
    }));
    this.ctx.kv.set(key, out, 3600_000);
    for (const r of out) if (r.favicon) this.ctx.kv.set(`radio:icon-url:${r.uuid}`, r.favicon, 24 * 3600_000);
    return out;
  }

  async add(user: UserRow, input: { name: string; streamUrl: string; homePageUrl?: string | null; favicon?: string | null; tags?: string[]; country?: string | null; codec?: string | null; bitrate?: number | null }): Promise<void> {
    if (!/^https?:\/\/\S+$/i.test(input.streamUrl)) throw badRequest('The stream address must be an http(s) URL.');
    // Tidepool relays the stream, so only admins may point it at the home network.
    if (!user.is_admin && (await isPrivateUrl(input.streamUrl))) throw badRequest('Only an admin can add a station on your home network.');
    await this.ctx.navidrome.call(this.service(), 'createInternetRadioStation', {
      name: input.name.slice(0, 100),
      streamUrl: input.streamUrl,
      homepageUrl: input.homePageUrl ?? undefined,
    });
    const meta = this.meta();
    meta[input.streamUrl] = { favicon: input.favicon ?? undefined, tags: input.tags?.join(','), country: input.country ?? undefined, codec: input.codec ?? undefined, bitrate: input.bitrate ?? undefined };
    this.ctx.kv.set('radio:meta', meta);
  }

  /**
   * Station logos come from all over the web, which the page's security policy blocks, so they're
   * fetched here. Only logos Tidepool already knows about (a saved station or a recent search result).
   */
  async icon(user: UserRow, key: string): Promise<{ body: Buffer; type: string } | null> {
    const cacheKey = `radio:icon:${key}`;
    const cached = this.ctx.kv.get<{ b: string; t: string } | null>(cacheKey);
    if (cached !== undefined) return cached ? { body: Buffer.from(cached.b, 'base64'), type: cached.t } : null;
    let url = this.ctx.kv.get<string>(`radio:icon-url:${key}`) ?? null;
    if (!url) {
      const s = (await this.raw(user)).find((x) => x.id === key);
      url = s ? (this.meta()[s.streamUrl]?.favicon ?? null) : null;
    }
    let out: { body: Buffer; type: string } | null = null;
    if (url && /^https?:\/\//i.test(url) && !(await isPrivateUrl(url))) {
      try {
        const res = await http(url, { service: 'radio-icon', timeoutMs: 6000 });
        const type = res.headers.get('content-type') ?? '';
        const body = Buffer.from(await res.arrayBuffer());
        if (res.ok && /^image\/(png|jpe?g|gif|webp|x-icon|vnd\.microsoft\.icon)/i.test(type) && body.length < 300_000) out = { body, type };
      } catch {
        /* no logo */
      }
    }
    this.ctx.kv.set(cacheKey, out ? { b: out.body.toString('base64'), t: out.type } : null, 7 * 24 * 3600_000);
    return out;
  }

  async remove(id: string): Promise<void> {
    await this.ctx.navidrome.call(this.service(), 'deleteInternetRadioStation', { id });
  }

  private async station(user: UserRow, id: string): Promise<NdStation> {
    const s = (await this.raw(user)).find((x) => x.id === id);
    if (!s) throw notFound('That station is gone.');
    return s;
  }

  /** Follows .pls/.m3u playlists to the actual stream. */
  private async resolve(url: string, signal: AbortSignal): Promise<Response> {
    let target = url;
    for (let hop = 0; hop < 3; hop++) {
      const res = await fetch(target, { headers: { 'user-agent': USER_AGENT, 'icy-metadata': '0' }, signal, redirect: 'follow' });
      const type = (res.headers.get('content-type') ?? '').toLowerCase();
      const looksPlaylist = /mpegurl|scpls|x-scpls|audio\/x-mpegurl|text\/plain/.test(type) || /\.(m3u8?|pls)(\?|$)/i.test(target);
      if (looksPlaylist && !type.startsWith('audio/mpeg') && !type.startsWith('audio/aac')) {
        const text = (await res.text()).slice(0, 20_000);
        // HLS (#EXTM3U with #EXT-X) can't be piped as one stream.
        if (/#EXT-X-/.test(text)) throw badRequest('This station uses HLS, which Tidepool can’t relay yet.');
        const next = firstStreamFromPlaylist(text);
        if (!next) throw badRequest('Couldn’t find a stream in this station’s playlist.');
        target = next;
        continue;
      }
      return res;
    }
    throw badRequest('This station’s address keeps redirecting.');
  }

  async open(user: UserRow, id: string, signal: AbortSignal): Promise<Response> {
    const s = await this.station(user, id);
    const res = await this.resolve(s.streamUrl, signal);
    if (!res.ok || !res.body) throw unavailable(`The station didn’t answer (${res.status}).`);
    const type = res.headers.get('content-type') ?? 'application/octet-stream';
    if (!AUDIO_TYPE.test(type)) {
      await res.body.cancel().catch(() => {});
      throw badRequest('That station didn’t send audio.');
    }
    return res;
  }

  /** What's on now, from the stream's ICY metadata (cached briefly). */
  async nowOn(user: UserRow, id: string): Promise<{ title: string | null }> {
    const key = `radio:now:${id}`;
    const cached = this.ctx.kv.get<{ title: string | null }>(key);
    if (cached) return cached;
    const s = await this.station(user, id);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    let title: string | null = null;
    try {
      let url = s.streamUrl;
      if (/\.(m3u8?|pls)(\?|$)/i.test(url)) {
        const t = await (await http(url, { service: 'radio', timeoutMs: 6000 })).text();
        url = firstStreamFromPlaylist(t) ?? url;
      }
      const res = await fetch(url, { headers: { 'user-agent': USER_AGENT, 'icy-metadata': '1' }, signal: ctrl.signal });
      const metaint = Number(res.headers.get('icy-metaint'));
      if (res.body && metaint > 0 && metaint < 1_000_000) {
        const reader = res.body.getReader();
        let buf = new Uint8Array(0);
        while (buf.length < metaint + 1 + 4080) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          const next = new Uint8Array(buf.length + value.length);
          next.set(buf);
          next.set(value, buf.length);
          buf = next;
          if (buf.length > metaint) {
            const len = buf[metaint]! * 16;
            if (buf.length >= metaint + 1 + len) {
              title = parseIcyTitle(new TextDecoder('utf-8').decode(buf.subarray(metaint + 1, metaint + 1 + len)));
              break;
            }
          }
        }
        await reader.cancel().catch(() => {});
      } else {
        await res.body?.cancel().catch(() => {});
      }
    } catch {
      /* no metadata */
    } finally {
      clearTimeout(timer);
      ctrl.abort();
    }
    const out = { title };
    this.ctx.kv.set(key, out, 20_000);
    return out;
  }
}
