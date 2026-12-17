import { LEGACY_SETTING_ENV, loadConfig, VERSION } from './config.js';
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
import { TidarrPool } from './services/tidarrs.js';
import { TidalCatalog } from './integrations/tidal.js';
import { NavidromeClient } from './integrations/navidrome.js';
import { UserService } from './services/users.js';
import { LibraryService } from './services/library.js';
import { RequestService } from './services/requests.js';
import { CatalogService } from './services/catalog.js';
import { PreviewService } from './services/preview.js';
import { ImageService } from './services/images.js';
import { ArtistImageService } from './services/artistImages.js';
import { PushService } from './services/push.js';
import { DiscoveryService } from './services/discovery.js';
import { FollowService } from './services/follows.js';
import { MirrorService } from './services/mirrors.js';
import { AppendService } from './services/appends.js';
import { CastService } from './cast/service.js';
import { PlaylistSongs } from './services/playlistSongs.js';
import { SmartPlaylistService } from './services/smartPlaylists.js';
import { ImportService } from './services/imports.js';
import { CollectionService } from './services/collection.js';
import { LinkService } from './services/links.js';
import { configureApp, createFastify } from './app.js';
import { registerJobs } from './jobs.js';
import { LibraryToolsService } from './services/libtools/service.js';
import { applyPendingRestore, BackupService, RESTART_CODE } from './services/backups.js';
import { HouseholdService } from './services/household.js';
import { RadioService } from './services/radio.js';
import { ConnectHub } from './services/connect.js';
import { DiagnosticsService } from './services/diagnostics.js';
import { AutoEqService } from './services/autoeq.js';

async function main(): Promise<void> {
  const cfg = loadConfig();
  const restored = applyPendingRestore(cfg.configDir);
  initSecretKey(cfg.configDir);
  const db = new Db(cfg.dbPath);
  const settings = new Settings(db, cfg.lockedOverrides);
  const app = createFastify(cfg);
  const seeded = settings.seedFromEnv(cfg.legacyEnv);
  const tidarrs = new TidarrPool(db);
  const tidarrSeed = tidarrs.bootstrap(settings, cfg.legacyEnv);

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

  const tidarr = tidarrs.catalog;
  Object.assign(ctx, {
    tidarr,
    tidarrs,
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
    cast: new CastService(ctx),
    smart: new SmartPlaylistService(ctx),
    playlistSongs: new PlaylistSongs(ctx),
  } satisfies Partial<Ctx>);
  ctx.libtools = new LibraryToolsService(ctx);
  ctx.artistImages = new ArtistImageService(ctx);
  ctx.backups = new BackupService(ctx);
  ctx.household = new HouseholdService(ctx);
  ctx.radio = new RadioService(ctx);
  ctx.connect = new ConnectHub(ctx);
  ctx.autoeq = new AutoEqService(ctx);
  ctx.diagnostics = new DiagnosticsService(ctx);
  ctx.diagnostics.start();
  // Log what broke into the diagnostics report, then stop as Node would (the supervisor or Docker restarts it).
  const fatal = (kind: string) => (err: unknown) => {
    ctx.diagnostics.noteFatal(kind, err);
    setTimeout(() => process.exit(1), 200).unref();
  };
  process.on('uncaughtException', fatal('error'));
  process.on('unhandledRejection', fatal('rejected promise'));
  if (restored) app.log.warn(`Backup: ${restored}.`);

  ctx.push.init();
  ctx.sessions.purgeExpired();
  ctx.imports.recover();
  setTimeout(() => void ctx.smart.sweep(), 15_000).unref();
  tidarrs.onChange(() => ctx.tidal.clear());

  const legacyNames = (keys: string[]) => keys.map((k) => LEGACY_SETTING_ENV[k]).filter(Boolean);
  const imported = [...legacyNames(seeded.imported), ...(tidarrSeed.imported ? ['TIDARR_URL'] : [])];
  const ignored = [...legacyNames(seeded.ignored), ...(tidarrSeed.ignoredEnv ? ['TIDARR_URL', 'TIDARR_API_KEY'] : [])];
  if (imported.length) app.log.info({ variables: imported }, 'Copied these container variables into Admin → Settings. You can remove them from the container now.');
  if (ignored.length) app.log.warn({ variables: ignored }, 'These container variables are ignored: the values in Admin → Settings are used instead. Remove them from the container.');

  await configureApp(app, ctx);
  registerJobs(ctx);
  ctx.requests.start();

  const shutdown = async (signal: string, code = 0) => {
    app.log.info({ signal }, code === RESTART_CODE ? 'restarting' : 'shutting down');
    ctx.scheduler.stop();
    ctx.requests.stop();
    ctx.sse.close();
    ctx.cast.close();
    ctx.diagnostics.stop();
    try {
      await app.close();
    } finally {
      db.close();
      process.exit(code);
    }
  };
  ctx.restart = () => void shutdown('restart', RESTART_CODE);
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ port: cfg.port, host: cfg.host });
  app.log.info(
    {
      version: VERSION,
      tidarr: tidarrs.configured ? `${tidarrs.ids().length} configured` : 'not configured',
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
