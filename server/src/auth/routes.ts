import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { LoginResult, SecurityOverview } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { isoIn, nowIso, parseJson } from '../db/index.js';
import { randomToken, seal, sha256, tryUnseal } from '../lib/crypto.js';
import { AppError, badRequest, forbidden, notFound, tooMany, unauthorized } from '../lib/errors.js';
import { LoginThrottle } from '../security/throttle.js';
import { isAdminNetwork, requireUser } from '../security/guards.js';
import type { AuthContext, UserRow } from '../security/sessions.js';
import { isNative, parse } from '../routes/util.js';
import { Passkeys } from './passkeys.js';
import { consumeRecoveryCode, newRecoveryCodes, newSecret, otpauthUrl, qrSvg, verifyTotp } from './totp.js';

const FRESH_MS = 10 * 60_000;
const PENDING_MS = 5 * 60_000;

const loginBody = z.object({ username: z.string().trim().min(1).max(128), password: z.string().min(1).max(512) }).strict();
const codeBody = z.object({ token: z.string().min(20).max(200), code: z.string().trim().min(6).max(20) }).strict();

interface PendingRow {
  id: string;
  user_id: string;
  purpose: string;
  data: string | null;
  attempts: number;
  expires_at: string;
}

export function registerAuthRoutes(app: FastifyInstance, ctx: Ctx): void {
  const passkeys = new Passkeys(ctx);
  const audit = (req: FastifyRequest, action: string, user?: Pick<UserRow, 'id' | 'username'> | null, detail?: unknown) =>
    ctx.audit.log({ userId: user?.id, username: user?.username, ip: req.ip, action, detail });

  /* ------------------------------------------------------------- helpers */

  function pending(userId: string, purpose: string, data: string | null): string {
    const token = randomToken(32);
    ctx.db.run('DELETE FROM pending_auth WHERE user_id = ? AND purpose = ?', userId, purpose);
    ctx.db.run('INSERT INTO pending_auth (id, user_id, purpose, data, attempts, expires_at) VALUES (?, ?, ?, ?, 0, ?)', sha256(token), userId, purpose, data, isoIn(PENDING_MS));
    return token;
  }

  function takePending(token: string, purpose: string): PendingRow {
    const row = ctx.db.get<PendingRow>('SELECT * FROM pending_auth WHERE id = ?', sha256(token));
    if (!row || row.purpose !== purpose || Date.parse(row.expires_at) < Date.now()) throw unauthorized('That sign-in step expired. Start again.');
    if (row.attempts >= 5) {
      ctx.db.run('DELETE FROM pending_auth WHERE id = ?', row.id);
      throw tooMany('Too many wrong codes. Start again.');
    }
    return row;
  }

  function failPending(row: PendingRow): never {
    ctx.db.run('UPDATE pending_auth SET attempts = attempts + 1 WHERE id = ?', row.id);
    throw new AppError(401, 'bad_code', 'That code didn’t work. Check your authenticator and try again.');
  }

  function startSession(req: FastifyRequest, reply: FastifyReply, user: UserRow, method: string): LoginResult & { token?: string } {
    const native = isNative(req);
    const { token, session } = ctx.sessions.create(user.id, method, req, native ? 'bearer' : 'cookie');
    if (!native) ctx.sessions.setCookie(reply, req, token);
    ctx.db.run('UPDATE users SET last_login_at = ?, last_seen_at = ? WHERE id = ?', nowIso(), nowIso(), user.id);
    audit(req, `login.ok.${method}`, user);
    // First sign-in after install: build the library index right away.
    if (!ctx.kv.get('library:lastSync') && !ctx.library.isSyncing) void ctx.scheduler.run('library-sync');
    void ctx.library.refreshUserLibraries(user.id);
    const fresh = ctx.users.get(user.id)!;
    const me = ctx.users.buildMe({ user: fresh, session, via: native ? 'bearer' : 'cookie' }, req);
    return native ? { status: 'ok', me, token } : { status: 'ok', me };
  }

  function isFresh(auth: AuthContext): boolean {
    const t = Math.max(Date.parse(auth.session.created_at), auth.session.reauth_at ? Date.parse(auth.session.reauth_at) : 0);
    return Date.now() - t < FRESH_MS;
  }

  function requireFresh(auth: AuthContext): void {
    if (!isFresh(auth)) throw new AppError(403, 'reauth_required', 'Please confirm your password first.');
  }

  async function enrollPayload(user: UserRow): Promise<LoginResult> {
    const secret = newSecret();
    const url = otpauthUrl(secret, user.username);
    const token = pending(user.id, 'enroll', seal(secret, 'totp'));
    return { status: 'enroll', enrollToken: token, secret, otpauthUrl: url, qrSvg: await qrSvg(url) };
  }

  /* ------------------------------------------------------------- public */

  app.get('/api/auth/config', async () => ({
    passkeys: passkeys.available,
    navidrome: ctx.navidrome.configured,
    tidarr: ctx.tidarr.configured,
  }));

  const authLimit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

  app.post('/api/auth/login', authLimit, async (req, reply) => {
    const body = parse(loginBody, req.body);
    const keys = LoginThrottle.keys(body.username, req.ip);
    const t = ctx.throttle.check(keys);
    if (t.locked) {
      reply.header('retry-after', String(t.retryAfterSec));
      throw tooMany(`Too many attempts. Try again in ${Math.ceil(t.retryAfterSec / 60)} minute${t.retryAfterSec > 60 ? 's' : ''}.`, t.retryAfterSec);
    }
    const nd = await ctx.navidrome.login(body.username, body.password);
    if (!nd) {
      const after = ctx.throttle.fail(keys);
      audit(req, 'login.fail', null, { username: body.username.slice(0, 64) });
      if (after.locked) reply.header('retry-after', String(after.retryAfterSec));
      throw new AppError(401, 'bad_credentials', 'That username and password didn’t match your Navidrome account.');
    }
    ctx.throttle.succeed([keys[0]!]);
    const user = ctx.users.upsertFromLogin(nd);
    if (user.totp_enabled) return { status: 'mfa', mfaToken: pending(user.id, 'mfa', null) } satisfies LoginResult;
    if (user.is_admin) {
      // First-time admin 2FA enrollment is trust-on-first-use, so it only happens from home.
      if (!isAdminNetwork(req, ctx.adminCidrs())) {
        audit(req, 'login.admin_enroll_blocked', user);
        throw new AppError(403, 'enroll_from_home', 'Admins need to set up two-step sign-in once from your home network or VPN.');
      }
      return enrollPayload(user);
    }
    return startSession(req, reply, user, 'password');
  });

  app.post('/api/auth/mfa', authLimit, async (req, reply) => {
    const body = parse(codeBody, req.body);
    const row = takePending(body.token, 'mfa');
    const user = ctx.users.get(row.user_id);
    if (!user?.totp_enabled) throw unauthorized();
    const secret = tryUnseal(user.totp_secret, 'totp');
    if (!secret) throw unauthorized();
    const code = body.code.replace(/\s+/g, '');
    if (/^\d{6}$/.test(code)) {
      const v = verifyTotp(secret, code, user.totp_last_step);
      if (!v.ok) failPending(row);
      ctx.db.run('UPDATE users SET totp_last_step = ? WHERE id = ?', v.step, user.id);
    } else {
      const remaining = consumeRecoveryCode(parseJson<string[]>(user.recovery_codes, []), code);
      if (!remaining) failPending(row);
      ctx.db.run('UPDATE users SET recovery_codes = ? WHERE id = ?', JSON.stringify(remaining), user.id);
      audit(req, 'mfa.recovery_used', user, { remaining: remaining.length });
    }
    ctx.db.run('DELETE FROM pending_auth WHERE id = ?', row.id);
    return startSession(req, reply, user, 'password+totp');
  });

  app.post('/api/auth/enroll', authLimit, async (req, reply) => {
    const body = parse(codeBody, req.body);
    const row = takePending(body.token, 'enroll');
    const user = ctx.users.get(row.user_id);
    const secret = tryUnseal(row.data, 'totp');
    if (!user || !secret) throw unauthorized();
    const v = verifyTotp(secret, body.code, 0);
    if (!v.ok) failPending(row);
    const { codes, hashes } = newRecoveryCodes();
    ctx.db.run(
      'UPDATE users SET totp_secret = ?, totp_enabled = 1, totp_last_step = ?, recovery_codes = ? WHERE id = ?',
      seal(secret, 'totp'),
      v.step,
      JSON.stringify(hashes),
      user.id,
    );
    ctx.db.run('DELETE FROM pending_auth WHERE id = ?', row.id);
    audit(req, 'mfa.enrolled', user);
    return { ...startSession(req, reply, ctx.users.get(user.id)!, 'password+totp'), recoveryCodes: codes };
  });

  app.post('/api/auth/passkey/options', authLimit, async () => passkeys.authenticationOptions());

  app.post('/api/auth/passkey/verify', authLimit, async (req, reply) => {
    const body = parse(z.object({ challengeId: z.string().min(10).max(100), response: z.record(z.string(), z.unknown()) }).strict(), req.body);
    let user: UserRow;
    try {
      user = await passkeys.authenticate(body.challengeId, body.response as never);
    } catch (err) {
      ctx.throttle.fail([`i:${req.ip}`]);
      audit(req, 'login.fail.passkey', null);
      throw err;
    }
    // Navidrome stays the source of truth: a removed or password-changed account can't ride a passkey.
    const state = await ctx.users.revalidate(user);
    if (state === 'invalid') {
      audit(req, 'login.passkey.reauth', user);
      throw new AppError(401, 'reauth_required', 'Your Navidrome password changed. Sign in with it once to keep using your passkey.');
    }
    return startSession(req, reply, ctx.users.get(user.id)!, 'passkey');
  });

  app.post('/api/auth/logout', async (req, reply) => {
    if (req.auth) {
      ctx.sessions.revoke(req.auth.session.id);
      audit(req, 'logout', req.auth.user);
    }
    ctx.sessions.clearCookie(reply);
    return { ok: true };
  });

  app.post('/api/auth/reauth', authLimit, async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ password: z.string().min(1).max(512) }).strict(), req.body);
    const keys = LoginThrottle.keys(auth.user.username, req.ip);
    if (ctx.throttle.check(keys).locked) throw tooMany('Too many attempts. Try again later.');
    const nd = await ctx.navidrome.login(auth.user.username, body.password);
    if (!nd || nd.id !== auth.user.id) {
      ctx.throttle.fail(keys);
      throw new AppError(401, 'bad_credentials', 'That password didn’t match.');
    }
    ctx.throttle.succeed([keys[0]!]);
    ctx.users.upsertFromLogin(nd);
    ctx.db.run('UPDATE sessions SET reauth_at = ? WHERE id = ?', nowIso(), auth.session.id);
    return { ok: true };
  });

  /* ------------------------------------------------------------- me */

  app.get('/api/me', async (req) => {
    const user = requireUser(req);
    // Casting learns Tidepool's home address from the address the apps use at home.
    ctx.cast.noteOrigin(`${req.protocol}://${req.headers.host ?? ''}`);
    return ctx.users.buildMe(user, req);
  });

  app.patch('/api/me/prefs', async (req) => {
    const auth = requireUser(req);
    return ctx.users.updatePrefs(auth.user, req.body);
  });

  app.get('/api/me/security', async (req): Promise<SecurityOverview> => {
    const auth = requireUser(req);
    const sessions = ctx.db.all<{ id: string; device: string | null; ip: string | null; created_at: string; last_seen_at: string; method: string }>(
      'SELECT id, device, ip, created_at, last_seen_at, method FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC',
      auth.user.id,
    );
    return {
      sessions: sessions.map((s) => ({
        id: s.id.slice(0, 16),
        current: s.id === auth.session.id,
        device: s.device ?? 'Unknown device',
        ip: s.ip,
        createdAt: s.created_at,
        lastSeenAt: s.last_seen_at,
        method: s.method,
      })),
      passkeys: passkeys.list(auth.user.id),
      totp: {
        enabled: !!auth.user.totp_enabled,
        required: !!auth.user.is_admin,
        recoveryRemaining: parseJson<string[]>(auth.user.recovery_codes, []).length,
      },
    };
  });

  app.delete<{ Params: { id: string } }>('/api/me/sessions/:id', async (req) => {
    const auth = requireUser(req);
    const prefix = req.params.id;
    if (!/^[0-9a-f]{16}$/.test(prefix)) throw badRequest('Bad session id.');
    const row = ctx.db.get<{ id: string }>("SELECT id FROM sessions WHERE user_id = ? AND substr(id, 1, 16) = ?", auth.user.id, prefix);
    if (!row) throw notFound('Session not found.');
    ctx.sessions.revoke(row.id);
    audit(req, 'session.revoke', auth.user);
    return { ok: true };
  });

  app.post('/api/me/sessions/revoke-others', async (req) => {
    const auth = requireUser(req);
    const n = ctx.sessions.revokeAllForUser(auth.user.id, auth.session.id);
    audit(req, 'session.revoke_others', auth.user, { count: n });
    return { revoked: n };
  });

  app.post('/api/me/passkeys/options', async (req) => {
    const auth = requireUser(req);
    requireFresh(auth);
    return passkeys.registrationOptions(auth.user);
  });

  app.post('/api/me/passkeys', async (req) => {
    const auth = requireUser(req);
    requireFresh(auth);
    const body = parse(
      z.object({ challengeId: z.string().min(10).max(100), response: z.record(z.string(), z.unknown()), name: z.string().max(60).default('') }).strict(),
      req.body,
    );
    const pk = await passkeys.register(auth.user, body.challengeId, body.response as never, body.name);
    audit(req, 'passkey.add', auth.user, { name: pk.name });
    return pk;
  });

  app.patch<{ Params: { id: string } }>('/api/me/passkeys/:id', async (req) => {
    const auth = requireUser(req);
    const body = parse(z.object({ name: z.string().min(1).max(60) }).strict(), req.body);
    passkeys.rename(auth.user.id, req.params.id, body.name);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/me/passkeys/:id', async (req) => {
    const auth = requireUser(req);
    requireFresh(auth);
    if (!passkeys.remove(auth.user.id, req.params.id)) throw notFound('Passkey not found.');
    audit(req, 'passkey.remove', auth.user);
    return { ok: true };
  });

  app.post('/api/me/totp/setup', async (req) => {
    const auth = requireUser(req);
    requireFresh(auth);
    const secret = newSecret();
    const url = otpauthUrl(secret, auth.user.username);
    return { token: pending(auth.user.id, 'totp-setup', seal(secret, 'totp')), secret, otpauthUrl: url, qrSvg: await qrSvg(url) };
  });

  app.post('/api/me/totp/confirm', async (req) => {
    const auth = requireUser(req);
    const body = parse(codeBody, req.body);
    const row = takePending(body.token, 'totp-setup');
    if (row.user_id !== auth.user.id) throw forbidden();
    const secret = tryUnseal(row.data, 'totp');
    if (!secret) throw unauthorized();
    const v = verifyTotp(secret, body.code, 0);
    if (!v.ok) failPending(row);
    const { codes, hashes } = newRecoveryCodes();
    ctx.db.run(
      'UPDATE users SET totp_secret = ?, totp_enabled = 1, totp_last_step = ?, recovery_codes = ? WHERE id = ?',
      seal(secret, 'totp'),
      v.step,
      JSON.stringify(hashes),
      auth.user.id,
    );
    ctx.db.run('DELETE FROM pending_auth WHERE id = ?', row.id);
    audit(req, 'mfa.enrolled', auth.user);
    return { recoveryCodes: codes };
  });

  app.post('/api/me/totp/recovery', async (req) => {
    const auth = requireUser(req);
    requireFresh(auth);
    if (!auth.user.totp_enabled) throw badRequest('Turn on two-step sign-in first.');
    const { codes, hashes } = newRecoveryCodes();
    ctx.db.run('UPDATE users SET recovery_codes = ? WHERE id = ?', JSON.stringify(hashes), auth.user.id);
    audit(req, 'mfa.recovery_regenerated', auth.user);
    return { recoveryCodes: codes };
  });

  app.delete('/api/me/totp', async (req) => {
    const auth = requireUser(req);
    requireFresh(auth);
    if (auth.user.is_admin) throw forbidden('Admins must keep two-step sign-in on.');
    ctx.db.run('UPDATE users SET totp_secret = NULL, totp_enabled = 0, recovery_codes = NULL WHERE id = ?', auth.user.id);
    audit(req, 'mfa.disabled', auth.user);
    return { ok: true };
  });
}
