import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { SubsonicSong } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { requireUser } from '../security/guards.js';
import { parse } from './util.js';

const deviceId = z.string().regex(/^[\w-]{6,64}$/);
const kind = z.enum(['web', 'ios', 'android', 'mac']);
const song = z.object({ id: z.string().min(1).max(100), title: z.string().max(500) }).passthrough();
const queue = z.array(song).max(1000);
const repeat = z.enum(['off', 'all', 'one']);

const state = z.object({
  playing: z.boolean(),
  song: song.nullable(),
  positionMs: z.number().min(0).max(1e9),
  durationMs: z.number().min(0).max(1e9),
  volume: z.number().min(0).max(1),
  index: z.number().int().min(0).max(100000),
  shuffle: z.boolean(),
  repeat,
  queueVersion: z.number().int().min(0),
  at: z.number().optional(),
});

/** Tidepool Connect: see and control your other players, and move playback between them. */
export function registerConnectRoutes(app: FastifyInstance, ctx: Ctx): void {
  const hub = ctx.connect;

  app.get('/api/connect/devices', async (req) => {
    const auth = requireUser(req);
    return hub.list(auth.user.id);
  });

  /** A player reports its state; any commands waiting for it come back in the answer. */
  app.post(
    '/api/connect/state',
    { bodyLimit: 4 * 1024 * 1024, config: { rateLimit: { max: 600, timeWindow: '1 minute' } } },
    async (req) => {
      const auth = requireUser(req);
      const body = parse(z.object({ device: deviceId, name: z.string().max(60).optional(), kind: kind.optional(), state, queue: queue.optional() }).strict(), req.body);
      const commands = hub.report(auth.user.id, body.device, { ...body.state, at: Date.now() } as never, body.queue as SubsonicSong[] | undefined, { name: body.name, kind: body.kind });
      return { commands };
    },
  );

  /** For players that poll (apps in the background) instead of keeping the event stream open. */
  app.get<{ Querystring: { device?: string } }>('/api/connect/inbox', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req) => {
    const auth = requireUser(req);
    const id = parse(deviceId, req.query.device);
    return { commands: hub.take(auth.user.id, id) };
  });

  app.get<{ Params: { id: string } }>('/api/connect/devices/:id/queue', async (req) => {
    const auth = requireUser(req);
    return hub.queue(auth.user.id, req.params.id);
  });

  app.delete<{ Params: { id: string } }>('/api/connect/devices/:id', async (req) => {
    const auth = requireUser(req);
    hub.forget(auth.user.id, req.params.id);
    return { ok: true };
  });

  app.post(
    '/api/connect/command',
    { bodyLimit: 4 * 1024 * 1024 },
    async (req) => {
      const auth = requireUser(req);
      const body = parse(
        z
          .object({
            target: deviceId,
            from: deviceId.nullable().optional(),
            action: z.enum(['play', 'pause', 'toggle', 'next', 'previous', 'seek', 'volume', 'load', 'jump']),
            positionMs: z.number().min(0).max(1e9).optional(),
            volume: z.number().min(0).max(1).optional(),
            index: z.number().int().min(0).max(100000).optional(),
            queue: queue.optional(),
            autoplay: z.boolean().optional(),
            shuffle: z.boolean().optional(),
            repeat: repeat.optional(),
          })
          .strict(),
        req.body,
      );
      const { target, from, ...cmd } = body;
      return hub.send(auth.user.id, target, { ...cmd, queue: cmd.queue as SubsonicSong[] | undefined, from: from ?? null });
    },
  );

  app.post('/api/connect/transfer', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ from: deviceId, to: deviceId, by: deviceId.nullable().optional() }).strict(), req.body);
    hub.transfer(auth.user.id, body.from, body.to, body.by ?? null);
    return { ok: true };
  });
}
