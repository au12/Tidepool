import type { Db } from '../db/index.js';
import { nowIso } from '../db/index.js';

export interface AuditInput {
  userId?: string | null;
  username?: string | null;
  ip?: string | null;
  action: string;
  detail?: unknown;
}

export class Audit {
  constructor(private db: Db) {}

  log(e: AuditInput): void {
    const detail = e.detail === undefined ? null : typeof e.detail === 'string' ? e.detail : JSON.stringify(e.detail);
    this.db.run(
      'INSERT INTO audit_log (ts, user_id, username, ip, action, detail) VALUES (?, ?, ?, ?, ?, ?)',
      nowIso(),
      e.userId ?? null,
      e.username ?? null,
      e.ip ?? null,
      e.action,
      detail ? detail.slice(0, 2000) : null,
    );
  }

  /** Keep a year of history. */
  prune(): void {
    this.db.run("DELETE FROM audit_log WHERE ts < datetime('now', '-365 days')");
  }
}
