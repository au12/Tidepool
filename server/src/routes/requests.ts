import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestStatus } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { requireAdmin, requireUser } from '../security/guards.js';
import { parse } from './util.js';

const createBody = z
  .object({
    kind: z.enum(['track', 'album', 'playlist', 'artist', 'mix']),
    id: z.string().regex(/^[\w-]{1,64}$/),
    source: z.enum(['manual', 'deck', 'digest']).optional(),
  })
  .strict();

export function registerRequestRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.post('/api/requests', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const auth = requireUser(req);
    const body = parse(createBody, req.body);
    const result = await ctx.requests.create(auth.user, { kind: body.kind, id: body.id, source: body.source ?? 'manual' });
    reply.code(result.deduped ? 200 : 201);
    return result;
  });

  app.get('/api/requests', async (req) => {
    const auth = requireUser(req);
    const q = parse(
      z.object({
        scope: z.enum(['mine', 'all']).default('mine'),
        status: z.string().max(200).optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
      }),
      req.query,
    );
    const status = q.status ? (q.status.split(',') as RequestStatus[]) : undefined;
    if (q.scope === 'all') {
      requireAdmin(req);
      return ctx.requests.list({ status, limit: q.limit });
    }
    return ctx.requests.list({ userId: auth.user.id, status, limit: q.limit });
  });

  app.post<{ Params: { id: string } }>('/api/requests/:id/cancel', async (req) => {
    const auth = requireUser(req);
    return ctx.requests.cancel(auth.user, req.params.id);
  });

  app.post<{ Params: { id: string } }>('/api/requests/:id/retry', async (req) => {
    const auth = requireUser(req);
    return ctx.requests.retry(auth.user, req.params.id);
  });
}
