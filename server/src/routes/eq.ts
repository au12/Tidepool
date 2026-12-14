import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../context.js';
import { requireUser } from '../security/guards.js';

export function registerEqRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.get<{ Querystring: { q?: string } }>('/api/eq/autoeq', async (req) => {
    requireUser(req);
    return ctx.autoeq.search(String(req.query.q ?? '').slice(0, 100));
  });
  app.get<{ Querystring: { path?: string } }>('/api/eq/autoeq/profile', async (req) => {
    requireUser(req);
    return ctx.autoeq.profile(String(req.query.path ?? '').slice(0, 500));
  });
}
