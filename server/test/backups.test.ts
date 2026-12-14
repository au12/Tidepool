import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { initSecretKey, seal, unseal } from '../src/lib/crypto.js';
import { Db } from '../src/db/index.js';
import { Settings } from '../src/db/settings.js';
import { KvCache } from '../src/lib/cache.js';
import { applyPendingRestore, BackupService } from '../src/services/backups.js';
import type { Ctx } from '../src/context.js';

function install() {
  const configDir = mkdtempSync(path.join(tmpdir(), 'tp-cfg-'));
  initSecretKey(configDir);
  const db = new Db(path.join(configDir, 'tidepool.db'));
  const settings = new Settings(db);
  const log = { warn() {}, info() {} };
  const ctx = { cfg: { configDir }, db, settings, kv: new KvCache(db), log } as unknown as Ctx;
  return { configDir, db, settings, b: new BackupService(ctx) };
}

describe('backups', () => {
  it('round-trips a passphrase-locked backup onto a fresh install', () => {
    const a = install();
    a.settings.set({ navidromeUrl: 'http://nd.home:4533', navidromeServicePassword: 'hunter2' });
    a.db.run("INSERT INTO kv (key, value, expires_at) VALUES ('junk', '1', NULL)");
    const file = a.b.exportFile('correct horse');
    expect(() => a.b.exportFile('short')).toThrow(/8 characters/);
    a.db.close();

    const fresh = install();
    expect(() => fresh.b.stageUpload(file.data, 'wrong pass!')).toThrow(/Wrong passphrase/);
    expect(() => fresh.b.stageUpload(Buffer.from('nope'), 'correct horse')).toThrow(/isn’t a Tidepool backup/);
    const r = fresh.b.stageUpload(file.data, 'correct horse');
    expect(r.keyChanges).toBe(true);
    expect(fresh.b.list().some((x) => x.kind === 'before-restore')).toBe(true);
    fresh.db.close();

    expect(applyPendingRestore(fresh.configDir)).toMatch(/secret key/);
    expect(existsSync(path.join(fresh.configDir, 'restore-pending'))).toBe(false);
    initSecretKey(fresh.configDir);
    const db = new Db(path.join(fresh.configDir, 'tidepool.db'));
    const s = new Settings(db);
    expect(s.get('navidromeUrl')).toBe('http://nd.home:4533');
    expect(s.get('navidromeServicePassword')).toBe('hunter2');
    expect(db.get('SELECT 1 FROM kv WHERE key = ?', 'junk')).toBeUndefined();
    db.close();
  });

  it('keeps nightly copies, restores one, and refuses junk', () => {
    const a = install();
    a.settings.set({ homeUrl: 'http://10.0.10.14:8080' });
    const nightly = a.b.runNightly(true)!;
    expect(nightly.kind).toBe('nightly');
    expect(a.b.status().backups.length).toBe(1);
    a.settings.set({ homeUrl: 'http://changed' });
    expect(() => a.b.stageLocal('../tidepool.db')).toThrow();
    a.b.stageLocal(nightly.name);
    a.db.close();
    expect(applyPendingRestore(a.configDir)).toMatch(/restored/);
    const db = new Db(path.join(a.configDir, 'tidepool.db'));
    expect(new Settings(db).get('homeUrl')).toBe('http://10.0.10.14:8080');
    db.close();

    // A staged file that never got its READY marker is thrown away.
    const b = install();
    b.db.close();
    const stage = path.join(b.configDir, 'restore-pending');
    mkdirSync(stage);
    writeFileSync(path.join(stage, 'tidepool.db'), 'garbage');
    expect(applyPendingRestore(b.configDir)).toBeNull();
    expect(existsSync(stage)).toBe(false);
    expect(readFileSync(path.join(b.configDir, 'tidepool.db')).length).toBeGreaterThan(100);
    expect(unseal(seal('x'))).toBe('x');
  });
});
