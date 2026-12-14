import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { requireAdmin, requireUser } from '../security/guards.js';
import { parse } from './util.js';

export function registerRadioRoutes(app: FastifyInstance, ctx: Ctx): void {
  const r = ctx.radio;

  app.get('/api/radio', async (req) => {
    const auth = requireUser(req);
    return r.list(auth.user);
  });

  app.get<{ Querystring: { q?: string; tag?: string } }>('/api/radio/search', async (req) => {
    requireUser(req);
    return r.search(String(req.query.q ?? '').slice(0, 100), req.query.tag ? String(req.query.tag).slice(0, 50) : undefined);
  });

  app.post('/api/radio', async (req) => {
    const auth = requireUser(req);
    const body = parse(
      z
        .object({
          name: z.string().trim().min(1).max(100),
          streamUrl: z.string().trim().max(1000),
          homePageUrl: z.string().trim().max(1000).nullable().optional(),
          favicon: z.string().trim().max(1000).nullable().optional(),
          tags: z.array(z.string().max(50)).max(10).optional(),
          country: z.string().max(80).nullable().optional(),
          codec: z.string().max(20).nullable().optional(),
          bitrate: z.number().int().min(0).max(10000).nullable().optional(),
        })
        .strict(),
      req.body,
    );
    await r.add(auth.user, body);
    return r.list(auth.user);
  });

  app.delete<{ Params: { id: string } }>('/api/radio/:id', async (req) => {
    const auth = requireAdmin(req);
    await r.remove(req.params.id);
    return r.list(auth.user);
  });

  app.get<{ Params: { id: string } }>('/api/radio/:id/icon', async (req, reply) => {
    const auth = requireUser(req);
    const icon = await r.icon(auth.user, req.params.id.slice(0, 100));
    if (!icon) return reply.code(404).send();
    return reply.header('content-type', icon.type).header('cache-control', 'private, max-age=604800').header('x-content-type-options', 'nosniff').send(icon.body);
  });

  app.get<{ Params: { id: string } }>('/api/radio/:id/now', async (req) => {
    const auth = requireUser(req);
    return r.nowOn(auth.user, req.params.id);
  });

  app.get<{ Params: { id: string } }>(
    '/api/radio/:id/stream',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const auth = requireUser(req);
      const ctrl = new AbortController();
      req.raw.on('close', () => ctrl.abort());
      const upstream = await r.open(auth.user, req.params.id, ctrl.signal);
      reply.header('content-type', upstream.headers.get('content-type') ?? 'audio/mpeg');
      reply.header('cache-control', 'no-store');
      for (const h of ['icy-br', 'icy-name', 'icy-genre']) {
        const v = upstream.headers.get(h);
        if (v) reply.header(`x-${h}`, v.slice(0, 200));
      }
      return reply.send(Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream));
    },
  );
}
