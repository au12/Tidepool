import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { requireUser } from '../security/guards.js';
import { badRequest } from '../lib/errors.js';
import { parse } from './util.js';

const idParam = z.object({ id: z.string().regex(/^[\w-]{1,64}$/) });
const numericId = z.object({ id: z.string().regex(/^\d{1,15}$/) });

export function registerCatalogRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.get('/api/search', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    requireUser(req);
    const { q } = parse(z.object({ q: z.string().trim().min(1).max(200) }), req.query);
    return ctx.catalog.search(q);
  });

  app.get('/api/album/:id', async (req) => {
    requireUser(req);
    const { id } = parse(numericId, req.params);
    return ctx.catalog.album(id);
  });

  app.get('/api/artist/:id', async (req) => {
    const auth = requireUser(req);
    const { id } = parse(numericId, req.params);
    return ctx.catalog.artist(auth.user, id);
  });

  app.get('/api/playlist/:id', async (req) => {
    const auth = requireUser(req);
    const { id } = parse(idParam, req.params);
    return ctx.catalog.playlist(auth.user, id);
  });

  app.get('/api/mix/:id', async (req) => {
    requireUser(req);
    const { id } = parse(idParam, req.params);
    return ctx.catalog.mix(id);
  });

  app.get('/api/track/:id', async (req) => {
    requireUser(req);
    const { id } = parse(numericId, req.params);
    return ctx.catalog.track(id);
  });

  app.get('/api/track/:id/radio', async (req) => {
    requireUser(req);
    const { id } = parse(numericId, req.params);
    const t = await ctx.tidal.track(id);
    return ctx.catalog.tracks(await ctx.tidal.trackRadio(id, t.mixId));
  });

  app.get('/api/browse', async (req) => {
    requireUser(req);
    const { path } = parse(z.object({ path: z.string().regex(/^[\w-]{1,80}$/).default('explore') }), req.query);
    return ctx.catalog.browse(path);
  });

  app.get('/api/browse/more', async (req) => {
    requireUser(req);
    const { path } = parse(z.object({ path: z.string().min(1).max(300) }), req.query);
    if (!/^[\w/?=&.-]+$/.test(path) || path.includes('..')) throw badRequest('Bad path.');
    return ctx.catalog.more(path);
  });
}
