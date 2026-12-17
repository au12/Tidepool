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

  app.post('/api/libtools/folders/check', async (req) => {
    requireAdmin(req);
    const body = parse(z.object({ libraryId: z.number().int(), folder: z.string().min(1).max(1000) }).strict(), req.body);
    return lt.checkFolder(body.libraryId, body.folder);
  });

  app.put('/api/libtools/options', async (req) => {
    requireAdmin(req);
    const body = parse(z.object({ autoMerge: z.boolean().optional(), autoGenreRules: z.boolean().optional(), fillLyrics: z.boolean().optional(), trashDays: z.number().int().min(0).max(3650).optional() }).strict(), req.body);
    ctx.settings.set({
      ...(body.trashDays !== undefined ? { libTrashDays: body.trashDays } : {}),
      ...(body.autoMerge !== undefined ? { autoMergeAlbums: body.autoMerge } : {}),
      ...(body.autoGenreRules !== undefined ? { autoGenreRules: body.autoGenreRules } : {}),
      ...(body.fillLyrics !== undefined ? { fillLyrics: body.fillLyrics } : {}),
    });
    return lt.status();
  });

  /* Get Info: read and edit any songs' tags (the Mac app). */
  const list = z.array(z.string().trim().max(300)).max(30);
  const num = z.number().int().min(0).max(9999);
  const patch = z
    .object({
      title: z.string().max(500), artists: list, album: z.string().max(500), albumArtists: list, year: num, genres: list,
      track: num, trackCount: num, disc: num, discCount: num, composers: list, comment: z.string().max(4000), bpm: num, label: z.string().max(300),
    })
    .partial()
    .strict();
  const edits = z.array(z.object({ id: z.string().min(1).max(100), patch }).strict()).min(1).max(5000);

  app.post('/api/libtools/tags/read', async (req) => {
    requireAdmin(req);
    const body = parse(z.object({ ids: z.array(z.string().min(1).max(100)).min(1).max(5000) }).strict(), req.body);
    return lt.readSongTags(body.ids);
  });

  app.post('/api/libtools/tags/preview', async (req) => {
    requireAdmin(req);
    const body = parse(z.object({ edits }).strict(), req.body);
    return lt.planTagEdit(body.edits);
  });

  app.post('/api/libtools/tags', async (req) => {
    const auth = requireAdmin(req);
    const body = parse(z.object({ edits, summary: z.string().max(200).optional() }).strict(), req.body);
    return lt.editTags(auth.user, body.edits, body.summary);
  });

  /* duplicate songs (the Mac app's Duplicates page) */
  app.get<{ Querystring: { seconds?: string; byAlbum?: string } }>('/api/libtools/song-duplicates', async (req) => {
    requireAdmin(req);
    const seconds = Number(req.query.seconds ?? 3);
    return lt.findDuplicateSongs({ seconds: Number.isFinite(seconds) ? seconds : 3, ignoreAlbum: req.query.byAlbum !== '1' });
  });

  app.post('/api/libtools/song-duplicates/remove', async (req) => {
    const auth = requireAdmin(req);
    const body = parse(
      z.object({ groups: z.array(z.object({ keepId: z.string().min(1).max(100), removeIds: z.array(z.string().min(1).max(100)).min(1).max(50) }).strict()).min(1).max(2000) }).strict(),
      req.body,
    );
    return lt.removeDuplicateSongs(auth.user, body.groups);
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

  const mergeBody = z.object({ albumIds: ids, targetId: z.string().max(100).optional(), moveFiles: z.boolean().optional() }).strict();

  app.post('/api/libtools/merge/preview', async (req): Promise<MergePlan> => {
    requireAdmin(req);
    const body = parse(mergeBody, req.body);
    const { internal: _internal, ...plan } = await lt.planMerge(body.albumIds, body.targetId, { moveFiles: body.moveFiles });
    return plan;
  });

  app.post('/api/libtools/merge', async (req) => {
    const auth = requireAdmin(req);
    const body = parse(mergeBody, req.body);
    return lt.merge(auth.user, body.albumIds, body.targetId, { moveFiles: body.moveFiles });
  });

  /* Fix all: several merges as one batch (undo together from History). */
  app.post('/api/libtools/merge/all', async (req) => {
    const auth = requireAdmin(req);
    const body = parse(z.object({ groups: z.array(z.object({ albumIds: ids, targetId: z.string().max(100).optional() }).strict()).min(1).max(500), moveFiles: z.boolean().optional() }).strict(), req.body);
    return lt.mergeMany(auth.user, body.groups, { moveFiles: body.moveFiles });
  });

  /* From an album page: merge with another album, match to MusicBrainz. */
  app.get<{ Params: { id: string } }>('/api/libtools/albums/:id/merge-candidates', async (req) => {
    requireAdmin(req);
    return lt.mergeCandidates(req.params.id);
  });

  app.get<{ Params: { id: string }; Querystring: { artist?: string; album?: string } }>('/api/libtools/albums/:id/musicbrainz', async (req) => {
    requireAdmin(req);
    const q = parse(z.object({ artist: z.string().max(300).optional(), album: z.string().max(300).optional() }), req.query);
    return lt.musicbrainzMatches(req.params.id, q);
  });

  const mbBody = z.object({ releaseId: z.string().regex(/^[0-9a-f-]{36}$/i), titles: z.boolean().default(false) }).strict();
  app.post<{ Params: { id: string } }>('/api/libtools/albums/:id/musicbrainz/preview', async (req) => {
    requireAdmin(req);
    const body = parse(mbBody, req.body);
    return lt.planMusicBrainz(req.params.id, body.releaseId, { titles: body.titles });
  });

  app.post<{ Params: { id: string } }>('/api/libtools/albums/:id/musicbrainz', async (req) => {
    const auth = requireAdmin(req);
    const body = parse(mbBody, req.body);
    return lt.applyMusicBrainz(auth.user, req.params.id, body.releaseId, { titles: body.titles });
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

  app.get<{ Querystring: { albumId?: string; artistId?: string } }>('/api/libtools/genres/ideas', async (req) => {
    requireAdmin(req);
    const q = parse(z.object({ albumId: z.string().max(100).optional(), artistId: z.string().max(100).optional() }).refine((v) => v.albumId || v.artistId, 'Which album or artist?'), req.query);
    return lt.genreIdeas(q);
  });

  app.post('/api/libtools/genres/albums/preview', async (req) => {
    requireAdmin(req);
    const body = parse(z.object({ albumIds: z.array(z.string().min(1).max(100)).min(1).max(500), genres: z.array(genre.min(1)).max(10) }).strict(), req.body);
    return lt.planAlbumGenres(body.albumIds, body.genres);
  });

  app.post('/api/libtools/genres/albums', async (req) => {
    const auth = requireAdmin(req);
    const body = parse(z.object({ albumIds: z.array(z.string().min(1).max(100)).min(1).max(500), genres: z.array(genre.min(1)).max(10) }).strict(), req.body);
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

  /* complete and upgrade */
  app.get('/api/libtools/completion', async (req) => {
    requireAdmin(req);
    const c = lt.completion;
    const [partial, lossy] = await Promise.all([c.partial(), c.lossy()]);
    const folders = (await lt.status()).folders;
    return {
      status: c.status,
      partial,
      lossy,
      libraries: folders.map((f) => ({ libraryId: f.libraryId, name: f.name, tidarrId: c.tidarrFor(f.libraryId, f.name) })),
      tidarrs: ctx.tidarrs.list().map((t) => ({ id: t.id, name: t.name })),
    };
  });

  app.post('/api/libtools/completion/check', async (req) => {
    requireAdmin(req);
    void lt.completion.check(true).catch(() => {});
    return lt.completion.status;
  });

  app.put('/api/libtools/completion/tidarr', async (req) => {
    requireAdmin(req);
    const body = parse(z.object({ libraryId: z.number().int(), tidarrId: z.string().max(100).nullable() }).strict(), req.body);
    lt.completion.setTidarrFor(body.libraryId, body.tidarrId);
    return { ok: true };
  });

  app.post('/api/libtools/completion/get', async (req) => {
    const auth = requireAdmin(req);
    const body = parse(z.object({ albumIds: ids }).strict(), req.body);
    let requested = 0;
    const errors: string[] = [];
    for (const id of body.albumIds) {
      try {
        await lt.completion.get(auth.user, id);
        requested++;
      } catch (err) {
        errors.push((err as Error).message);
      }
    }
    return { requested, errors };
  });

  /* lyrics */
  app.get('/api/libtools/lyrics', async (req) => {
    requireAdmin(req);
    return lt.lyrics.status;
  });

  app.post('/api/libtools/lyrics/run', async (req) => {
    requireAdmin(req);
    void lt.lyrics.fill().catch(() => {});
    return lt.lyrics.status;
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

  app.get<{ Params: { id: string } }>('/api/libtools/ops/:id/files', async (req) => {
    requireAdmin(req);
    return lt.opFiles(req.params.id);
  });

  app.post<{ Params: { id: string } }>('/api/libtools/ops/:id/undo', async (req) => {
    const auth = requireAdmin(req);
    return lt.undo(auth.user, req.params.id);
  });

  app.post<{ Params: { id: string } }>('/api/libtools/batches/:id/undo', async (req) => {
    const auth = requireAdmin(req);
    return lt.undoBatch(auth.user, req.params.id);
  });

  /* trash: removed copies wait here until emptied (never automatically unless a limit is set) */
  app.get('/api/libtools/trash', async (req) => {
    requireAdmin(req);
    return lt.trashInfo();
  });

  app.post('/api/libtools/trash/empty', async (req) => {
    const auth = requireAdmin(req);
    parse(z.object({ confirm: z.literal('EMPTY') }).strict(), req.body);
    const n = await lt.purgeTrash(true);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, action: 'library.trash.empty', detail: `${n} folders` });
    return { emptied: n };
  });
}
