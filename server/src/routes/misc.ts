import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { requireUser } from '../security/guards.js';
import { describeDevice } from '../security/sessions.js';
import { parse } from './util.js';

export function registerMiscRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.get('/healthz', { config: { rateLimit: false } }, async () => ({ ok: true }));

  /** Live updates for this user (request progress, approvals, imports…). */
  app.get<{ Querystring: { device?: string; name?: string; kind?: string } }>('/api/events', async (req, reply) => {
    const auth = requireUser(req);
    const q = req.query;
    const device = typeof q.device === 'string' && /^[\w-]{6,64}$/.test(q.device) ? q.device : undefined;
    reply.hijack();
    ctx.sse.attach(auth.user.id, !!auth.user.is_admin, reply.raw, device);
    if (device) {
      const kinds = ['web', 'ios', 'android', 'mac'] as const;
      const kind = kinds.find((k) => k === q.kind) ?? 'web';
      const name = typeof q.name === 'string' && q.name.trim() ? q.name.trim() : describeDevice(req.headers['user-agent']);
      const done = ctx.connect.register(auth.user.id, { id: device, name, kind }, true);
      reply.raw.on('close', done);
      reply.raw.write(`data: ${JSON.stringify({ type: 'connect', devices: ctx.connect.list(auth.user.id) })}\n\n`);
    }
    reply.raw.write(`data: ${JSON.stringify({ type: 'approvals', pending: auth.user.is_admin ? ctx.users.pendingApprovals() : 0 })}\n\n`);
  });

  app.get('/api/push/key', async (req) => {
    requireUser(req);
    return { publicKey: ctx.push.key, enabled: ctx.push.enabled };
  });

  app.post('/api/push/subscribe', async (req) => {
    const auth = requireUser(req);
    const body = parse(
      z
        .object({
          subscription: z.object({
            endpoint: z.string().url().max(1000),
            keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
            expirationTime: z.number().nullable().optional(),
          }),
        })
        .strict(),
      req.body,
    );
    ctx.push.subscribe(auth.user, body.subscription, describeDevice(req.headers['user-agent']));
    return { ok: true, devices: ctx.push.count(auth.user.id) };
  });

  app.post('/api/push/unsubscribe', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ endpoint: z.string().max(1000) }).strict(), req.body);
    ctx.push.unsubscribe(auth.user, body.endpoint);
    return { ok: true };
  });

  app.post('/api/push/test', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const auth = requireUser(req);
    const sent = await ctx.push.notifyUser(auth.user.id, 'test', {
      title: 'Tidepool says hi 👋',
      body: 'Notifications are working. New finds will wash up here.',
      url: '/',
      tag: 'test',
    });
    return { sent };
  });
}
