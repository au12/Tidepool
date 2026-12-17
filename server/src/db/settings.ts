import type { AdminSettings } from '@tidepool/shared';
import type { Db } from './index.js';
import { seal, tryUnseal } from '../lib/crypto.js';

type Kind = 'string' | 'secret' | 'bool' | 'int' | 'enum';

interface Def {
  kind: Kind;
  default: string | number | boolean;
  values?: readonly string[];
  min?: number;
  max?: number;
}

export const SETTING_DEFS = {
  publicUrl: { kind: 'string', default: '' },
  navidromeUrl: { kind: 'string', default: '' },
  navidromePublicUrl: { kind: 'string', default: '' },
  listenUrlTemplate: { kind: 'string', default: '' },
  navidromeServiceUser: { kind: 'string', default: '' },
  navidromeServicePassword: { kind: 'secret', default: '' },
  triggerScan: { kind: 'bool', default: true },
  previewQuality: { kind: 'enum', default: 'HIGH', values: ['LOW', 'HIGH', 'LOSSLESS'] },
  memberMaxTracks: { kind: 'int', default: 100, min: 1, max: 5000 },
  memberDailyRequests: { kind: 'int', default: 60, min: 1, max: 10000 },
  memberArtistNeedsApproval: { kind: 'bool', default: true },
  adminCidrs: { kind: 'string', default: '' },
  spotifyClientId: { kind: 'string', default: '' },
  spotifyClientSecret: { kind: 'secret', default: '' },
  lastfmApiKey: { kind: 'secret', default: '' },
  tidalClientId: { kind: 'string', default: '' },
  tidalClientSecret: { kind: 'secret', default: '' },
  discogsUserAgent: { kind: 'string', default: '' },
  libraryFolders: { kind: 'string', default: '' },
  autoMergeAlbums: { kind: 'bool', default: false },
  autoGenreRules: { kind: 'bool', default: false },
  /** Days to keep files removed by Fix library (0 = until the trash is emptied by hand). */
  libTrashDays: { kind: 'int', default: 0, min: 0, max: 3650 },
  /** Debug mode: detailed diagnostics (requests, timings, client reports) kept for the diagnostics packet. */
  debugMode: { kind: 'bool', default: false },
  libraryTidarrs: { kind: 'string', default: '' },
  fillLyrics: { kind: 'bool', default: false },
  fillArtistImages: { kind: 'bool', default: true },
  autoGrabMonthlyCap: { kind: 'int', default: 30, min: 0, max: 1000 },
  homeUrl: { kind: 'string', default: '' },
  autoBackups: { kind: 'bool', default: true },
  castBaseUrl: { kind: 'string', default: '' },
} as const satisfies Record<keyof AdminSettings, Def>;

export type SettingKey = keyof typeof SETTING_DEFS;

type ValueOf<K extends SettingKey> = (typeof SETTING_DEFS)[K]['default'] extends boolean
  ? boolean
  : (typeof SETTING_DEFS)[K]['default'] extends number
    ? number
    : string;

function coerce(def: Def, raw: string): string | number | boolean {
  switch (def.kind) {
    case 'bool':
      return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
    case 'int': {
      const n = Number.parseInt(raw, 10);
      if (!Number.isFinite(n)) return def.default;
      return Math.min(def.max ?? n, Math.max(def.min ?? n, n));
    }
    case 'enum':
      return def.values?.includes(raw.toUpperCase()) ? raw.toUpperCase() : def.default;
    default:
      return raw;
  }
}

/**
 * Settings live in the database and are edited in Admin → Settings.
 * Precedence: break-glass override (only ADMIN_CIDRS) → database → default.
 * Secrets are sealed at rest and never returned to the browser in full.
 */
export class Settings {
  private cache = new Map<string, string | number | boolean>();
  private listeners = new Set<(changed: SettingKey[]) => void>();

  constructor(
    private db: Db,
    private envOverrides: Record<string, string> = {},
  ) {}

  isLocked(key: SettingKey): boolean {
    return key in this.envOverrides;
  }

  private hasRow(key: string): boolean {
    return !!this.db.get('SELECT 1 FROM settings WHERE key = ?', key);
  }

  /**
   * One-time import of old-style environment variables: each value is saved only if that
   * setting has never been saved, so the app stays the source of truth afterwards.
   */
  seedFromEnv(legacy: Record<string, string>): { imported: SettingKey[]; ignored: SettingKey[] } {
    const imported: SettingKey[] = [];
    const ignored: SettingKey[] = [];
    const values: Partial<Record<SettingKey, string>> = {};
    for (const [k, v] of Object.entries(legacy)) {
      if (!(k in SETTING_DEFS)) continue;
      const key = k as SettingKey;
      if (this.hasRow(key)) ignored.push(key);
      else {
        values[key] = v;
        imported.push(key);
      }
    }
    if (imported.length) this.set(values);
    return { imported, ignored };
  }

  /** Read and delete a stored value that is no longer a setting (for data migrations). */
  takeRetired(key: string): string | null {
    const row = this.db.get<{ value: string; secret: number }>('SELECT value, secret FROM settings WHERE key = ?', key);
    if (!row) return null;
    this.db.run('DELETE FROM settings WHERE key = ?', key);
    const raw = row.secret ? (tryUnseal(row.value, 'settings') ?? '') : row.value;
    return raw || null;
  }

  get<K extends SettingKey>(key: K): ValueOf<K> {
    if (this.cache.has(key)) return this.cache.get(key) as ValueOf<K>;
    const def = SETTING_DEFS[key] as Def;
    let value: string | number | boolean = def.default;
    const env = this.envOverrides[key];
    if (env !== undefined) {
      value = coerce(def, env);
    } else {
      const row = this.db.get<{ value: string; secret: number }>('SELECT value, secret FROM settings WHERE key = ?', key);
      if (row) {
        const raw = row.secret ? (tryUnseal(row.value, 'settings') ?? '') : row.value;
        value = coerce(def, raw);
      }
    }
    this.cache.set(key, value);
    return value as ValueOf<K>;
  }

  set(values: Partial<Record<SettingKey, string | number | boolean>>): SettingKey[] {
    const changed: SettingKey[] = [];
    this.db.tx(() => {
      for (const [k, v] of Object.entries(values) as [SettingKey, string | number | boolean][]) {
        if (!(k in SETTING_DEFS) || this.isLocked(k)) continue;
        const def = SETTING_DEFS[k] as Def;
        const asString = String(v ?? '').trim();
        const value = coerce(def, asString);
        const stored = def.kind === 'secret' ? (asString ? seal(asString, 'settings') : '') : String(value);
        this.db.run(
          'INSERT INTO settings (key, value, secret) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, secret = excluded.secret',
          k,
          stored,
          def.kind === 'secret' ? 1 : 0,
        );
        this.cache.delete(k);
        changed.push(k);
      }
    });
    if (changed.length) for (const l of this.listeners) l(changed);
    return changed;
  }

  onChange(fn: (changed: SettingKey[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Admin view: secrets are masked, env-provided values are flagged as locked. */
  toAdmin(): AdminSettings {
    const out: Record<string, { value: unknown; locked: boolean }> = {};
    for (const key of Object.keys(SETTING_DEFS) as SettingKey[]) {
      const def = SETTING_DEFS[key] as Def;
      const v = this.get(key);
      out[key] = {
        value: def.kind === 'secret' ? (v ? '••••••••' : '') : v,
        locked: this.isLocked(key),
      };
    }
    return out as unknown as AdminSettings;
  }

  isSecret(key: SettingKey): boolean {
    return (SETTING_DEFS[key] as Def).kind === 'secret';
  }
}
