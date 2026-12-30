import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { requireUser } from '../security/guards.js';
import { parse } from './util.js';

const songIds = z.array(z.string().min(1).max(100)).max(1000);

export function registerHouseholdRoutes(app: FastifyInstance, ctx: Ctx): void {
  const h = ctx.household;

  app.get('/api/household/playlists', async (req) => {
    requireUser(req);
    return h.list();
  });

  app.post('/api/household/playlists', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ name: z.string().min(1).max(100), songIds: songIds.optional() }).strict(), req.body);
    return h.create(auth.user, body.name, body.songIds);
  });

  app.get<{ Params: { id: string } }>('/api/household/playlists/:id', async (req) => {
    const auth = requireUser(req);
    return h.get(auth.user, req.params.id);
  });

  app.patch<{ Params: { id: string } }>('/api/household/playlists/:id', async (req) => {
    requireUser(req);
    const body = parse(z.object({ name: z.string().min(1).max(100).optional(), songIds: songIds.optional() }).strict(), req.body);
    if (body.name) await h.rename(req.params.id, body.name);
    if (body.songIds) await h.reorder(req.params.id, body.songIds);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/household/playlists/:id', async (req) => {
    const auth = requireUser(req);
    await h.delete(auth.user, req.params.id);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/household/playlists/:id/songs', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ songIds: songIds.min(1) }).strict(), req.body);
    return h.add(auth.user, req.params.id, body.songIds);
  });

  app.delete<{ Params: { id: string; songId: string } }>('/api/household/playlists/:id/songs/:songId', async (req) => {
    const auth = requireUser(req);
    await ctx.playlistSongs.change(auth.user, [req.params.songId], [], [req.params.id]);
    return { ok: true };
  });

  app.get<{ Querystring: { with?: string; size?: string } }>('/api/household/blend', async (req) => {
    const auth = requireUser(req);
    const withIds = req.query.with ? req.query.with.split(',').filter(Boolean).slice(0, 10) : undefined;
    const size = Math.min(200, Math.max(10, Number(req.query.size) || 60));
    return h.blend(auth.user, withIds, size);
  });

  app.get('/api/household/people', async (req) => {
    const auth = requireUser(req);
    return { sharing: ctx.users.prefs(auth.user).shareListening, others: h.sharers(auth.user) };
  });

  app.get('/api/household/now', async (req) => {
    const auth = requireUser(req);
    return h.nowPlaying(auth.user);
  });
}
