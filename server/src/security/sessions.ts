import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from '../db/index.js';
import { isoIn, nowIso } from '../db/index.js';
import { randomToken, safeEqual, sha256 } from '../lib/crypto.js';

export interface UserRow {
  id: string;
  username: string;
  name: string;
  is_admin: number;
  nd_salt: string | null;
  nd_token: string | null;
  creds_valid: number;
  totp_secret: string | null;
  totp_enabled: number;
  totp_last_step: number;
  recovery_codes: string | null;
  prefs: string;
  created_at: string;
  last_login_at: string | null;
  last_seen_at: string | null;
  tidarr_instance_id?: string | null;
  /** Admin in Navidrome. `is_admin` is the Tidepool admin flag (Navidrome's role unless overridden). */
  nd_admin?: number;
  admin_override?: number | null;
}

export interface SessionRow {
  id: string;
  user_id: string;
  csrf: string;
  method: string;
  kind: 'cookie' | 'bearer';
  device: string | null;
  ip: string | null;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  absolute_expires_at: string;
  reauth_at?: string | null;
}

export interface AuthContext {
  user: UserRow;
  session: SessionRow;
  via: 'cookie' | 'bearer';
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

const IDLE_MS = 30 * 24 * 3600_000;
const ABSOLUTE_MS = 180 * 24 * 3600_000;
const TOUCH_EVERY_MS = 5 * 60_000;

export const COOKIE_SECURE = '__Host-tp_sid';
export const COOKIE_PLAIN = 'tp_sid';

export function describeDevice(ua: string | undefined): string {
  if (!ua) return 'Unknown device';
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac OS X/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'Device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /CriOS|Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : /Tidepool/.test(ua)
            ? 'Tidepool app'
            : 'Browser';
  return `${browser} on ${os}`;
}

export class Sessions {
  constructor(private db: Db) {}

  create(userId: string, method: string, req: FastifyRequest, kind: 'cookie' | 'bearer'): { token: string; session: SessionRow } {
    const token = randomToken(32);
    const now = nowIso();
    const session: SessionRow = {
      id: sha256(token),
      user_id: userId,
      csrf: randomToken(24),
      method,
      kind,
      device: describeDevice(req.headers['user-agent']),
      ip: req.ip ?? null,
      created_at: now,
      last_seen_at: now,
      expires_at: isoIn(IDLE_MS),
      absolute_expires_at: isoIn(ABSOLUTE_MS),
    };
    this.db.run(
      `INSERT INTO sessions (id, user_id, csrf, method, kind, device, ip, created_at, last_seen_at, expires_at, absolute_expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      session.id,
      session.user_id,
      session.csrf,
      session.method,
      session.kind,
      session.device,
      session.ip,
      session.created_at,
      session.last_seen_at,
      session.expires_at,
      session.absolute_expires_at,
    );
    return { token, session };
  }

  /** Resolve the caller from the session cookie or a bearer token. */
  resolve(req: FastifyRequest): AuthContext | null {
    let token: string | undefined;
    let via: 'cookie' | 'bearer' = 'cookie';
    const authz = req.headers.authorization;
    if (authz?.startsWith('Bearer ')) {
      token = authz.slice(7).trim();
      via = 'bearer';
    } else {
      token = req.cookies?.[COOKIE_SECURE] ?? req.cookies?.[COOKIE_PLAIN];
    }
    if (!token || token.length < 20 || token.length > 200) return null;
    const session = this.db.get<SessionRow>('SELECT * FROM sessions WHERE id = ?', sha256(token));
    if (!session) return null;
    if (session.kind !== via) return null;
    const now = Date.now();
    if (Date.parse(session.expires_at) < now || Date.parse(session.absolute_expires_at) < now) {
      this.db.run('DELETE FROM sessions WHERE id = ?', session.id);
      return null;
    }
    const user = this.db.get<UserRow>('SELECT * FROM users WHERE id = ?', session.user_id);
    if (!user) return null;
    if (now - Date.parse(session.last_seen_at) > TOUCH_EVERY_MS) {
      const exp = new Date(Math.min(now + IDLE_MS, Date.parse(session.absolute_expires_at))).toISOString();
      this.db.run('UPDATE sessions SET last_seen_at = ?, expires_at = ?, ip = ? WHERE id = ?', nowIso(), exp, req.ip ?? null, session.id);
      this.db.run('UPDATE users SET last_seen_at = ? WHERE id = ?', nowIso(), user.id);
    }
    return { user, session, via };
  }

  revoke(sessionId: string): void {
    this.db.run('DELETE FROM sessions WHERE id = ?', sessionId);
  }

  revokeAllForUser(userId: string, exceptSessionId?: string): number {
    return exceptSessionId
      ? this.db.run('DELETE FROM sessions WHERE user_id = ? AND id != ?', userId, exceptSessionId).changes
      : this.db.run('DELETE FROM sessions WHERE user_id = ?', userId).changes;
  }

  purgeExpired(): void {
    const now = nowIso();
    this.db.run('DELETE FROM sessions WHERE expires_at < ? OR absolute_expires_at < ?', now, now);
    this.db.run('DELETE FROM pending_auth WHERE expires_at < ?', now);
    this.db.run('DELETE FROM webauthn_challenges WHERE expires_at < ?', now);
  }

  setCookie(reply: FastifyReply, req: FastifyRequest, token: string): void {
    const secure = req.protocol === 'https';
    reply.setCookie(secure ? COOKIE_SECURE : COOKIE_PLAIN, token, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: Math.floor(ABSOLUTE_MS / 1000),
    });
  }

  clearCookie(reply: FastifyReply): void {
    reply.clearCookie(COOKIE_SECURE, { path: '/', secure: true, httpOnly: true, sameSite: 'lax' });
    reply.clearCookie(COOKIE_PLAIN, { path: '/', httpOnly: true, sameSite: 'lax' });
  }

  static csrfOk(auth: AuthContext, header: string | string[] | undefined): boolean {
    if (auth.via === 'bearer') return true;
    const h = Array.isArray(header) ? header[0] : header;
    return !!h && safeEqual(h, auth.session.csrf);
  }
}
