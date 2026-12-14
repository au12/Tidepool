import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { requireUser } from '../security/guards.js';
import { parse } from './util.js';

const meta = {
  name: z.string().trim().min(1).max(120),
  comment: z.string().max(500),
  public: z.boolean(),
};

/** Smart playlists: rules Navidrome evaluates for their owner. */
export function registerSmartRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.get('/api/smart-playlists', async (req) => ctx.smart.list(requireUser(req).user));

  app.get<{ Params: { id: string } }>('/api/smart-playlists/:id', async (req) => ctx.smart.get(requireUser(req).user, req.params.id));

  app.post('/api/smart-playlists', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ name: meta.name, comment: meta.comment.optional(), public: meta.public.optional(), rules: z.unknown() }).strict(), req.body);
    return ctx.smart.create(auth.user, body);
  });

  app.put<{ Params: { id: string } }>('/api/smart-playlists/:id', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ name: meta.name, comment: meta.comment, public: meta.public, rules: z.unknown() }).partial().strict(), req.body);
    return ctx.smart.update(auth.user, req.params.id, body);
  });

  app.post('/api/smart-playlists/preview', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ rules: z.unknown() }).strict(), req.body);
    return ctx.smart.preview(auth.user, body.rules);
  });

  app.delete('/api/smart-playlists/preview', async (req) => {
    await ctx.smart.dropPreview(requireUser(req).user.id);
    return { ok: true };
  });
}
