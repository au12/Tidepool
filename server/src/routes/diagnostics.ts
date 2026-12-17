import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { badRequest, notFound } from '../lib/errors.js';
import { requireAdmin, requireUser } from '../security/guards.js';
import { parse } from './util.js';

/**
 * Diagnostics: every signed-in app can send a packet (logs, errors, device facts) for the admin to
 * download; admins see the server's own picture and download everything as one report file.
 */
export function registerDiagnosticsRoutes(app: FastifyInstance, ctx: Ctx): void {
  const d = ctx.diagnostics;

  app.post('/api/diagnostics', { bodyLimit: 4 * 1024 * 1024, config: { rateLimit: { max: 12, timeWindow: '1 hour' } } }, async (req) => {
    const auth = requireUser(req);
    const body = parse(
      z
        .object({
          platform: z.enum(['web', 'ios', 'android', 'mac']),
          appVersion: z.string().max(40).optional(),
          build: z.string().max(40).optional(),
          note: z.string().max(2000).optional(),
          device: z.record(z.string(), z.unknown()).optional(),
          events: z.array(z.object({ at: z.string().max(40), kind: z.string().max(40), message: z.string().max(4000), detail: z.unknown().optional() })).max(3000).optional(),
          metrics: z.record(z.string(), z.unknown()).optional(),
          reports: z.array(z.unknown()).max(100).optional(),
          state: z.record(z.string(), z.unknown()).optional(),
        })
        .passthrough(),
      req.body,
    );
    try {
      return d.savePacket(auth.user, body as Record<string, unknown>);
    } catch (err) {
      throw badRequest((err as Error).message);
    }
  });

  app.post('/api/diagnostics/moment', { config: { rateLimit: { max: 30, timeWindow: '1 hour' } } }, async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ note: z.string().trim().min(1).max(2000), where: z.string().max(300).optional() }).strict(), req.body);
    d.mark(auth.user.username, body.note, body.where ?? null);
    return { ok: true };
  });

  app.get('/api/admin/diagnostics', async (req) => {
    requireAdmin(req);
    return d.summary();
  });

  app.get('/api/admin/diagnostics/summary', async (req, reply) => {
    requireAdmin(req);
    return reply.type('text/plain; charset=utf-8').send(d.summaryText(d.summary()));
  });

  app.get<{ Querystring: { days?: string } }>('/api/admin/diagnostics/report', async (req, reply) => {
    const auth = requireAdmin(req);
    const days = Math.min(30, Math.max(1, Number(req.query.days) || 7));
    const file = await d.bundle(days);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'diagnostics.report' });
    return reply.type('application/gzip').header('content-disposition', `attachment; filename="${file.name}"`).header('cache-control', 'no-store').send(file.data);
  });

  app.get<{ Params: { id: string } }>('/api/admin/diagnostics/packets/:id', async (req, reply) => {
    requireAdmin(req);
    const body = d.packet(req.params.id);
    if (!body) throw notFound('That packet is gone.');
    return reply.type('application/json').header('content-disposition', `attachment; filename="tidepool-packet-${req.params.id.slice(0, 8)}.json"`).send(body);
  });

  app.delete<{ Params: { id: string } }>('/api/admin/diagnostics/packets/:id', async (req) => {
    requireAdmin(req);
    d.deletePacket(req.params.id);
    return { ok: true };
  });
}
