import { loadConfig, VERSION } from './config.js';
import type { Ctx } from './context.js';
import { Db } from './db/index.js';
import { Settings } from './db/settings.js';
import { initSecretKey } from './lib/crypto.js';
import { KvCache } from './lib/cache.js';
import { SseHub } from './lib/sse.js';
import { Scheduler } from './lib/scheduler.js';
import { Audit } from './security/audit.js';
import { Sessions } from './security/sessions.js';
import { LoginThrottle } from './security/throttle.js';
import { adminCidrs } from './security/guards.js';
import { TidarrClient } from './integrations/tidarr.js';
import { TidalCatalog } from './integrations/tidal.js';
import { NavidromeClient } from './integrations/navidrome.js';
import { UserService } from './services/users.js';
import { LibraryService } from './services/library.js';
import { RequestService } from './services/requests.js';
import { CatalogService } from './services/catalog.js';
import { PreviewService } from './services/preview.js';
import { ImageService } from './services/images.js';
import { PushService } from './services/push.js';
import { DiscoveryService } from './services/discovery.js';
import { FollowService } from './services/follows.js';
import { MirrorService } from './services/mirrors.js';
import { AppendService } from './services/appends.js';
import { ImportService } from './services/imports.js';
import { CollectionService } from './services/collection.js';
import { LinkService } from './services/links.js';
import { configureApp, createFastify } from './app.js';
import { registerJobs } from './jobs.js';

async function main(): Promise<void> {
  const cfg = loadConfig();
  initSecretKey(cfg.configDir);
  const db = new Db(cfg.dbPath);
  const settings = new Settings(db, cfg.env_overrides);
  const app = createFastify(cfg);

  const ctx = {} as Ctx;
  Object.assign(ctx, {
    cfg,
    db,
    settings,
    log: app.log,
    audit: new Audit(db),
    sessions: new Sessions(db),
    throttle: new LoginThrottle(db),
    sse: new SseHub(),
    kv: new KvCache(db),
    scheduler: new Scheduler(db, app.log, cfg.tz),
    adminCidrs: () => adminCidrs(settings.get('adminCidrs'), cfg.defaultAdminCidrs),
  } satisfies Partial<Ctx>);

  const tidarr = new TidarrClient(() => ({ url: settings.get('tidarrUrl'), apiKey: settings.get('tidarrApiKey') }));
  Object.assign(ctx, {
    tidarr,
    tidal: new TidalCatalog(tidarr),
    navidrome: new NavidromeClient(() => settings.get('navidromeUrl')),
  } satisfies Partial<Ctx>);

  Object.assign(ctx, {
    users: new UserService(ctx),
    library: new LibraryService(ctx),
    requests: new RequestService(ctx),
    catalog: new CatalogService(ctx),
    preview: new PreviewService(ctx),
    images: new ImageService(ctx),
    push: new PushService(ctx),
    discovery: new DiscoveryService(ctx),
    follows: new FollowService(ctx),
    mirrors: new MirrorService(ctx),
    appends: new AppendService(ctx),
    imports: new ImportService(ctx),
    collection: new CollectionService(ctx),
    links: new LinkService(ctx),
  } satisfies Partial<Ctx>);

  ctx.push.init();
  ctx.sessions.purgeExpired();
  ctx.imports.recover();
  settings.onChange((keys) => {
    if (keys.some((k) => k.startsWith('tidarr'))) ctx.tidal.clear();
  });

  await configureApp(app, ctx);
  registerJobs(ctx);
  ctx.requests.start();

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    ctx.scheduler.stop();
    ctx.requests.stop();
    ctx.sse.close();
    try {
      await app.close();
    } finally {
      db.close();
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ port: cfg.port, host: cfg.host });
  app.log.info(
    {
      version: VERSION,
      tidarr: tidarr.configured ? 'configured' : 'not configured',
      navidrome: ctx.navidrome.configured ? 'configured' : 'not configured',
      publicUrl: settings.get('publicUrl') || '(unset — passkeys disabled)',
    },
    '🌊 Tidepool is up',
  );
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Tidepool failed to start:', err);
  process.exit(1);
});
