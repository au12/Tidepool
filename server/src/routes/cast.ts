import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { notFound } from '../lib/errors.js';
import { requireAdmin, requireUser } from '../security/guards.js';
import { verifyCastKey, MIME } from '../cast/service.js';
import { dlnaFeatures } from '../cast/upnp.js';
import { parse } from './util.js';
import { isTranscode, transcodeGate } from '../services/transcodeGate.js';

const songIds = z.array(z.string().min(1).max(200)).min(1).max(2000);

const origin = (req: FastifyRequest) => `${req.protocol}://${req.headers.host ?? ''}`;

/** Speakers fetch media from another origin and can't send credentials. */
function openMedia(reply: FastifyReply): void {
  reply.header('access-control-allow-origin', '*');
  reply.header('cross-origin-resource-policy', 'cross-origin');
  reply.header('cache-control', 'private, no-store');
}

export function registerCastRoutes(app: FastifyInstance, ctx: Ctx): void {
  // Speakers on the home network show up by themselves.
  ctx.cast.startDiscovery();

  /* -------- speakers (UPnP / DLNA), shared by the whole household */
  app.get<{ Querystring: { all?: string } }>('/api/cast/devices', async (req) => {
    const auth = requireUser(req);
    ctx.cast.noteClient(req.ip);
    ctx.cast.noteOrigin(origin(req));
    return ctx.cast.list(auth.user, req.query.all === '1' && !!auth.user.is_admin);
  });

  /** Look for speakers now (the Play on lists' "Look again"); new ones are added for everyone. */
  app.post('/api/cast/scan', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    const auth = requireUser(req);
    ctx.cast.noteClient(req.ip);
    await ctx.cast.scan();
    return ctx.cast.list(auth.user);
  });

  /**
   * Speakers an app found on its own network. Tidepool keeps the ones it can reach (they play
   * through the server); the app plays to the rest directly.
   */
  app.post('/api/cast/found', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    requireUser(req);
    ctx.cast.noteClient(req.ip);
    ctx.cast.noteOrigin(origin(req));
    const body = parse(z.object({ locations: z.array(z.string().trim().min(1).max(500)).max(24) }).strict(), req.body);
    return ctx.cast.found(body.locations);
  });

  /** Song links and DIDL metadata for an app playing to a renderer by itself. */
  app.post('/api/cast/media', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ ids: z.array(z.string().min(1).max(200)).min(1).max(20), sinks: z.array(z.string().max(300)).max(200).optional() }).strict(), req.body);
    return { items: await ctx.cast.mediaForApp(auth.user, body.ids, body.sinks ?? [], origin(req)) };
  });

  app.post('/api/cast/discover', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    requireAdmin(req);
    ctx.cast.noteClient(req.ip);
    const body = parse(z.object({ hosts: z.array(z.string().trim().min(1).max(300)).max(5).optional() }).strict(), req.body ?? {});
    return ctx.cast.discover(body.hosts ?? []);
  });

  app.post('/api/cast/devices', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const auth = requireAdmin(req);
    const body = parse(z.object({ address: z.string().trim().min(1).max(500) }).strict(), req.body);
    const device = await ctx.cast.add(body.address);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'cast.device.add', detail: { name: device.name, host: device.host } });
    return device;
  });

  app.patch<{ Params: { id: string } }>('/api/cast/devices/:id', async (req) => {
    requireAdmin(req);
    const body = parse(
      z.object({ name: z.string().trim().min(1).max(80), format: z.enum(['auto', 'original', 'mp3']), powerOff: z.enum(['never', 'woken', 'always']), hidden: z.boolean() }).partial().strict(),
      req.body,
    );
    return ctx.cast.update(req.params.id, body);
  });

  /** Switch a receiver on or to standby now (Admin → Speakers, to check it works). */
  app.post<{ Params: { id: string } }>('/api/cast/devices/:id/power', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const auth = requireAdmin(req);
    const body = parse(z.object({ on: z.boolean() }).strict(), req.body);
    const ok = await ctx.cast.power(req.params.id, body.on);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'cast.device.power', detail: { id: req.params.id, on: body.on, ok } });
    return { ok };
  });

  app.delete<{ Params: { id: string } }>('/api/cast/devices/:id', async (req) => {
    const auth = requireAdmin(req);
    ctx.cast.remove(req.params.id);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'cast.device.remove', detail: { id: req.params.id } });
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>('/api/cast/devices/:id/state', async (req) => {
    requireUser(req);
    return { state: ctx.cast.state(req.params.id) };
  });

  app.post<{ Params: { id: string } }>('/api/cast/devices/:id/play', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ queue: songIds, index: z.number().int().min(0), position: z.number().min(0).max(86400).optional() }).strict(), req.body);
    ctx.cast.noteOrigin(origin(req));
    return { state: await ctx.cast.play(auth.user, req.params.id, { ...body, requestOrigin: origin(req) }) };
  });

  app.post<{ Params: { id: string } }>('/api/cast/devices/:id/queue', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ queue: songIds, index: z.number().int().min(0) }).strict(), req.body);
    return { state: ctx.cast.setQueue(auth.user, req.params.id, body.queue, body.index) };
  });

  app.post<{ Params: { id: string } }>('/api/cast/devices/:id/control', async (req) => {
    const auth = requireUser(req);
    const body = parse(
      z.object({ action: z.enum(['play', 'pause', 'stop', 'seek', 'next', 'prev', 'index', 'volume']), value: z.number().min(0).max(86400).optional() }).strict(),
      req.body,
    );
    return { state: await ctx.cast.control(auth.user, req.params.id, body.action, body.value) };
  });

  /* -------- media for speakers and Chromecasts (cast key in the path, no cookie) */

  /** A key that lets this person's speakers fetch songs for a day, plus the address they should use. */
  app.get('/api/cast/key', async (req) => {
    const auth = requireUser(req);
    return { key: ctx.cast.key(auth.user), base: ctx.cast.baseUrl({ requestOrigin: origin(req) }), expiresIn: 24 * 3600 };
  });

  const mediaUser = (key: string) => {
    const userId = verifyCastKey(key);
    const user = userId ? ctx.users.get(userId) : undefined;
    const creds = user ? ctx.users.creds(user) : null;
    if (!user || !creds) throw notFound('Not found.');
    return { user, creds };
  };

  const stream = async (req: FastifyRequest<{ Params: { key: string; song: string; file: string } }>, reply: FastifyReply) => {
    const { creds } = mediaUser(req.params.key);
    const [quality, ext = ''] = req.params.file.split('.');
    const q = new URLSearchParams({ id: req.params.song });
    if (quality === 'original') q.set('format', 'raw');
    else {
      q.set('format', 'mp3');
      q.set('maxBitRate', /^(320|256|192|160|128)$/.test(quality ?? '') ? quality! : '320');
      q.set('estimateContentLength', 'true');
    }
    const ctrl = new AbortController();
    req.raw.on('close', () => ctrl.abort());
    const range = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    if (isTranscode('stream', q)) await transcodeGate.enter(reply, { download: false, signal: ctrl.signal });
    const upstream = await ctx.navidrome.raw(creds, 'stream', q, { range, signal: ctrl.signal });
    reply.code(upstream.status);
    openMedia(reply);
    for (const h of ['content-length', 'accept-ranges', 'content-range', 'last-modified', 'etag']) {
      const v = upstream.headers.get(h);
      if (v) reply.header(h, v);
    }
    // Receivers are strict about types: audio/x-flac and friends become the names they expect.
    const fromExt = MIME[ext.toLowerCase()];
    let type = (upstream.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (quality !== 'original') type = 'audio/mpeg';
    else if (!type || type === 'application/octet-stream' || type.startsWith('audio/x-') || type === 'audio/m4a') type = fromExt ?? type ?? 'application/octet-stream';
    reply.header('content-type', type || 'application/octet-stream');
    const seekable = quality === 'original' && !!upstream.headers.get('content-length');
    reply.header('transferMode.dlna.org', 'Streaming');
    reply.header('contentFeatures.dlna.org', dlnaFeatures(type, seekable));
    if (req.method === 'HEAD' || !upstream.body) {
      await upstream.body?.cancel().catch(() => {});
      return reply.send();
    }
    return reply.send(Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream));
  };

  const streamOpts = { config: { rateLimit: { max: 3000, timeWindow: '1 minute' } } };
  // A custom HEAD has to be registered before the GET (Fastify would add its own).
  app.head('/api/cast/s/:key/:song/:file', streamOpts, stream);
  app.get('/api/cast/s/:key/:song/:file', streamOpts, stream);

  app.get<{ Params: { key: string; cover: string; file: string } }>('/api/cast/a/:key/:cover/:file', streamOpts, async (req, reply) => {
    const { creds } = mediaUser(req.params.key);
    const size = Number.parseInt(req.params.file, 10);
    const q = new URLSearchParams({ id: req.params.cover, size: String(Number.isFinite(size) ? Math.min(1200, Math.max(64, size)) : 600) });
    const upstream = await ctx.navidrome.raw(creds, 'getCoverArt', q);
    reply.code(upstream.status);
    openMedia(reply);
    reply.header('content-type', upstream.headers.get('content-type') ?? 'image/jpeg');
    const len = upstream.headers.get('content-length');
    if (len) reply.header('content-length', len);
    reply.header('cache-control', 'public, max-age=86400');
    if (!upstream.body) return reply.send();
    return reply.send(Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream));
  });
}
