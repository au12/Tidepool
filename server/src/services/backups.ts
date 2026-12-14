import { createCipheriv, createDecipheriv, randomBytes, scryptSync, createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import type { BackupInfo, BackupsStatus } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { VERSION } from '../config.js';
import { MIGRATIONS } from '../db/migrations.js';
import { exportMasterKey } from '../lib/crypto.js';
import { badRequest, notFound } from '../lib/errors.js';

/** Exit code that asks the supervisor to start Tidepool again. */
export const RESTART_CODE = 75;
const MAGIC = Buffer.from('TIDEPOOL-BACKUP1\n');
const KEEP = 7;
/** Tables that only hold sign-ins in progress or caches Tidepool rebuilds by itself. Sessions stay (they're hashed), so phones stay signed in after a restore. */
const VOLATILE = ['pending_auth', 'webauthn_challenges', 'login_throttle', 'kv', 'library_tracks', 'library_artists'];

interface Payload {
  format: 1;
  createdAt: string;
  appVersion: string;
  schema: number;
  /** base64 32-byte master key, so sealed secrets (Navidrome logins, 2FA) open after a restore. */
  key: string;
  db: string;
}

function keyFingerprint(b64: string): string {
  return createHash('sha256').update(b64).digest('hex').slice(0, 12);
}

/**
 * Backups of Tidepool's own state (people, settings, tidarrs, follows, history, rules).
 * - Every night a copy of the database goes to /config/backups (7 kept). Those stay on the same
 *   disk as secret.key, so they're not encrypted.
 * - A downloaded backup is one file that also carries the secret key, so it's always locked with a
 *   passphrase (scrypt + AES-256-GCM). It restores onto a fresh install too.
 * - Restoring stages the files and restarts; they're swapped in before the database opens.
 */
export class BackupService {
  readonly dir: string;
  private readonly stage: string;

  constructor(private ctx: Ctx) {
    this.dir = path.join(ctx.cfg.configDir, 'backups');
    this.stage = path.join(ctx.cfg.configDir, 'restore-pending');
  }

  /** A clean copy of the live database without sign-ins in progress or caches. */
  private snapshot(dest: string): void {
    rmSync(dest, { force: true });
    this.ctx.db.raw.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
    const copy = new DatabaseSync(dest);
    try {
      copy.exec('PRAGMA foreign_keys = OFF');
      for (const t of VOLATILE) {
        try {
          copy.exec(`DELETE FROM ${t}`);
        } catch {
          /* table may not exist in this version */
        }
      }
      copy.exec('VACUUM');
    } finally {
      copy.close();
    }
  }

  status(): BackupsStatus {
    return {
      auto: this.ctx.settings.get('autoBackups'),
      keep: KEEP,
      folder: this.dir,
      backups: this.list(),
      lastError: this.ctx.kv.get<string>('backup:lastError') ?? null,
    };
  }

  list(): BackupInfo[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir)
      .filter((f) => f.endsWith('.db'))
      .map((f) => {
        const st = statSync(path.join(this.dir, f));
        return { name: f, size: st.size, createdAt: st.mtime.toISOString(), kind: f.startsWith('before-restore') ? ('before-restore' as const) : ('nightly' as const) };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Nightly copy; keeps the newest seven of each kind. */
  runNightly(force = false): BackupInfo | null {
    if (!force && !this.ctx.settings.get('autoBackups')) return null;
    try {
      mkdirSync(this.dir, { recursive: true, mode: 0o750 });
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const name = `tidepool-${stamp}.db`;
      this.snapshot(path.join(this.dir, name));
      this.writeMeta(name);
      this.prune();
      this.ctx.kv.set('backup:lastError', null);
      return this.list().find((b) => b.name === name) ?? null;
    } catch (err) {
      this.ctx.kv.set('backup:lastError', (err as Error).message);
      this.ctx.log.warn({ err }, 'nightly backup failed');
      if (force) throw err;
      return null;
    }
  }

  private writeMeta(name: string): void {
    const fp = keyFingerprint(exportMasterKey());
    writeFileSync(path.join(this.dir, name + '.json'), JSON.stringify({ appVersion: VERSION, schema: MIGRATIONS.length, key: fp }), { mode: 0o640 });
  }

  private prune(): void {
    for (const kind of ['tidepool-', 'before-restore-']) {
      const files = readdirSync(this.dir)
        .filter((f) => f.startsWith(kind) && f.endsWith('.db'))
        .sort()
        .reverse();
      for (const f of files.slice(KEEP)) {
        rmSync(path.join(this.dir, f), { force: true });
        rmSync(path.join(this.dir, f + '.json'), { force: true });
      }
    }
  }

  /** One passphrase-locked file with the database and the secret key. */
  exportFile(passphrase: string): { name: string; data: Buffer } {
    if (passphrase.length < 8) throw badRequest('Use a passphrase of at least 8 characters.');
    const tmp = path.join(this.ctx.cfg.configDir, `export-${process.pid}-${Date.now()}.db`);
    try {
      this.snapshot(tmp);
      const payload: Payload = {
        format: 1,
        createdAt: new Date().toISOString(),
        appVersion: VERSION,
        schema: MIGRATIONS.length,
        key: exportMasterKey(),
        db: readFileSync(tmp).toString('base64'),
      };
      const plain = gzipSync(Buffer.from(JSON.stringify(payload)));
      const salt = randomBytes(16);
      const iv = randomBytes(12);
      const k = scryptSync(passphrase, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
      const c = createCipheriv('aes-256-gcm', k, iv);
      const ct = Buffer.concat([c.update(plain), c.final()]);
      const data = Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), ct]);
      const day = payload.createdAt.slice(0, 10);
      return { name: `tidepool-backup-${day}.tidepool`, data };
    } finally {
      rmSync(tmp, { force: true });
    }
  }

  private decrypt(file: Buffer, passphrase: string): Payload {
    if (file.length < MAGIC.length + 44 || !file.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw badRequest('That isn’t a Tidepool backup file.');
    }
    let o = MAGIC.length;
    const salt = file.subarray(o, (o += 16));
    const iv = file.subarray(o, (o += 12));
    const tag = file.subarray(o, (o += 16));
    const ct = file.subarray(o);
    let plain: Buffer;
    try {
      const k = scryptSync(passphrase, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
      const d = createDecipheriv('aes-256-gcm', k, iv);
      d.setAuthTag(tag);
      plain = Buffer.concat([d.update(ct), d.final()]);
    } catch {
      throw badRequest('Wrong passphrase, or the file is damaged.');
    }
    const p = JSON.parse(gunzipSync(plain).toString('utf8')) as Payload;
    if (p.format !== 1 || !p.db || !p.key) throw badRequest('That backup file is incomplete.');
    return p;
  }

  /** Checks a database file before it's allowed anywhere near the live one. */
  private validate(dbFile: string): { schema: number } {
    let db: DatabaseSync;
    try {
      db = new DatabaseSync(dbFile, { readOnly: true });
    } catch {
      throw badRequest('The backup’s database won’t open.');
    }
    try {
      const ok = (db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
      if (ok !== 'ok') throw badRequest('The backup’s database is damaged.');
      const schema = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
      if (schema < 1) throw badRequest('That doesn’t look like a Tidepool database.');
      if (schema > MIGRATIONS.length) throw badRequest('That backup comes from a newer Tidepool. Update Tidepool first, then restore it.');
      const users = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
      if (!users) throw badRequest('That doesn’t look like a Tidepool database.');
      return { schema };
    } finally {
      db.close();
    }
  }

  /** Restore from an uploaded file. Returns once staged; the caller then restarts. */
  stageUpload(file: Buffer, passphrase: string): { createdAt: string; appVersion: string; keyChanges: boolean } {
    const p = this.decrypt(file, passphrase);
    rmSync(this.stage, { recursive: true, force: true });
    mkdirSync(this.stage, { recursive: true, mode: 0o700 });
    const dbFile = path.join(this.stage, 'tidepool.db');
    writeFileSync(dbFile, Buffer.from(p.db, 'base64'), { mode: 0o600 });
    try {
      this.validate(dbFile);
    } catch (err) {
      rmSync(this.stage, { recursive: true, force: true });
      throw err;
    }
    const keyChanges = p.key !== exportMasterKey();
    if (keyChanges) writeFileSync(path.join(this.stage, 'secret.key'), p.key + '\n', { mode: 0o600 });
    this.finishStage();
    return { createdAt: p.createdAt, appVersion: p.appVersion, keyChanges };
  }

  /** Restore one of the nightly copies (same secret key, so it's only the database). */
  stageLocal(name: string): void {
    if (!/^[\w.-]+\.db$/.test(name) || name.includes('..')) throw badRequest('Unknown backup.');
    const src = path.join(this.dir, name);
    if (!existsSync(src)) throw notFound('That backup is gone.');
    const meta = existsSync(src + '.json') ? (JSON.parse(readFileSync(src + '.json', 'utf8')) as { key?: string }) : {};
    if (meta.key && meta.key !== keyFingerprint(exportMasterKey())) {
      throw badRequest('That copy was made with a different secret key, so its saved logins wouldn’t open. Restore a downloaded backup instead.');
    }
    this.validate(src);
    rmSync(this.stage, { recursive: true, force: true });
    mkdirSync(this.stage, { recursive: true, mode: 0o700 });
    copyFileSync(src, path.join(this.stage, 'tidepool.db'));
    this.finishStage();
  }

  /** Keep a copy of what's live now, then mark the staged files ready for the next start. */
  private finishStage(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o750 });
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const name = `before-restore-${stamp}.db`;
    this.snapshot(path.join(this.dir, name));
    this.writeMeta(name);
    this.prune();
    writeFileSync(path.join(this.stage, 'READY'), new Date().toISOString());
  }

  /** Whether the process can restart itself (inside the container it can). */
  get canRestart(): boolean {
    return process.env.TIDEPOOL_SUPERVISED === '1';
  }
}

/**
 * Runs at start-up before the database opens: swaps in a staged restore.
 * Returns a note for the log, or null when there was nothing to do.
 */
export function applyPendingRestore(configDir: string): string | null {
  const stage = path.join(configDir, 'restore-pending');
  if (!existsSync(path.join(stage, 'READY'))) {
    if (existsSync(stage)) rmSync(stage, { recursive: true, force: true });
    return null;
  }
  const live = path.join(configDir, 'tidepool.db');
  for (const ext of ['-wal', '-shm']) rmSync(live + ext, { force: true });
  renameSync(path.join(stage, 'tidepool.db'), live);
  let note = 'restored the database from a backup';
  const key = path.join(stage, 'secret.key');
  if (existsSync(key)) {
    if (process.env.SECRET_KEY?.trim()) {
      note += '; SECRET_KEY is set, so it still wins over the backup’s key (remove it if saved logins don’t open)';
    } else {
      renameSync(key, path.join(configDir, 'secret.key'));
      note += ' and its secret key';
    }
  }
  rmSync(stage, { recursive: true, force: true });
  return note;
}
