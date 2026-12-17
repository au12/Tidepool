import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { requireUser } from '../security/guards.js';
import { parse } from './util.js';

export function registerMediaRoutes(app: FastifyInstance, ctx: Ctx): void {
  /** Signed, per-user preview URL. The <audio> element then plays it without cookies. */
  app.get('/api/preview/sign/:id', { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } }, async (req) => {
    const auth = requireUser(req);
    const { id } = parse(z.object({ id: z.string().regex(/^\d{1,15}$/) }), req.params);
    const prefs = ctx.users.prefs(auth.user);
    const quality = ctx.preview.resolveQuality(prefs.previewQuality);
    return { url: ctx.preview.sign(auth.user.id, id, quality), quality };
  });

  /**
   * Signed preview URLs for a whole list at once (an album, search results), so the apps can queue
   * previews and play them one after another without a request per song.
   */
  app.get('/api/preview/sign', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const auth = requireUser(req);
    const { ids } = parse(z.object({ ids: z.string().regex(/^\d{1,15}(,\d{1,15}){0,199}$/) }), req.query);
    const prefs = ctx.users.prefs(auth.user);
    const quality = ctx.preview.resolveQuality(prefs.previewQuality);
    const urls: Record<string, string> = {};
    for (const id of new Set(ids.split(','))) urls[id] = ctx.preview.sign(auth.user.id, id, quality);
    return { urls, quality };
  });

  app.get('/api/preview/play/:id', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { id } = parse(z.object({ id: z.string().regex(/^\d{1,15}$/) }), req.params);
    const q = req.query as { q?: string; exp?: string; u?: string; sig?: string };
    // Signed-in browsers can stream directly (keeps iOS's tap-to-play gesture intact);
    // everything else (native apps, shared links) needs a signed URL.
    if (!q.sig && req.auth?.via === 'cookie') {
      const quality = ctx.preview.resolveQuality(ctx.users.prefs(req.auth.user).previewQuality);
      return ctx.preview.stream(req, reply, id, quality, req.auth.user.id);
    }
    const { userId, quality } = ctx.preview.verify(id, q);
    return ctx.preview.stream(req, reply, id, quality, userId);
  });

  app.get('/img/:ref/:size', { config: { rateLimit: { max: 3000, timeWindow: '1 minute' } } }, async (req, reply) => {
    requireUser(req);
    const { ref, size } = parse(z.object({ ref: z.string().min(8).max(1200), size: z.coerce.number().int().min(40).max(1280) }), req.params);
    const img = await ctx.images.get(ref, size);
    reply.header('content-type', img.type);
    reply.header('cache-control', 'private, max-age=31536000, immutable');
    reply.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    return reply.send(img.body);
  });
}
