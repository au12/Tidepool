import { registerLibToolsRoutes } from './routes/libtools.js';
import { registerBackupRoutes } from './routes/backups.js';
import { registerHouseholdRoutes } from './routes/household.js';
import { registerRadioRoutes } from './routes/radio.js';
import { registerConnectRoutes } from './routes/connect.js';
import { registerEqRoutes } from './routes/eq.js';
import { existsSync } from 'node:fs';
import { libraryScope } from './services/library.js';
import path from 'node:path';
import Fastify, { LogController, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import type { StaticConfig } from './config.js';
import type { Ctx } from './context.js';
import { AppError, forbidden } from './lib/errors.js';
import { teeStream } from './lib/logRing.js';
import { registerDiagnosticsRoutes } from './routes/diagnostics.js';
import { registerSecurityHeaders } from './security/headers.js';
import { Sessions } from './security/sessions.js';
import { registerAuthRoutes } from './auth/routes.js';
import { registerCatalogRoutes } from './routes/catalog.js';
import { registerRequestRoutes } from './routes/requests.js';
import { registerMediaRoutes } from './routes/media.js';
import { registerDiscoverRoutes } from './routes/discover.js';
import { registerLibraryRoutes } from './routes/library.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerMiscRoutes } from './routes/misc.js';
import { registerSubsonicRoutes } from './routes/subsonic.js';
import { registerCastRoutes } from './routes/cast.js';
import { registerSmartRoutes } from './routes/smart.js';

/** Endpoints that run before a session exists (Origin is still checked). */
const CSRF_EXEMPT = new Set([
  '/api/auth/login',
  '/api/auth/mfa',
  '/api/auth/enroll',
  '/api/auth/passkey/options',
  '/api/auth/passkey/verify',
  '/api/auth/logout',
  '/api/setup',
]);

const QUIET_PREFIXES = ['/img/', '/api/preview/play/', '/api/subsonic/', '/api/cast/s/', '/api/cast/a/', '/assets/', '/healthz', '/api/events'];

export function createFastify(cfg: StaticConfig): FastifyInstance {
  const opts: FastifyServerOptions = {
    logger: {
      level: cfg.logLevel,
      stream: teeStream,
      redact: {
        paths: [
          'req.headers.cookie',
          'req.headers.authorization',
          'req.headers["x-api-key"]',
          'req.headers["x-csrf-token"]',
          'res.headers["set-cookie"]',
          '*.password',
          '*.token',
          '*.subsonicToken',
          '*.apiKey',
        ],
        censor: '[redacted]',
      },
    },
    trustProxy: cfg.trustProxy,
    bodyLimit: 1024 * 1024,
    logController: new LogController({ disableRequestLogging: true }),
    requestIdHeader: false,
    return503OnClosing: true,
    routerOptions: { maxParamLength: 1300 },
  };
  return Fastify(opts);
}

export async function configureApp(app: FastifyInstance, ctx: Ctx): Promise<void> {
  const publicUrl = () => ctx.settings.get('publicUrl');

  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    max: 1200,
    timeWindow: '1 minute',
    hook: 'onRequest',
    errorResponseBuilder: (_req, context) => ({
      statusCode: 429,
      error: 'rate_limited',
      message: `Slow down a little — try again in ${Math.ceil(context.ttl / 1000)}s.`,
    }),
  });
  await registerSecurityHeaders(app, { https: publicUrl().startsWith('https://') });

  // Who is calling? (cookie or bearer)
  app.addHook('onRequest', async (req) => {
    if (req.url.startsWith('/api/') || req.url.startsWith('/img/')) {
      req.auth = ctx.sessions.resolve(req) ?? undefined;
    }
  });

  // Scope "in your library" lookups to the Navidrome libraries this person can see.
  app.addHook('onRequest', (req, _reply, done) => {
    libraryScope.run({ userId: req.auth?.user.id ?? null }, done);
  });

  // Cross-site request defenses for anything that changes state.
  app.addHook('preHandler', async (req) => {
    const m = req.method;
    if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS' || !req.url.startsWith('/api/')) return;
    const site = req.headers['sec-fetch-site'];
    if (site === 'cross-site') throw forbidden('Cross-site request blocked.');
    const origin = req.headers.origin;
    if (origin) {
      const allowed = new Set<string>([`${req.protocol}://${req.headers.host ?? ''}`]);
      const pub = publicUrl();
      if (pub) {
        try {
          allowed.add(new URL(pub).origin);
        } catch {
          /* ignore bad setting */
        }
      }
      if (!allowed.has(origin)) throw forbidden('Cross-site request blocked.');
    }
    const pathOnly = req.url.split('?')[0]!;
    if (CSRF_EXEMPT.has(pathOnly)) return;
    if (req.auth && !Sessions.csrfOk(req.auth, req.headers['x-csrf-token'])) {
      throw new AppError(403, 'csrf', 'Your session needs a refresh — reload the page.');
    }
  });

  app.addHook('onResponse', async (req, reply) => {
    // Cast keys travel in the path; keep them out of the log.
    const url = req.url.split('?')[0]!.replace(/^(\/api\/cast\/[sa]\/)[^/]+/, '$1[key]');
    if (url.startsWith('/api/')) ctx.diagnostics?.record(`${req.method} ${url.startsWith('/api/subsonic/') || !req.routeOptions.url ? url : req.routeOptions.url}`, reply.statusCode, reply.elapsedTime);
    if (QUIET_PREFIXES.some((p) => url.startsWith(p)) && reply.statusCode < 500) return;
    const line = { method: req.method, url, status: reply.statusCode, ms: Math.round(reply.elapsedTime), user: req.auth?.user.username };
    if (reply.statusCode >= 500) req.log.warn(line, 'request failed');
    else req.log.debug(line, 'request');
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      if (err.status >= 500) req.log.warn({ err: err.message, code: err.code }, 'upstream/app error');
      return reply.code(err.status).send({ error: err.code, message: err.message, details: err.details });
    }
    const e = err as { statusCode?: number; code?: string; message: string; validation?: unknown };
    if (e.statusCode === 429) return reply.code(429).send({ error: 'rate_limited', message: e.message });
    if (e.validation || e.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' || e.code === 'FST_ERR_CTP_EMPTY_JSON_BODY' || (e.statusCode && e.statusCode < 500)) {
      return reply.code(e.statusCode && e.statusCode < 500 ? e.statusCode : 400).send({ error: 'bad_request', message: 'That request didn’t look right.' });
    }
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: 'internal', message: 'Something went wrong on our side.' });
  });

  registerAuthRoutes(app, ctx);
  registerCatalogRoutes(app, ctx);
  registerRequestRoutes(app, ctx);
  registerMediaRoutes(app, ctx);
  registerDiscoverRoutes(app, ctx);
  registerLibraryRoutes(app, ctx);
  registerAdminRoutes(app, ctx);
  registerLibToolsRoutes(app, ctx);
  registerBackupRoutes(app, ctx);
  registerHouseholdRoutes(app, ctx);
  registerRadioRoutes(app, ctx);
  registerConnectRoutes(app, ctx);
  registerEqRoutes(app, ctx);
  registerDiagnosticsRoutes(app, ctx);
  registerMiscRoutes(app, ctx);
  registerSubsonicRoutes(app, ctx);
  registerCastRoutes(app, ctx);
  registerSmartRoutes(app, ctx);

  // The web app
  const webDir = ctx.cfg.webDir;
  const hasWeb = existsSync(path.join(webDir, 'index.html'));
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: webDir,
      prefix: '/',
      wildcard: true,
      index: false,
      setHeaders: (res, filePath) => {
        const rel = path.relative(webDir, filePath);
        if (rel.startsWith('assets')) res.header('cache-control', 'public, max-age=31536000, immutable');
        else res.header('cache-control', 'no-cache');
        if (rel === 'sw.js') res.header('service-worker-allowed', '/');
      },
    });
    app.get('/', (_req, reply) => {
      reply.header('cache-control', 'no-cache');
      return reply.type('text/html; charset=utf-8').sendFile('index.html');
    });
  }

  app.setNotFoundHandler((req, reply) => {
    const url = req.url.split('?')[0]!;
    if (url.startsWith('/api/') || url.startsWith('/img/') || url === '/healthz') {
      return reply.code(404).send({ error: 'not_found', message: 'Not found.' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply.code(404).send({ error: 'not_found', message: 'Not found.' });
    // Missing build assets must never fall back to HTML (strict MIME checks would fail confusingly).
    if (url.startsWith('/assets/') || /\.[a-z0-9]{2,5}$/i.test(url)) {
      return reply.code(404).type('text/plain').send('Not found');
    }
    if (!hasWeb) return reply.code(503).type('text/plain').send('Tidepool web app is not built. Run `npm run build`.');
    reply.header('cache-control', 'no-cache');
    return reply.type('text/html; charset=utf-8').sendFile('index.html');
  });
}
