import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DEFAULT_PREFS, SHUFFLE_STYLES, type Me, type UserPrefs } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { nowIso, parseJson } from '../db/index.js';
import { seal, tryUnseal } from '../lib/crypto.js';
import { NavidromeAuthError, NavidromeClient, type NdCreds, type NdLoginPayload } from '../integrations/navidrome.js';
import type { AuthContext, UserRow } from '../security/sessions.js';
import { isAdminNetwork } from '../security/guards.js';
import { badRequest, notFound } from '../lib/errors.js';

const prefsPatch = z
  .object({
    downloadOnLove: z.boolean(),
    previewQuality: z.enum(['auto', 'data-saver', 'high', 'lossless']),
    skipIntro: z.boolean(),
    theme: z.enum(['system', 'samurai', 'midnight', 'steel', 'classic']),
    streamQuality: z.enum(['original', '320', '192', '128']),
    streamQualityCellular: z.enum(['original', '320', '192', '128']),
    replayGain: z.enum(['off', 'track', 'album']),
    scrobble: z.boolean(),
    gapless: z.boolean(),
    reduceMotion: z.boolean(),
    listenbrainzUser: z
      .string()
      .trim()
      .max(64)
      .regex(/^[\w.\-]*$/)
      .nullable()
      .transform((v) => v || null),
    lastfmUser: z
      .string()
      .trim()
      .max(64)
      .regex(/^[\w.\-]*$/)
      .nullable()
      .transform((v) => v || null),
    notify: z
      .object({ digest: z.boolean(), ready: z.boolean(), releases: z.boolean(), approvals: z.boolean() })
      .partial(),
    digestDay: z.number().int().min(0).max(6),
    digestHour: z.number().int().min(0).max(23),
    followStarred: z.boolean(),
    shareListening: z.boolean(),
    autoplay: z.boolean(),
    shuffleStyle: z.enum(SHUFFLE_STYLES),
    carPlaylistId: z.string().trim().max(200).nullable(),
    timezone: z
      .string()
      .max(64)
      .nullable()
      .refine((tz) => {
        if (!tz) return true;
        try {
          new Intl.DateTimeFormat('en-US', { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, 'Unknown time zone'),
  })
  .partial()
  .strict();

export type PrefsPatch = z.infer<typeof prefsPatch>;

export class UserService {
  private serviceCredsCache: { key: string; creds: NdCreds } | null = null;

  constructor(private ctx: Ctx) {}

  get(id: string): UserRow | undefined {
    return this.ctx.db.get<UserRow>('SELECT * FROM users WHERE id = ?', id);
  }

  all(): UserRow[] {
    return this.ctx.db.all<UserRow>('SELECT * FROM users ORDER BY username');
  }

  /** Create or refresh the local user from a successful Navidrome sign-in. */
  upsertFromLogin(p: NdLoginPayload): UserRow {
    const now = nowIso();
    this.ctx.db.run(
      `INSERT INTO users (id, username, name, is_admin, nd_admin, nd_salt, nd_token, creds_valid, created_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET username = excluded.username, name = excluded.name,
         nd_admin = excluded.nd_admin, is_admin = COALESCE(users.admin_override, excluded.nd_admin),
         nd_salt = excluded.nd_salt, nd_token = excluded.nd_token, creds_valid = 1, last_login_at = excluded.last_login_at`,
      p.id,
      p.username,
      p.name || p.username,
      p.isAdmin,
      p.isAdmin,
      seal(p.subsonicSalt, 'nd-creds'),
      seal(p.subsonicToken, 'nd-creds'),
      now,
      now,
    );
    return this.get(p.id)!;
  }

  creds(user: UserRow): NdCreds | null {
    const salt = tryUnseal(user.nd_salt, 'nd-creds');
    const token = tryUnseal(user.nd_token, 'nd-creds');
    if (!salt || !token || !user.creds_valid) return null;
    return { username: user.username, salt, token };
  }

  markCredsInvalid(userId: string): void {
    this.ctx.db.run('UPDATE users SET creds_valid = 0 WHERE id = ?', userId);
  }

  /**
   * Re-validate a user against Navidrome using the stored subsonic token. Used on passkey
   * sign-in so a deleted or password-changed Navidrome account can't keep using Tidepool.
   */
  async revalidate(user: UserRow): Promise<'ok' | 'invalid' | 'unreachable'> {
    const creds = this.creds(user);
    if (!creds) return 'invalid';
    try {
      const info = await this.ctx.navidrome.getUser(creds, user.username);
      if (info) this.ctx.db.run('UPDATE users SET nd_admin = ?, is_admin = COALESCE(admin_override, ?) WHERE id = ?', info.adminRole, info.adminRole, user.id);
      else await this.ctx.navidrome.ping(creds);
      return 'ok';
    } catch (err) {
      if (err instanceof NavidromeAuthError) {
        this.markCredsInvalid(user.id);
        return 'invalid';
      }
      return 'unreachable';
    }
  }

  prefs(user: UserRow): UserPrefs {
    const stored = parseJson<Partial<UserPrefs>>(user.prefs, {});
    // Themes before 0.2 were just dark/light.
    const legacy = stored.theme as string | undefined;
    if (legacy === 'dark') stored.theme = 'samurai';
    else if (legacy === 'light') stored.theme = 'steel';
    return { ...DEFAULT_PREFS, ...stored, notify: { ...DEFAULT_PREFS.notify, ...(stored.notify ?? {}) } };
  }

  updatePrefs(user: UserRow, patch: unknown): UserPrefs {
    const parsed = prefsPatch.safeParse(patch);
    if (!parsed.success) throw badRequest('Invalid preferences', parsed.error.issues);
    const current = this.prefs(user);
    const next: UserPrefs = {
      ...current,
      ...parsed.data,
      notify: { ...current.notify, ...(parsed.data.notify ?? {}) },
    } as UserPrefs;
    this.ctx.db.run('UPDATE users SET prefs = ? WHERE id = ?', JSON.stringify(next), user.id);
    return next;
  }

  /**
   * Credentials for library-wide work (sync, scans): the configured service account,
   * else the most recently active admin with working stored credentials.
   */
  serviceCreds(purpose: 'read' | 'admin' = 'admin'): NdCreds | null {
    const user = this.ctx.settings.get('navidromeServiceUser');
    const pass = this.ctx.settings.get('navidromeServicePassword');
    if (user && pass) {
      const key = `${user}:${pass.length}`;
      if (this.serviceCredsCache?.key !== key) {
        this.serviceCredsCache = { key, creds: NavidromeClient.credsFromPassword(user, pass) };
      }
      return this.serviceCredsCache.creds;
    }
    const admin = this.ctx.db.get<UserRow>(
      'SELECT * FROM users WHERE nd_admin = 1 AND creds_valid = 1 AND nd_token IS NOT NULL ORDER BY last_seen_at DESC LIMIT 1',
    );
    if (admin) return this.creds(admin);
    if (purpose === 'admin') return null;
    // Read-only work (library sync) can use anyone's working credentials until an admin signs in.
    const anyone = this.ctx.db.get<UserRow>('SELECT * FROM users WHERE creds_valid = 1 AND nd_token IS NOT NULL ORDER BY last_seen_at DESC LIMIT 1');
    return anyone ? this.creds(anyone) : null;
  }

  /**
   * Make someone a Tidepool admin or member, or (null) go back to their Navidrome role.
   * A new admin is signed out everywhere so their next sign-in sets up two-step sign-in.
   */
  setAdmin(actor: UserRow, userId: string, admin: boolean | null): UserRow {
    const target = this.get(userId);
    if (!target) throw notFound('Person not found.');
    if (target.id === actor.id) throw badRequest('Ask another admin to change your own role, so you can’t lock yourself out.');
    const next = admin === null ? !!target.nd_admin : admin;
    if (!next && target.is_admin) {
      const others = this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users WHERE is_admin = 1 AND id != ?', userId)?.n ?? 0;
      if (!others) throw badRequest('Tidepool needs at least one admin.');
    }
    this.ctx.db.run('UPDATE users SET admin_override = ?, is_admin = ? WHERE id = ?', admin === null ? null : admin ? 1 : 0, next, userId);
    if (next && !target.is_admin) this.ctx.sessions.revokeAllForUser(userId);
    return this.get(userId)!;
  }

  pendingApprovals(): number {
    return this.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM requests WHERE status = 'pending_approval'")?.n ?? 0;
  }

  buildMe(auth: AuthContext, req: FastifyRequest): Me {
    const u = auth.user;
    const passkeys = this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', u.id)?.n ?? 0;
    const s = this.ctx.settings;
    return {
      id: u.id,
      username: u.username,
      name: u.name,
      isAdmin: !!u.is_admin,
      adminNetwork: !!u.is_admin && isAdminNetwork(req, this.ctx.adminCidrs()),
      mfa: { totpEnabled: !!u.totp_enabled, passkeys, totpRequired: !!u.is_admin },
      prefs: this.prefs(u),
      features: {
        spotify: !!(s.get('spotifyClientId') && s.get('spotifyClientSecret')),
        discogs: true,
        lastfm: !!s.get('lastfmApiKey'),
        push: this.ctx.push.enabled,
        tidalOfficial: !!(s.get('tidalClientId') && s.get('tidalClientSecret')),
      },
      csrf: auth.session.csrf,
      credsValid: !!u.creds_valid,
      pendingApprovals: u.is_admin ? this.pendingApprovals() : 0,
      addresses: { home: s.get('homeUrl') || null, away: s.get('publicUrl') || null },
    };
  }
}
