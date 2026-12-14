import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { requireUser } from '../security/guards.js';
import { parse } from './util.js';

export function registerDiscoverRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.get('/api/foryou', async (req) => {
    const auth = requireUser(req);
    return ctx.discovery.forYou(auth.user);
  });

  app.post('/api/foryou/refresh', { config: { rateLimit: { max: 4, timeWindow: '10 minutes' } } }, async (req) => {
    const auth = requireUser(req);
    void ctx.discovery.generate(auth.user).catch(() => {});
    return { ok: true };
  });

  app.get('/api/deck', async (req) => {
    const auth = requireUser(req);
    const q = parse(
      z.object({
        source: z.string().regex(/^(foryou|new|radio:(track|artist):\d{1,15}|mix:[\w-]{1,64}|playlist:[\w-]{1,64})$/).default('foryou'),
        cursor: z.coerce.number().int().min(0).max(5000).default(0),
      }),
      req.query,
    );
    return ctx.discovery.deck(auth.user, q.source, q.cursor);
  });

  app.post('/api/feedback', { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } }, async (req) => {
    const auth = requireUser(req);
    const body = parse(
      z.object({ trackId: z.string().regex(/^\d{1,15}$/), verdict: z.enum(['love', 'skip', 'unlove']), source: z.string().max(40).optional() }).strict(),
      req.body,
    );
    return ctx.discovery.feedback(auth.user, body);
  });

  app.get('/api/saved', async (req) => ctx.discovery.saved(requireUser(req).user));

  app.get('/api/releases', async (req) => {
    const auth = requireUser(req);
    return ctx.discovery.releasesFor(auth.user, []);
  });

  app.get('/api/follows', async (req) => ctx.follows.list(requireUser(req).user.id));

  app.post('/api/follows', async (req) => {
    const auth = requireUser(req);
    const body = parse(
      z.object({ artistId: z.string().regex(/^\d{1,15}$/), autoGrab: z.boolean().default(false), grabTypes: z.enum(['albums', 'albums_eps', 'all']).optional(), keepComplete: z.boolean().optional() }).strict(),
      req.body,
    );
    const f = await ctx.follows.follow(auth.user, body.artistId, body.autoGrab);
    if (body.grabTypes !== undefined || body.keepComplete !== undefined) return ctx.follows.update(auth.user, body.artistId, body);
    return f;
  });

  app.patch<{ Params: { id: string } }>('/api/follows/:id', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ autoGrab: z.boolean().optional(), grabTypes: z.enum(['albums', 'albums_eps', 'all']).optional(), keepComplete: z.boolean().optional() }).strict(), req.body);
    return ctx.follows.update(auth.user, req.params.id, body);
  });

  app.delete<{ Params: { id: string } }>('/api/follows/:id', async (req) => {
    ctx.follows.unfollow(requireUser(req).user, req.params.id);
    return { ok: true };
  });

  app.post('/api/resolve', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    requireUser(req);
    const body = parse(z.object({ url: z.string().min(1).max(2000) }).strict(), req.body);
    return ctx.links.resolve(body.url);
  });
}
