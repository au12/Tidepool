import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AdminStatus, AdminUser, AuditEntry, TidarrInstance } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { VERSION } from '../config.js';
import { SETTING_DEFS, type SettingKey } from '../db/settings.js';
import { badRequest, conflict, forbidden } from '../lib/errors.js';
import { parseCidrList } from '../lib/ip.js';
import { isAdminNetwork, requireAdmin, requireAdminNetwork } from '../security/guards.js';
import { http } from '../lib/http.js';
import { parse } from './util.js';

const urlish = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === '' || /^https?:\/\/[^\s]+$/.test(v), 'Must be an http(s) URL');

const settingsBody = z
  .object({
    publicUrl: urlish,
    navidromeUrl: urlish,
    navidromePublicUrl: urlish,
    listenUrlTemplate: z.string().trim().max(500),
    navidromeServiceUser: z.string().trim().max(128),
    navidromeServicePassword: z.string().max(512),
    triggerScan: z.boolean(),
    previewQuality: z.enum(['LOW', 'HIGH', 'LOSSLESS']),
    memberMaxTracks: z.number().int().min(1).max(5000),
    memberDailyRequests: z.number().int().min(1).max(10000),
    memberArtistNeedsApproval: z.boolean(),
    adminCidrs: z.string().trim().max(1000),
    spotifyClientId: z.string().trim().max(200),
    spotifyClientSecret: z.string().max(200),
    lastfmApiKey: z.string().max(200),
    tidalClientId: z.string().trim().max(200),
    tidalClientSecret: z.string().max(200),
    discogsUserAgent: z.string().trim().max(200),
    libraryFolders: z.string().max(4000),
    autoMergeAlbums: z.boolean(),
    autoGenreRules: z.boolean(),
    libraryTidarrs: z.string().max(4000),
    fillLyrics: z.boolean(),
    libTrashDays: z.number().int().min(0).max(3650),
    debugMode: z.boolean(),
    fillArtistImages: z.boolean(),
    autoGrabMonthlyCap: z.number().int().min(0).max(1000),
    homeUrl: urlish,
    autoBackups: z.boolean(),
    castBaseUrl: z.string().trim().max(300).refine((v) => !v || /^https?:\/\/[^\s/]+(\/.*)?$/i.test(v), 'Use a full address like http://10.0.10.14:8433'),
  })
  .partial()
  .strict();

export function registerAdminRoutes(app: FastifyInstance, ctx: Ctx): void {
  const lan = (req: Parameters<typeof requireAdminNetwork>[0]) => requireAdminNetwork(req, ctx.adminCidrs());

  /* -------- approvals: allowed from anywhere (admin + 2FA already required) */
  app.get('/api/admin/approvals', async (req) => {
    requireAdmin(req);
    return ctx.requests.list({ status: ['pending_approval'], limit: 200 });
  });

  app.post<{ Params: { id: string } }>('/api/admin/approvals/:id', async (req) => {
    const auth = requireAdmin(req);
    const body = parse(z.object({ approve: z.boolean(), note: z.string().max(200).optional() }).strict(), req.body);
    return ctx.requests.decide(auth.user, req.params.id, body.approve, body.note);
  });

  app.post('/api/admin/approvals/all', async (req) => {
    const auth = requireAdmin(req);
    const body = parse(z.object({ approve: z.boolean() }).strict(), req.body);
    const pending = ctx.requests.list({ status: ['pending_approval'], limit: 500 });
    for (const p of pending) await ctx.requests.decide(auth.user, p.id, body.approve).catch(() => {});
    return { handled: pending.length };
  });

  /* -------- everything below is LAN/VPN only */
  app.get('/api/admin/settings', async (req) => {
    lan(req);
    return ctx.settings.toAdmin();
  });

  app.put('/api/admin/settings', async (req) => {
    const auth = lan(req);
    const body = parse(settingsBody, req.body);
    const values: Partial<Record<SettingKey, string | number | boolean>> = {};
    for (const [k, v] of Object.entries(body) as [SettingKey, string | number | boolean][]) {
      if (!(k in SETTING_DEFS)) continue;
      // Masked secrets come back unchanged from the form: keep the stored value.
      if (ctx.settings.isSecret(k) && v === '••••••••') continue;
      values[k] = typeof v === 'string' && k.endsWith('Url') ? v.replace(/\/+$/, '') : v;
    }
    if (typeof values.adminCidrs === 'string' && values.adminCidrs) {
      const parsed = parseCidrList(values.adminCidrs);
      if (!parsed.length) throw badRequest('Admin networks must be CIDRs like 10.0.10.0/24.');
      const next = parsed;
      if (!next.some((c) => isAdminNetwork(req, [c]))) throw conflict('That list would lock you out — include the network you’re on now.');
    }
    const changed = ctx.settings.set(values);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'settings.update', detail: { changed } });
    return ctx.settings.toAdmin();
  });

  /* -------- tidarr instances (download engines), each usually with its own music folder */
  const tidarrBody = z
    .object({
      name: z.string().trim().min(1).max(60),
      url: urlish.refine((v) => v.length > 0, 'Required'),
      apiKey: z.string().max(200).optional(),
      isDefault: z.boolean().optional(),
    })
    .strict();

  app.get('/api/admin/tidarr', async (req): Promise<TidarrInstance[]> => {
    lan(req);
    return ctx.tidarrs.list();
  });

  app.post('/api/admin/tidarr', async (req): Promise<TidarrInstance> => {
    const auth = lan(req);
    const body = parse(tidarrBody, req.body);
    const created = ctx.tidarrs.add(body);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'tidarr.add', detail: { id: created.id, name: created.name, url: created.url } });
    return created;
  });

  app.put<{ Params: { id: string } }>('/api/admin/tidarr/:id', async (req): Promise<TidarrInstance> => {
    const auth = lan(req);
    const body = parse(tidarrBody.partial().strict(), req.body);
    const updated = ctx.tidarrs.update(req.params.id, body);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'tidarr.update', detail: { id: updated.id, name: updated.name, changed: Object.keys(body) } });
    return updated;
  });

  app.delete<{ Params: { id: string } }>('/api/admin/tidarr/:id', async (req) => {
    const auth = lan(req);
    const name = ctx.tidarrs.name(req.params.id);
    ctx.tidarrs.remove(req.params.id);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'tidarr.remove', detail: { id: req.params.id, name } });
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/admin/tidarr/:id/test', async (req) => {
    lan(req);
    if (!ctx.tidarrs.name(req.params.id)) throw badRequest('That tidarr doesn’t exist.');
    return ctx.tidarrs.client(req.params.id).health();
  });

  app.put<{ Params: { id: string } }>('/api/admin/users/:id/role', async (req) => {
    const auth = lan(req);
    const body = parse(z.object({ admin: z.boolean().nullable() }).strict(), req.body);
    const u = ctx.users.setAdmin(auth.user, req.params.id, body.admin);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'admin.user_role', detail: { target: u.username, admin: !!u.is_admin, override: body.admin } });
    ctx.sse.toAdmins({ type: 'approvals', pending: ctx.users.pendingApprovals() });
    return { ok: true, isAdmin: !!u.is_admin };
  });

  app.put<{ Params: { id: string } }>('/api/admin/users/:id/tidarr', async (req) => {
    const auth = lan(req);
    const body = parse(z.object({ instanceId: z.string().max(64).nullable() }).strict(), req.body);
    ctx.tidarrs.assignUser(req.params.id, body.instanceId);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'admin.user_tidarr', detail: { target: req.params.id, tidarr: ctx.tidarrs.name(body.instanceId) ?? 'default' } });
    return { ok: true };
  });

  app.post('/api/admin/test/:service', async (req) => {
    lan(req);
    const { service } = parse(z.object({ service: z.enum(['tidarr', 'navidrome']) }), req.params);
    if (service === 'tidarr') return ctx.tidarr.health();
    return ctx.navidrome.health(ctx.users.serviceCreds());
  });

  app.get('/api/admin/status', async (req): Promise<AdminStatus> => {
    lan(req);
    const instances = ctx.tidarrs.list();
    const [healths, navidrome] = await Promise.all([
      Promise.all(instances.map((i) => ctx.tidarrs.client(i.id).health())),
      ctx.navidrome.configured ? ctx.navidrome.health(ctx.users.serviceCreds()) : Promise.resolve({ ok: false, message: 'Not configured', latencyMs: 0 }),
    ]);
    const tidarrInstances = instances.map((i, n) => ({ id: i.id, name: i.name, isDefault: i.isDefault, health: healths[n]! }));
    const tidarr = tidarrInstances.find((i) => i.isDefault)?.health ?? { ok: false, message: 'Not configured', latencyMs: 0 };
    return { version: VERSION, tidarr, tidarrInstances, navidrome, library: ctx.library.stats(), jobs: ctx.scheduler.status() };
  });

  app.post('/api/admin/library/sync', async (req) => {
    const auth = lan(req);
    if (ctx.library.isSyncing) throw conflict('A library sync is already running.');
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'library.sync' });
    void ctx.scheduler.run('library-sync');
    return { ok: true };
  });

  app.get('/api/admin/artist-pictures', async (req) => {
    requireAdmin(req);
    return ctx.artistImages.status;
  });

  app.post('/api/admin/artist-pictures/run', async (req) => {
    requireAdmin(req);
    void ctx.artistImages.fill().catch((err) => ctx.log.warn({ err }, 'artist pictures failed'));
    return ctx.artistImages.status;
  });

  app.post('/api/admin/jobs/:name/run', async (req) => {
    const auth = lan(req);
    const { name } = parse(z.object({ name: z.string().regex(/^[\w-]{1,40}$/) }), req.params);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'job.run', detail: { name } });
    const started = ctx.scheduler.status().some((j) => j.name === name);
    if (!started) throw badRequest('Unknown job.');
    void ctx.scheduler.run(name);
    return { ok: true };
  });

  app.get('/api/admin/users', async (req): Promise<AdminUser[]> => {
    lan(req);
    return ctx.users.all().map((u) => ({
      id: u.id,
      username: u.username,
      name: u.name,
      isAdmin: !!u.is_admin,
      lastLoginAt: u.last_login_at,
      requests: ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM requests WHERE user_id = ?', u.id)?.n ?? 0,
      activeSessions: ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', u.id)?.n ?? 0,
      passkeys: ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', u.id)?.n ?? 0,
      totpEnabled: !!u.totp_enabled,
      credsValid: !!u.creds_valid,
      tidarrInstanceId: u.tidarr_instance_id ?? null,
      navidromeAdmin: !!u.nd_admin,
      adminOverride: u.admin_override === null || u.admin_override === undefined ? null : !!u.admin_override,
    }));
  });

  app.post<{ Params: { id: string } }>('/api/admin/users/:id/signout', async (req) => {
    const auth = lan(req);
    const n = ctx.sessions.revokeAllForUser(req.params.id);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'admin.user_signout', detail: { target: req.params.id, sessions: n } });
    return { revoked: n };
  });

  app.post<{ Params: { id: string } }>('/api/admin/users/:id/reset-2fa', async (req) => {
    const auth = lan(req);
    if (req.params.id === auth.user.id) throw forbidden('Reset your own two-step sign-in from Settings → Security.');
    ctx.db.run('UPDATE users SET totp_secret = NULL, totp_enabled = 0, recovery_codes = NULL WHERE id = ?', req.params.id);
    ctx.sessions.revokeAllForUser(req.params.id);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'admin.reset_2fa', detail: { target: req.params.id } });
    return { ok: true };
  });

  app.get('/api/admin/audit', async (req): Promise<AuditEntry[]> => {
    lan(req);
    const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(1000).default(200) }), req.query);
    return ctx.db
      .all<{ id: number; ts: string; username: string | null; ip: string | null; action: string; detail: string | null }>(
        'SELECT id, ts, username, ip, action, detail FROM audit_log ORDER BY id DESC LIMIT ?',
        q.limit,
      )
      .map((r) => ({ id: r.id, ts: r.ts, user: r.username, ip: r.ip, action: r.action, detail: r.detail }));
  });

  /* -------- first-run: point Tidepool at Navidrome from the LAN (only while unset) */
  app.get('/api/setup', async (req) => ({
    needsNavidrome: !ctx.navidrome.configured,
    fromAdminNetwork: isAdminNetwork(req, ctx.adminCidrs()),
  }));

  app.post('/api/setup', { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req) => {
    if (ctx.navidrome.configured) throw conflict('Already set up.');
    if (!isAdminNetwork(req, ctx.adminCidrs())) throw forbidden('First-time setup only works from your home network.');
    const body = parse(z.object({ navidromeUrl: urlish.refine((v) => v.length > 0, 'Required') }).strict(), req.body);
    const url = body.navidromeUrl.replace(/\/+$/, '');
    const res = await http(`${url}/rest/ping?f=json&v=1.16.1&c=Tidepool`, { service: 'navidrome', timeoutMs: 8_000 }).catch(() => null);
    if (!res || !res.ok) throw badRequest('Couldn’t reach Navidrome at that address.');
    await res.body?.cancel().catch(() => {});
    ctx.settings.set({ navidromeUrl: url });
    ctx.audit.log({ ip: req.ip, action: 'setup.navidrome', detail: { url } });
    return { ok: true };
  });
}
