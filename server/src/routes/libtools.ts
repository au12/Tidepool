import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { MergePlan } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { requireAdmin, requireAdminNetwork } from '../security/guards.js';
import { parse } from './util.js';

const ids = z.array(z.string().min(1).max(100)).min(1).max(50);
const genre = z.string().trim().max(80);

/** Library tools: admins only. Pointing Tidepool at folders is home-network only, like other settings. */
export function registerLibToolsRoutes(app: FastifyInstance, ctx: Ctx): void {
  const lt = ctx.libtools;

  app.get('/api/libtools/status', async (req) => {
    requireAdmin(req);
    return lt.status();
  });

  app.put('/api/libtools/folders', async (req) => {
    requireAdminNetwork(req, ctx.adminCidrs());
    const body = parse(z.object({ libraryId: z.number().int(), folder: z.string().max(1000).nullable() }).strict(), req.body);
    return lt.setFolder(body.libraryId, body.folder);
  });

  app.put('/api/libtools/options', async (req) => {
    requireAdmin(req);
    const body = parse(z.object({ autoMerge: z.boolean().optional(), autoGenreRules: z.boolean().optional() }).strict(), req.body);
    ctx.settings.set({
      ...(body.autoMerge !== undefined ? { autoMergeAlbums: body.autoMerge } : {}),
      ...(body.autoGenreRules !== undefined ? { autoGenreRules: body.autoGenreRules } : {}),
    });
    return lt.status();
  });

  /* duplicates */
  app.get<{ Querystring: { all?: string } }>('/api/libtools/duplicates', async (req) => {
    requireAdmin(req);
    return lt.findDuplicates(req.query.all === '1');
  });

  app.post('/api/libtools/duplicates/dismiss', async (req) => {
    requireAdmin(req);
    const body = parse(z.object({ key: z.string().min(1).max(2000), dismissed: z.boolean() }).strict(), req.body);
    lt.dismiss(body.key, body.dismissed);
    return { ok: true };
  });

  app.post('/api/libtools/merge/preview', async (req): Promise<MergePlan> => {
    requireAdmin(req);
    const body = parse(z.object({ albumIds: ids, targetId: z.string().max(100).optional() }).strict(), req.body);
    const { internal: _internal, ...plan } = await lt.planMerge(body.albumIds, body.targetId);
    return plan;
  });

  app.post('/api/libtools/merge', async (req) => {
    const auth = requireAdmin(req);
    const body = parse(z.object({ albumIds: ids, targetId: z.string().max(100).optional() }).strict(), req.body);
    return lt.merge(auth.user, body.albumIds, body.targetId);
  });

  /* genres */
  app.get('/api/libtools/genres', async (req) => {
    requireAdmin(req);
    return lt.genreOverview();
  });

  app.post('/api/libtools/genres/change', async (req) => {
    const auth = requireAdmin(req);
    const body = parse(z.object({ from: z.array(genre.min(1)).min(1).max(50), to: genre, remember: z.boolean().default(true) }).strict(), req.body);
    return lt.changeGenres(auth.user, body.from, body.to, body.remember);
  });

  app.post('/api/libtools/genres/albums', async (req) => {
    const auth = requireAdmin(req);
    const body = parse(z.object({ albumIds: ids, genres: z.array(genre.min(1)).max(10) }).strict(), req.body);
    return lt.setAlbumGenres(auth.user, body.albumIds, body.genres);
  });

  app.get('/api/libtools/genres/missing', async (req) => {
    requireAdmin(req);
    return lt.albumsWithoutGenre();
  });

  app.get<{ Querystring: { artist?: string; album?: string } }>('/api/libtools/genres/suggest', async (req) => {
    requireAdmin(req);
    const q = parse(z.object({ artist: z.string().min(1).max(300), album: z.string().max(300).default('') }), req.query);
    return lt.suggestTags(q.artist, q.album);
  });

  app.put('/api/libtools/genres/rules', async (req) => {
    requireAdmin(req);
    const body = parse(z.object({ from: genre.min(1), to: genre.nullable() }).strict(), req.body);
    return lt.setRule(body.from, body.to);
  });

  /* journal */
  app.get('/api/libtools/ops', async (req) => {
    requireAdmin(req);
    return lt.ops();
  });

  app.get<{ Params: { id: string } }>('/api/libtools/ops/:id', async (req) => {
    requireAdmin(req);
    return lt.getOp(req.params.id);
  });

  app.post<{ Params: { id: string } }>('/api/libtools/ops/:id/undo', async (req) => {
    const auth = requireAdmin(req);
    return lt.undo(auth.user, req.params.id);
  });
}
