import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { requireUser } from '../security/guards.js';
import { parse } from './util.js';

export function registerLibraryRoutes(app: FastifyInstance, ctx: Ctx): void {
  /* imports */
  app.get('/api/imports', async (req) => ctx.imports.list(requireUser(req).user));

  app.post('/api/imports', { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const auth = requireUser(req);
    const body = parse(z.object({ url: z.string().min(1).max(2000) }).strict(), req.body);
    reply.code(201);
    return ctx.imports.start(auth.user, body.url);
  });

  app.get<{ Params: { id: string } }>('/api/imports/:id', async (req) => ctx.imports.get(requireUser(req).user, req.params.id));

  app.patch<{ Params: { id: string; index: string } }>('/api/imports/:id/items/:index', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ trackId: z.string().regex(/^\d{1,15}$/).nullable() }).strict(), req.body);
    const index = Number(req.params.index);
    return ctx.imports.setMatch(auth.user, req.params.id, Number.isInteger(index) ? index : -1, body.trackId);
  });

  app.post<{ Params: { id: string } }>('/api/imports/:id/commit', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ name: z.string().max(120).optional(), includeReview: z.boolean().optional() }).strict(), req.body ?? {});
    return ctx.imports.commit(auth.user, req.params.id, body);
  });

  app.delete<{ Params: { id: string } }>('/api/imports/:id', async (req) => {
    ctx.imports.remove(requireUser(req).user, req.params.id);
    return { ok: true };
  });

  /* which of your playlists hold these songs (the "Add to playlist" picker) */
  app.get<{ Querystring: { ids?: string | string[] } }>('/api/playlists/membership', async (req) => {
    const auth = requireUser(req);
    const raw = req.query.ids;
    const ids = (Array.isArray(raw) ? raw : (raw ?? '').split(','))
      .map((x) => x.trim())
      .filter((x) => x && x.length <= 200)
      .slice(0, 1000);
    return ctx.playlistSongs.membership(auth.user, ids);
  });

  /* every playlist with its songs: Show in playlist and Remove from playlist */
  app.get('/api/playlists/songs', async (req) => ctx.playlistSongs.all(requireUser(req).user));

  // Tidepool 3.6.2's apps use this one.
  app.post('/api/playlists/remove-songs', async (req) => {
    const auth = requireUser(req);
    const id = z.string().min(1).max(200);
    const body = parse(z.object({ songIds: z.array(id).min(1).max(1000), playlistIds: z.array(id).min(1).max(200) }).strict(), req.body);
    return ctx.playlistSongs.change(auth.user, body.songIds, [], body.playlistIds);
  });

  /* tick and untick playlists for some songs */
  app.post('/api/playlists/change', async (req) => {
    const auth = requireUser(req);
    const id = z.string().min(1).max(200);
    const body = parse(z.object({ songIds: z.array(id).min(1).max(5000), add: z.array(id).max(200).default([]), remove: z.array(id).max(200).default([]) }).strict(), req.body);
    return ctx.playlistSongs.change(auth.user, body.songIds, body.add, body.remove);
  });

  app.post('/api/playlists/undo', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ undo: z.string().min(1).max(100) }).strict(), req.body);
    return ctx.playlistSongs.undo(auth.user, body.undo);
  });

  /* take songs out of the playlist on screen, by their place in it */
  app.post<{ Params: { id: string } }>('/api/playlists/:id/remove', async (req) => {
    const auth = requireUser(req);
    const item = z.object({ index: z.number().int().min(0).max(100_000), songId: z.string().min(1).max(200) }).strict();
    const body = parse(z.object({ items: z.array(item).min(1).max(5000) }).strict(), req.body);
    return ctx.playlistSongs.removeAt(auth.user, req.params.id.slice(0, 200), body.items);
  });

  app.post<{ Params: { id: string } }>('/api/playlists/:id/dedupe', async (req) => {
    const auth = requireUser(req);
    return { removed: await ctx.playlistSongs.removeDuplicates(auth.user, req.params.id.slice(0, 200)) };
  });

  /* library album/artist → the same thing on Tidal */
  app.get<{ Params: { id: string } }>('/api/library/album/:id/tidal', async (req) => ctx.playlistSongs.tidalAlbum(requireUser(req).user, req.params.id.slice(0, 200)));
  /* Fans also like: Tidal's similar artists for an artist in your library (Navidrome 0.65 has no Last.fm by default). */
  app.get<{ Querystring: { name?: string } }>('/api/library/fans-also-like', async (req) => {
    const auth = requireUser(req);
    const q = parse(z.object({ name: z.string().trim().min(1).max(300) }), req.query);
    return ctx.library.withUser(auth.user.id, async () => {
      const artist = await ctx.discovery.resolveArtist(q.name);
      if (!artist) return { artist: null, similar: [] };
      const similar = await ctx.tidal.similarArtists(artist.id, 24).catch(() => []);
      return { artist, similar: ctx.catalog.artists(similar) };
    });
  });
  app.get<{ Params: { id: string } }>('/api/library/artist/:id/tidal', async (req) => ctx.playlistSongs.tidalArtist(requireUser(req).user, req.params.id.slice(0, 200)));

  /* playlist mirrors */
  app.get('/api/mirrors', async (req) => ctx.mirrors.list(requireUser(req).user.id));

  app.post('/api/mirrors', async (req, reply) => {
    const auth = requireUser(req);
    const body = parse(z.object({ playlistId: z.string().regex(/^[\w-]{1,64}$/) }).strict(), req.body);
    reply.code(201);
    return ctx.mirrors.mirrorTidal(auth.user, body.playlistId);
  });

  app.post<{ Params: { id: string } }>('/api/mirrors/:id/sync', async (req) => {
    const auth = requireUser(req);
    const m = ctx.mirrors.list(auth.user.id).find((x) => x.id === req.params.id);
    if (m) await ctx.mirrors.sync(m.id, true);
    return ctx.mirrors.list(auth.user.id).find((x) => x.id === req.params.id) ?? null;
  });

  app.delete<{ Params: { id: string } }>('/api/mirrors/:id', async (req) => {
    ctx.mirrors.remove(requireUser(req).user, req.params.id);
    return { ok: true };
  });

  /* add a Tidal playlist's songs to an existing Navidrome playlist */
  app.get('/api/navidrome/playlists', async (req) => ctx.appends.navidromePlaylists(requireUser(req).user));

  app.get('/api/appends', async (req) => ctx.appends.list(requireUser(req).user.id));

  app.get<{ Params: { id: string } }>('/api/appends/:id', async (req) => ctx.appends.get(requireUser(req).user, req.params.id));

  app.post('/api/appends', { config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const auth = requireUser(req);
    const body = parse(
      z.object({ playlistId: z.string().regex(/^[\w-]{1,64}$/), navidromePlaylistId: z.string().regex(/^[\w-]{1,64}$/) }).strict(),
      req.body,
    );
    reply.code(201);
    return ctx.appends.start(auth.user, body.playlistId, body.navidromePlaylistId);
  });

  app.post<{ Params: { id: string } }>('/api/appends/:id/sync', async (req) => ctx.appends.retry(requireUser(req).user, req.params.id));

  app.delete<{ Params: { id: string } }>('/api/appends/:id', async (req) => {
    ctx.appends.remove(requireUser(req).user, req.params.id);
    return { ok: true };
  });

  /* Discogs collection */
  app.get('/api/collection', async (req) => ctx.collection.overview(requireUser(req).user));

  app.put('/api/collection/account', { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ token: z.string().min(10).max(100) }).strict(), req.body);
    return ctx.collection.connect(auth.user, body.token);
  });

  app.delete('/api/collection/account', async (req) => {
    ctx.collection.disconnect(requireUser(req).user);
    return { ok: true };
  });

  app.post('/api/collection/sync', async (req) => {
    const auth = requireUser(req);
    void ctx.collection.sync(auth.user).catch((err) => ctx.log.warn({ err }, 'discogs sync failed'));
    return { ok: true };
  });

  app.patch<{ Params: { id: string } }>('/api/collection/items/:id', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ albumId: z.string().regex(/^\d{1,15}$/).nullable() }).strict(), req.body);
    return ctx.collection.setMatch(auth.user, Number(req.params.id), body.albumId);
  });

  app.post('/api/collection/grab', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ releaseIds: z.array(z.number().int()).max(500).optional(), allReady: z.boolean().optional() }).strict(), req.body);
    return ctx.collection.grab(auth.user, body.allReady ? 'all-ready' : (body.releaseIds ?? []));
  });
}
