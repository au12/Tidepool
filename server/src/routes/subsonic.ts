import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../context.js';
import type { NdCreds } from '../integrations/navidrome.js';
import type { UserRow } from '../security/sessions.js';
import { shuffledLibrary } from '../services/shuffleAll.js';
import { similarFromTidal } from '../services/similarFallback.js';
import { AppError, notFound, unauthorized } from '../lib/errors.js';
import { requireUser } from '../security/guards.js';
import { NavidromeAuthError } from '../integrations/navidrome.js';
import { isDownload, isTranscode, transcodeGate } from '../services/transcodeGate.js';

/**
 * Subsonic passthrough. The native apps sign in to Tidepool once (with 2FA or a passkey) and
 * then talk Subsonic through here with their bearer token, so Navidrome can stay on the home
 * network and no client ever holds the Navidrome password. The web player uses the same route
 * with its session cookie: reads and media are GETs, and anything that changes state is a POST,
 * so the usual CSRF check covers it. Every call runs as the signed-in person's own Navidrome
 * account, so Navidrome's per-person library access applies as it does in any other client.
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
  'getMusicDirectory',
  'getNowPlaying',
  'getScanStatus',
  'getSimilarSongs',
  'getBookmarks',
  'createBookmark',
  'deleteBookmark',
  'getInternetRadioStations',
  'createInternetRadioStation',
  'updateInternetRadioStation',
  'deleteInternetRadioStation',
  'reportPlayback',
]);

/** Methods that change something. Browsers must POST these (with the CSRF token). */
export const SUBSONIC_WRITES = new Set([
  'star',
  'unstar',
  'setRating',
  'scrobble',
  'createPlaylist',
  'updatePlaylist',
  'deletePlaylist',
  'savePlayQueue',
  'createBookmark',
  'deleteBookmark',
  'createInternetRadioStation',
  'updateInternetRadioStation',
  'deleteInternetRadioStation',
  'reportPlayback',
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

/** An empty similar-songs answer, filled from Tidal's similar artists in the library. Null to keep Navidrome's. */
async function fillSimilar(ctx: Ctx, user: UserRow, creds: NdCreds, method: string, query: URLSearchParams, text: string): Promise<string | null> {
  const body = JSON.parse(text) as { 'subsonic-response'?: Record<string, unknown> & { status?: string } };
  const r = body['subsonic-response'];
  const key = method === 'getSimilarSongs2' ? 'similarSongs2' : 'similarSongs';
  if (!r || r.status !== 'ok' || ((r[key] as { song?: unknown[] } | undefined)?.song?.length ?? 0) > 0) return null;
  const id = query.get('id');
  if (!id) return null;
  const songs = await similarFromTidal(ctx, user, creds, id, Math.min(200, Number(query.get('count') ?? 50) || 50));
  if (!songs.length) return null;
  r[key] = { song: songs };
  return JSON.stringify(body);
}

const PASS_HEADERS = ['content-type', 'content-length', 'accept-ranges', 'content-range', 'last-modified', 'etag', 'content-disposition', 'x-content-duration'];

export function registerSubsonicRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.get<{ Params: { method: string } }>(
    '/api/subsonic/:method',
    { config: { rateLimit: { max: 3000, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const auth = requireUser(req);
      const method = req.params.method.replace(/\.view$/, '');
      if (!SUBSONIC_METHODS.has(method)) throw notFound('Unsupported Subsonic method.');
      // A cookie rides any GET a page can trigger, so browsers only get reads here.
      if (auth.via !== 'bearer' && SUBSONIC_WRITES.has(method)) throw unauthorized('Send this as a POST.');
      const creds = ctx.users.creds(auth.user);
      if (!creds) throw new AppError(401, 'navidrome_auth', 'Sign in again with your Navidrome password.');

      const ctrl = new AbortController();
      req.raw.on('close', () => ctrl.abort());
      const range = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      const query = subsonicQuery(method, req.query as Record<string, unknown>);
      if (method === 'createPlaylist' || method === 'updatePlaylist') {
        const params = new Map<string, string[]>();
        for (const k of new Set(query.keys())) params.set(k, query.getAll(k));
        await ctx.playlistSongs.dedupe(auth.user, creds, method, params);
        for (const k of ['songId', 'songIdToAdd']) {
          query.delete(k);
          for (const v of params.get(k) ?? []) query.append(k, v);
        }
      }
      if (method === 'getRandomSongs') {
        const songs = await shuffledLibrary(ctx, auth.user, creds, query).catch((err) => {
          ctx.log.debug({ err }, 'classic shuffle of the library failed; using random songs');
          return null;
        });
        if (songs) return reply.header('cache-control', 'no-store').send({ 'subsonic-response': { status: 'ok', version: '1.16.1', randomSongs: { song: songs } } });
      }
      // Only a few conversions at once: a whole album as MP3 used to start a dozen ffmpegs and crash Navidrome.
      if (isTranscode(method, query)) await transcodeGate.enter(reply, { download: isDownload(req), signal: ctrl.signal });
      const upstream = await ctx.navidrome.raw(creds, method, query, { range, signal: ctrl.signal });

      if (!BINARY.has(method)) {
        const text = await upstream.text();
        // Stored token stopped working (password changed): make the app sign in again.
        if (/"code"\s*:\s*4[0-4]\b/.test(text) && /"status"\s*:\s*"failed"/.test(text)) {
          ctx.users.markCredsInvalid(auth.user.id);
          throw new AppError(401, 'navidrome_auth', 'Sign in again with your Navidrome password.');
        }
        if (method === 'updatePlaylist' && upstream.ok && /"status"\s*:\s*"ok"/.test(text)) {
          await ctx.playlistSongs.afterAdd(auth.user, creds, query.get('playlistId') ?? undefined, query.getAll('songIdToAdd'));
        }
        if ((method === 'getSimilarSongs' || method === 'getSimilarSongs2') && upstream.ok) {
          const filled = await fillSimilar(ctx, auth.user, creds, method, query, text).catch(() => null);
          if (filled) return reply.code(200).header('content-type', 'application/json; charset=utf-8').header('cache-control', 'no-store').send(filled);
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

  /** State-changing calls from the web player: JSON body of Subsonic params, CSRF-checked like every POST. */
  app.post<{ Params: { method: string } }>(
    '/api/subsonic/:method',
    { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } },
    async (req) => {
      const auth = requireUser(req);
      const method = req.params.method;
      if (!SUBSONIC_WRITES.has(method)) throw notFound('Unsupported Subsonic method.');
      const creds = ctx.users.creds(auth.user);
      if (!creds) throw new AppError(401, 'navidrome_auth', 'Sign in again with your Navidrome password.');
      const params = subsonicBody(req.body);
      try {
        if (method === 'createPlaylist' || method === 'updatePlaylist') {
          const m = new Map<string, string[]>(Object.entries(params).map(([k, v]) => [k, Array.isArray(v) ? v : [v]]));
          await ctx.playlistSongs.dedupe(auth.user, creds, method, m);
          for (const k of ['songId', 'songIdToAdd']) {
            const v = m.get(k);
            if (v?.length) params[k] = v;
            else delete params[k];
          }
        }
        const r = await ctx.navidrome.call(creds, method, params);
        if (method === 'updatePlaylist') {
          const add = params.songIdToAdd;
          await ctx.playlistSongs.afterAdd(auth.user, creds, typeof params.playlistId === 'string' ? params.playlistId : undefined, Array.isArray(add) ? add : add ? [add] : []);
        }
        return { 'subsonic-response': r };
      } catch (err) {
        if (err instanceof NavidromeAuthError) {
          ctx.users.markCredsInvalid(auth.user.id);
          throw new AppError(401, 'navidrome_auth', 'Sign in again with your Navidrome password.');
        }
        throw err;
      }
    },
  );
}

/** Body of a POST: { id: "x", songId: ["a", "b"] }. Credentials and format are always ours. */
export function subsonicBody(body: unknown): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  if (!body || typeof body !== 'object' || Array.isArray(body)) return out;
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (STRIPPED.has(k) || k === 'v' || k === 'c' || !/^[A-Za-z]{1,40}$/.test(k)) continue;
    if (Array.isArray(v)) {
      const list = v.filter((x) => typeof x === 'string' || typeof x === 'number').slice(0, 5000).map((x) => String(x).slice(0, 200));
      if (list.length) out[k] = list;
    } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = String(v).slice(0, 2000);
    }
  }
  return out;
}
