import type { Db } from '../db/index.js';
import { nowIso } from '../db/index.js';

interface Row {
  failures: number;
  locked_until: string | null;
  last_failure_at: string | null;
}

export interface ThrottleState {
  locked: boolean;
  retryAfterSec: number;
}

/**
 * Progressive lockout for sign-in attempts, keyed by username AND by client IP.
 * Usernames lock after 5 failures (1 min, doubling to 1 h); IPs after 20 (15 min, doubling to 6 h).
 * Failure counters decay after 24 h of quiet.
 */
export class LoginThrottle {
  constructor(private db: Db) {}

  private policy(key: string): { threshold: number; baseMs: number; maxMs: number } {
    return key.startsWith('u:')
      ? { threshold: 5, baseMs: 60_000, maxMs: 60 * 60_000 }
      : { threshold: 20, baseMs: 15 * 60_000, maxMs: 6 * 60 * 60_000 };
  }

  private row(key: string): Row | undefined {
    const r = this.db.get<Row>('SELECT failures, locked_until, last_failure_at FROM login_throttle WHERE key = ?', key);
    if (r?.last_failure_at && Date.now() - Date.parse(r.last_failure_at) > 24 * 3600_000) {
      this.db.run('DELETE FROM login_throttle WHERE key = ?', key);
      return undefined;
    }
    return r;
  }

  check(keys: string[]): ThrottleState {
    let retry = 0;
    for (const k of keys) {
      const r = this.row(k);
      if (r?.locked_until) {
        const ms = Date.parse(r.locked_until) - Date.now();
        if (ms > 0) retry = Math.max(retry, Math.ceil(ms / 1000));
      }
    }
    return { locked: retry > 0, retryAfterSec: retry };
  }

  fail(keys: string[]): ThrottleState {
    const now = nowIso();
    for (const k of keys) {
      const r = this.row(k);
      const failures = (r?.failures ?? 0) + 1;
      const p = this.policy(k);
      let lockedUntil: string | null = r?.locked_until ?? null;
      if (failures >= p.threshold) {
        const ms = Math.min(p.maxMs, p.baseMs * 2 ** (failures - p.threshold));
        lockedUntil = new Date(Date.now() + ms).toISOString();
      }
      this.db.run(
        `INSERT INTO login_throttle (key, failures, locked_until, last_failure_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET failures = excluded.failures, locked_until = excluded.locked_until, last_failure_at = excluded.last_failure_at`,
        k,
        failures,
        lockedUntil,
        now,
      );
    }
    return this.check(keys);
  }

  succeed(keys: string[]): void {
    for (const k of keys) this.db.run('DELETE FROM login_throttle WHERE key = ?', k);
  }

  static keys(username: string, ip: string): string[] {
    return [`u:${username.trim().toLowerCase()}`, `i:${ip}`];
  }
}
