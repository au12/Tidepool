import { Readable } from 'node:stream';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Ctx } from '../context.js';
import { hmac, safeEqual } from '../lib/crypto.js';
import { TtlCache } from '../lib/cache.js';
import { forbidden, tooMany, UpstreamError } from '../lib/errors.js';
import { hostMatches, http } from '../lib/http.js';

export type PreviewQuality = 'LOW' | 'HIGH' | 'LOSSLESS';

const URL_TTL_SEC = 6 * 3600;
const AUDIO_HOSTS = ['.tidal.com', '.tidalhifi.com'];

interface PlaybackInfo {
  manifestMimeType?: string;
  manifest?: string;
}

/**
 * Previews are full-length streams proxied through Tidepool (so the browser only ever talks to
 * our origin). URLs are short-lived and HMAC-signed per user, so <audio> works without cookies
 * — handy for native apps later — but can't be shared.
 */
export class PreviewService {
  private upstreamCache = new TtlCache<string>(300, 8 * 60_000);
  private active = new Map<string, number>();

  constructor(private ctx: Ctx) {}

  sign(userId: string, trackId: string, quality: PreviewQuality): string {
    const exp = Math.floor(Date.now() / 1000) + URL_TTL_SEC;
    const sig = hmac('preview', `${trackId}|${quality}|${exp}|${userId}`);
    const q = new URLSearchParams({ q: quality, exp: String(exp), u: userId, sig });
    return `/api/preview/play/${encodeURIComponent(trackId)}?${q.toString()}`;
  }

  verify(trackId: string, q: { q?: string; exp?: string; u?: string; sig?: string }): { userId: string; quality: PreviewQuality } {
    const quality = (['LOW', 'HIGH', 'LOSSLESS'] as const).find((x) => x === q.q);
    const exp = Number(q.exp);
    if (!quality || !q.u || !q.sig || !Number.isFinite(exp)) throw forbidden('Invalid preview link.');
    if (exp < Date.now() / 1000) throw forbidden('This preview link has expired.');
    const expected = hmac('preview', `${trackId}|${quality}|${exp}|${q.u}`);
    if (!safeEqual(expected, q.sig)) throw forbidden('Invalid preview link.');
    const user = this.ctx.users.get(q.u);
    if (!user) throw forbidden('Invalid preview link.');
    return { userId: q.u, quality };
  }

  resolveQuality(pref: 'auto' | 'data-saver' | 'high' | 'lossless'): PreviewQuality {
    if (pref === 'data-saver') return 'LOW';
    if (pref === 'high') return 'HIGH';
    if (pref === 'lossless') return 'LOSSLESS';
    return this.ctx.settings.get('previewQuality') as PreviewQuality;
  }

  private allowedAudioHost(u: URL): boolean {
    if (u.protocol !== 'https:' && !(this.ctx.cfg.allowInsecureUpstreams && u.protocol === 'http:')) return false;
    return hostMatches(u.hostname, [...AUDIO_HOSTS, ...this.ctx.cfg.extraAudioHosts]);
  }

  private async upstreamUrl(trackId: string, quality: PreviewQuality): Promise<string> {
    return this.upstreamCache.wrap(`${trackId}:${quality}`, 8 * 60_000, async () => {
      const ladder: PreviewQuality[] = quality === 'LOSSLESS' ? ['LOSSLESS', 'HIGH', 'LOW'] : quality === 'HIGH' ? ['HIGH', 'LOW'] : ['LOW', 'HIGH'];
      for (const q of ladder) {
        try {
          const info = await this.ctx.tidarr.tidal<PlaybackInfo>(`/v1/tracks/${encodeURIComponent(trackId)}/playbackinfo`, {
            audioquality: q,
            playbackmode: 'STREAM',
            assetpresentation: 'FULL',
            immersiveaudio: 'false',
          });
          if (info.manifestMimeType !== 'application/vnd.tidal.bts' || !info.manifest) continue;
          const decoded = JSON.parse(Buffer.from(info.manifest, 'base64').toString('utf8')) as { urls?: string[]; encryptionType?: string };
          if (decoded.encryptionType && decoded.encryptionType !== 'NONE') continue;
          const url = decoded.urls?.[0];
          if (url && this.allowedAudioHost(new URL(url))) return url;
        } catch (err) {
          this.ctx.log.debug({ err, trackId, q }, 'playbackinfo failed');
        }
      }
      // Fall back to tidarr's own signed stream (LAN)
      return await this.ctx.tidarr.signedStreamUrl(trackId);
    });
  }

  async stream(req: FastifyRequest, reply: FastifyReply, trackId: string, quality: PreviewQuality, userId: string): Promise<void> {
    const n = this.active.get(userId) ?? 0;
    // The playing song, the next one loading for gapless, and a skip or two still closing.
    if (n >= 6) throw tooMany('Too many previews at once.');
    this.active.set(userId, n + 1);
    const release = () => {
      const c = (this.active.get(userId) ?? 1) - 1;
      if (c <= 0) this.active.delete(userId);
      else this.active.set(userId, c);
    };
    let released = false;
    const done = () => {
      if (!released) {
        released = true;
        release();
      }
    };
    try {
      let url = await this.upstreamUrl(trackId, quality);
      const range = req.headers.range;
      const ctrl = new AbortController();
      req.raw.on('close', () => ctrl.abort());
      let upstream = await http(url, { headers: range ? { range } : {}, signal: ctrl.signal, service: 'tidal-cdn', timeoutMs: 30_000 });
      if (upstream.status === 403 || upstream.status === 410) {
        // Signed CDN URL expired — refresh once
        this.upstreamCache.delete(`${trackId}:${quality}`);
        url = await this.upstreamUrl(trackId, quality);
        upstream = await http(url, { headers: range ? { range } : {}, signal: ctrl.signal, service: 'tidal-cdn', timeoutMs: 30_000 });
      }
      if (!upstream.ok || !upstream.body) throw new UpstreamError('tidal', upstream.status, 'Preview is unavailable for this track.');
      reply.code(upstream.status);
      for (const h of ['content-type', 'content-length', 'accept-ranges', 'content-range', 'last-modified', 'etag']) {
        const v = upstream.headers.get(h);
        if (v) reply.header(h, v);
      }
      reply.header('cache-control', 'private, max-age=3600');
      const body = Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream);
      body.on('close', done);
      body.on('error', done);
      return reply.send(body);
    } catch (err) {
      done();
      throw err;
    }
  }
}
