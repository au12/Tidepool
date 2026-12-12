import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../context.js';
import { AppError, notFound, unauthorized } from '../lib/errors.js';
import { requireUser } from '../security/guards.js';

/**
 * Subsonic passthrough for the native apps. The app signs in to Tidepool once (with 2FA or a
 * passkey) and then talks Subsonic through here with its bearer token, so Navidrome can stay on
 * the home network and the app never holds the Navidrome password.
 */
export const SUBSONIC_METHODS = new Set([
  'ping',
  'getLicense',
  'getOpenSubsonicExtensions',
  'getMusicFolders',
  'getIndexes',
  'getArtists',
  'getArtist',
  'getArtistInfo2',
  'getAlbum',
  'getAlbumInfo2',
  'getSong',
  'getAlbumList2',
  'getRandomSongs',
  'getSongsByGenre',
  'getGenres',
  'getSimilarSongs2',
  'getTopSongs',
  'getStarred2',
  'search3',
  'getPlaylists',
  'getPlaylist',
  'createPlaylist',
  'updatePlaylist',
  'deletePlaylist',
  'star',
  'unstar',
  'setRating',
  'scrobble',
  'getLyrics',
  'getLyricsBySongId',
  'getPlayQueue',
  'savePlayQueue',
  'stream',
  'download',
  'getCoverArt',
]);

/** Methods that return media rather than JSON. */
const BINARY = new Set(['stream', 'download', 'getCoverArt']);

/** Credentials and response-format params are always set by the server. */
const STRIPPED = new Set(['u', 'p', 't', 's', 'apiKey', 'f', 'callback']);

export function subsonicQuery(method: string, query: Record<string, unknown>): URLSearchParams {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (STRIPPED.has(k)) continue;
    const values = Array.isArray(v) ? v : [v];
    for (const item of values) if (typeof item === 'string' || typeof item === 'number') out.append(k, String(item).slice(0, 2000));
  }
  if (!BINARY.has(method)) out.set('f', 'json');
  return out;
}

const PASS_HEADERS = ['content-type', 'content-length', 'accept-ranges', 'content-range', 'last-modified', 'etag', 'content-disposition', 'x-content-duration'];

export function registerSubsonicRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.get<{ Params: { method: string } }>(
    '/api/subsonic/:method',
    { config: { rateLimit: { max: 3000, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const auth = requireUser(req);
      // Bearer only: these GETs can change state (star, scrobble), so cookies can't ride them.
      if (auth.via !== 'bearer') throw unauthorized('This endpoint is for the Tidepool apps.');
      const method = req.params.method.replace(/\.view$/, '');
      if (!SUBSONIC_METHODS.has(method)) throw notFound('Unsupported Subsonic method.');
      const creds = ctx.users.creds(auth.user);
      if (!creds) throw new AppError(401, 'navidrome_auth', 'Sign in again with your Navidrome password.');

      const ctrl = new AbortController();
      req.raw.on('close', () => ctrl.abort());
      const range = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      const upstream = await ctx.navidrome.raw(creds, method, subsonicQuery(method, req.query as Record<string, unknown>), { range, signal: ctrl.signal });

      if (!BINARY.has(method)) {
        const text = await upstream.text();
        // Stored token stopped working (password changed): make the app sign in again.
        if (/"code"\s*:\s*4[0-4]\b/.test(text) && /"status"\s*:\s*"failed"/.test(text)) {
          ctx.users.markCredsInvalid(auth.user.id);
          throw new AppError(401, 'navidrome_auth', 'Sign in again with your Navidrome password.');
        }
        reply.code(upstream.status).header('content-type', 'application/json; charset=utf-8').header('cache-control', 'no-store');
        return reply.send(text);
      }

      reply.code(upstream.status);
      for (const h of PASS_HEADERS) {
        const v = upstream.headers.get(h);
        if (v) reply.header(h, v);
      }
      reply.header('cache-control', method === 'getCoverArt' ? 'private, max-age=604800' : 'private, no-store');
      if (!upstream.body) return reply.send();
      return reply.send(Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream));
    },
  );
}
