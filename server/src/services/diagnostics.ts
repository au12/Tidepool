import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { cpus, freemem, loadavg, totalmem, uptime as osUptime } from 'node:os';
import path from 'node:path';
import type { DiagPacketInfo, DiagServerSummary } from '@tidepool/shared';
import { VERSION } from '../config.js';
import type { Ctx } from '../context.js';
import { logRing, type LogLine } from '../lib/logRing.js';
import { tarGz } from '../lib/tar.js';
import { nowIso } from '../db/index.js';

/** One route's numbers since the server started. */
interface RouteStat {
  count: number;
  errors: number;
  clientErrors: number;
  totalMs: number;
  maxMs: number;
  /** Recent durations for percentiles (last 200). */
  recent: number[];
}

interface Marker {
  startedAt: string;
  pid: number;
  version: string;
  /** Updated every minute so a crash report says roughly when it stopped. */
  aliveAt: string;
  rssMb: number;
  heapMb: number;
}

const MAX_PACKETS = 200;
const MAX_PACKET_BYTES = 3 * 1024 * 1024;
const SECRETISH = /pass|secret|token|key|cookie|auth|session|csrf/i;

/**
 * Diagnostics, like Hyperfocal's: always-on, cheap numbers (recent warnings and errors, request
 * counts and timings per route, memory, a marker that tells a crash from a clean stop), packets the
 * apps send in from real devices, moments marked by hand, and one report file to download.
 * Debug mode adds debug-level lines to the log and the report.
 */
export class DiagnosticsService {
  private routes = new Map<string, RouteStat>();
  private startedAt = new Date();
  private dir: string;
  private markerFile: string;
  private crashes: Marker[] = [];
  private moments: { at: string; by: string | null; note: string; where: string | null }[] = [];
  private timer: NodeJS.Timeout | null = null;
  private eventLoopLagMs = 0;
  private maxLagMs = 0;

  constructor(private ctx: Ctx) {
    this.dir = path.join(ctx.cfg.configDir, 'diagnostics');
    this.markerFile = path.join(this.dir, 'running.json');
  }

  start(): void {
    mkdirSync(path.join(this.dir, 'packets'), { recursive: true, mode: 0o750 });
    // A marker left from last time means the server didn't shut down cleanly (crash, out of memory, killed).
    try {
      if (existsSync(this.markerFile)) {
        const prev = JSON.parse(readFileSync(this.markerFile, 'utf8')) as Marker;
        this.ctx.log.warn({ lastAlive: prev.aliveAt, startedAt: prev.startedAt, rssMb: prev.rssMb, version: prev.version }, 'The last run didn’t shut down cleanly (crash, out of memory, or the container was killed).');
        const history = this.readJson<Marker[]>('crashes.json', []);
        history.push(prev);
        this.writeJson('crashes.json', history.slice(-50));
      }
    } catch {
      /* unreadable marker: ignore */
    }
    this.crashes = this.readJson<Marker[]>('crashes.json', []);
    this.moments = this.readJson('moments.json', []);
    this.writeMarker();
    this.timer = setInterval(() => this.writeMarker(), 60_000);
    this.timer.unref();
    // Event loop lag: how late a 1 s timer fires.
    let last = Date.now();
    const lag = setInterval(() => {
      const now = Date.now();
      this.eventLoopLagMs = Math.max(0, now - last - 1000);
      this.maxLagMs = Math.max(this.maxLagMs, this.eventLoopLagMs);
      last = now;
    }, 1000);
    lag.unref();
    this.applyDebug();
    this.ctx.settings.onChange(() => this.applyDebug());
  }

  /** Clean shutdown: no crash next time. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    try {
      unlinkSync(this.markerFile);
    } catch {
      /* already gone */
    }
  }

  private applyDebug(): void {
    const on = this.ctx.settings.get('debugMode');
    const want = on ? 'debug' : this.ctx.cfg.logLevel;
    if (this.ctx.log.level !== want) {
      this.ctx.log.level = want;
      this.ctx.log.info({ level: want }, on ? 'Debug mode on: the log and diagnostics report include debug detail.' : 'Debug mode off.');
    }
  }

  private writeMarker(): void {
    const m = process.memoryUsage();
    const marker: Marker = { startedAt: this.startedAt.toISOString(), pid: process.pid, version: VERSION, aliveAt: nowIso(), rssMb: Math.round(m.rss / 1048576), heapMb: Math.round(m.heapUsed / 1048576) };
    try {
      writeFileSync(this.markerFile, JSON.stringify(marker));
    } catch {
      /* read-only config: skip */
    }
  }

  /** Called for every finished request (cheap: a map update). */
  record(route: string, status: number, ms: number): void {
    let s = this.routes.get(route);
    if (!s) {
      s = { count: 0, errors: 0, clientErrors: 0, totalMs: 0, maxMs: 0, recent: [] };
      this.routes.set(route, s);
    }
    s.count++;
    s.totalMs += ms;
    if (ms > s.maxMs) s.maxMs = ms;
    if (status >= 500) s.errors++;
    else if (status >= 400 && status !== 401 && status !== 404) s.clientErrors++;
    s.recent.push(ms);
    if (s.recent.length > 200) s.recent.shift();
  }

  /** Something blew up outside a request (uncaught exception, rejected promise). */
  noteFatal(kind: string, err: unknown): void {
    const e = err instanceof Error ? { message: err.message, stack: err.stack?.split('\n').slice(0, 12).join('\n') } : { message: String(err) };
    this.ctx.log.error({ kind, err: e }, `Unexpected ${kind}`);
  }

  mark(by: string | null, note: string, where: string | null): void {
    const m = { at: nowIso(), by, note: note.slice(0, 2000), where: where?.slice(0, 300) ?? null };
    this.moments.push(m);
    this.moments = this.moments.slice(-200);
    this.writeJson('moments.json', this.moments);
    this.ctx.log.info({ moment: m }, 'Moment marked');
  }

  /* ---------------------------------------------------------------- packets from the apps */

  savePacket(user: { id: string; username: string } | null, body: Record<string, unknown>): DiagPacketInfo {
    const json = JSON.stringify(scrub(body));
    if (json.length > MAX_PACKET_BYTES) throw new Error('That diagnostics packet is too big.');
    const id = randomUUID();
    const platform = String(body.platform ?? 'unknown').slice(0, 20);
    const appVersion = body.appVersion ? String(body.appVersion).slice(0, 40) : null;
    const dev = (body.device ?? {}) as Record<string, unknown>;
    const device = [dev.model, dev.os].filter(Boolean).map(String).join(' · ').slice(0, 200) || null;
    const note = body.note ? String(body.note).slice(0, 2000) : null;
    writeFileSync(path.join(this.dir, 'packets', `${id}.json`), json);
    this.ctx.db.run('INSERT INTO diagnostics (id, user_id, platform, app_version, device, note, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, user?.id ?? null, platform, appVersion, device, note, json.length, nowIso());
    this.ctx.log.info({ id, platform, appVersion, device, by: user?.username }, 'Diagnostics packet received');
    // Keep the newest ones.
    const old = this.ctx.db.all<{ id: string }>('SELECT id FROM diagnostics ORDER BY created_at DESC LIMIT -1 OFFSET ?', MAX_PACKETS);
    for (const o of old) this.deletePacket(o.id);
    return this.packets().find((p) => p.id === id)!;
  }

  packets(limit = 100): DiagPacketInfo[] {
    return this.ctx.db
      .all<{ id: string; username: string | null; platform: string; app_version: string | null; device: string | null; note: string | null; size: number; created_at: string }>(
        'SELECT d.id, u.username, d.platform, d.app_version, d.device, d.note, d.size, d.created_at FROM diagnostics d LEFT JOIN users u ON u.id = d.user_id ORDER BY d.created_at DESC LIMIT ?',
        limit,
      )
      .map((r) => ({ id: r.id, by: r.username, platform: r.platform, appVersion: r.app_version, device: r.device, note: r.note, size: r.size, createdAt: r.created_at }));
  }

  packet(id: string): string | null {
    if (!/^[0-9a-f-]{36}$/.test(id)) return null;
    const file = path.join(this.dir, 'packets', `${id}.json`);
    return existsSync(file) ? readFileSync(file, 'utf8') : null;
  }

  deletePacket(id: string): void {
    if (!/^[0-9a-f-]{36}$/.test(id)) return;
    rmSync(path.join(this.dir, 'packets', `${id}.json`), { force: true });
    this.ctx.db.run('DELETE FROM diagnostics WHERE id = ?', id);
  }

  /* ---------------------------------------------------------------- the server's own picture */

  summary(): DiagServerSummary {
    const m = process.memoryUsage();
    const routes = [...this.routes].map(([route, s]) => {
      const sorted = [...s.recent].sort((a, b) => a - b);
      const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
      return { route, count: s.count, errors: s.errors, clientErrors: s.clientErrors, avgMs: Math.round(s.totalMs / s.count), p95Ms: Math.round(pct(95)), maxMs: Math.round(s.maxMs) };
    });
    const problems = logRing.problems.list();
    // Group warnings and errors by message so one noisy failure doesn't hide the rest.
    const groups = new Map<string, { msg: string; level: number; count: number; last: string; example: LogLine }>();
    for (const l of problems) {
      const key = `${l.level}|${l.msg}`;
      const g = groups.get(key);
      if (g) {
        g.count++;
        g.last = new Date(l.time).toISOString();
        g.example = l;
      } else groups.set(key, { msg: l.msg, level: l.level, count: 1, last: new Date(l.time).toISOString(), example: l });
    }
    return {
      version: VERSION,
      startedAt: this.startedAt.toISOString(),
      uptimeSec: Math.round(process.uptime()),
      debugMode: this.ctx.settings.get('debugMode'),
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      memory: { rssMb: mb(m.rss), heapUsedMb: mb(m.heapUsed), heapTotalMb: mb(m.heapTotal), externalMb: mb(m.external), containerLimitMb: containerLimitMb(), hostTotalMb: mb(totalmem()), hostFreeMb: mb(freemem()) },
      cpu: { cores: cpus().length, load: loadavg().map((n) => Math.round(n * 100) / 100), hostUptimeSec: Math.round(osUptime()) },
      eventLoop: { lagMs: this.eventLoopLagMs, maxLagMs: this.maxLagMs },
      logCounts: { warnings: logRing.counts[40] ?? 0, errors: (logRing.counts[50] ?? 0) + (logRing.counts[60] ?? 0) },
      problems: [...groups.values()].sort((a, b) => b.last.localeCompare(a.last)).slice(0, 40).map((g) => ({ level: g.level >= 50 ? 'error' : 'warn', message: g.msg, count: g.count, last: g.last, detail: g.example.data ?? null })),
      routes: routes.sort((a, b) => b.errors - a.errors || b.p95Ms - a.p95Ms).slice(0, 60),
      crashes: this.crashes.slice(-10).reverse().map((c) => ({ startedAt: c.startedAt, lastAlive: c.aliveAt, version: c.version, rssMb: c.rssMb })),
      moments: this.moments.slice(-20).reverse(),
      packets: this.packets(20),
    };
  }

  /** The one-page text version (Copy summary, and summary.txt in the report). */
  summaryText(s: DiagServerSummary, extra: { navidrome?: string; tidarrs?: string[]; library?: string } = {}): string {
    const lines: string[] = [];
    const ago = (iso: string) => `${Math.round((Date.now() - Date.parse(iso)) / 60000)} min ago`;
    lines.push(`Tidepool ${s.version} diagnostics, ${new Date().toISOString()}`);
    lines.push(`Up ${fmtDuration(s.uptimeSec)} (since ${s.startedAt}). Node ${s.node}, ${s.platform}. Debug mode ${s.debugMode ? 'on' : 'off'}.`);
    lines.push(`Memory: ${s.memory.rssMb} MB in use (heap ${s.memory.heapUsedMb}/${s.memory.heapTotalMb} MB)${s.memory.containerLimitMb ? `, container limit ${s.memory.containerLimitMb} MB` : ''}. Host ${s.memory.hostFreeMb}/${s.memory.hostTotalMb} MB free, load ${s.cpu.load.join(' ')} on ${s.cpu.cores} cores. Event loop lag now ${s.eventLoop.lagMs} ms, worst ${s.eventLoop.maxLagMs} ms.`);
    if (extra.navidrome) lines.push(`Navidrome: ${extra.navidrome}`);
    for (const t of extra.tidarrs ?? []) lines.push(`tidarr: ${t}`);
    if (extra.library) lines.push(`Library tools: ${extra.library}`);
    lines.push('');
    lines.push(`Warnings ${s.logCounts.warnings}, errors ${s.logCounts.errors} since start.`);
    if (s.crashes.length) lines.push(`Unclean stops: ${s.crashes.map((c) => `${c.lastAlive} (v${c.version}, ${c.rssMb} MB)`).join('; ')}`);
    for (const p of s.problems.slice(0, 15)) lines.push(`  ${p.level === 'error' ? 'ERROR' : 'warn '} ×${p.count}  ${p.message}  (last ${ago(p.last)})`);
    const slow = s.routes.filter((r) => r.errors || r.p95Ms > 1500).slice(0, 10);
    if (slow.length) {
      lines.push('');
      lines.push('Requests with errors or slow (p95 over 1.5 s):');
      for (const r of slow) lines.push(`  ${r.route}: ${r.count} calls, ${r.errors} failed, p95 ${r.p95Ms} ms, max ${r.maxMs} ms`);
    }
    if (s.moments.length) {
      lines.push('');
      lines.push('Moments marked:');
      for (const m of s.moments.slice(0, 10)) lines.push(`  ${m.at} ${m.by ?? ''}: ${m.note}${m.where ? ` (${m.where})` : ''}`);
    }
    if (s.packets.length) {
      lines.push('');
      lines.push('Packets from the apps:');
      for (const p of s.packets.slice(0, 10)) lines.push(`  ${p.createdAt} ${p.platform} ${p.appVersion ?? ''} ${p.device ?? ''} by ${p.by ?? '?'}${p.note ? `: ${p.note}` : ''}`);
    }
    return lines.join('\n');
  }

  /** Everything in one .tar.gz: summary, full JSON, recent log lines, app packets of the last days. */
  async bundle(days = 7): Promise<{ name: string; data: Buffer }> {
    const since = Date.now() - days * 86_400_000;
    const s = this.summary();
    const [navidrome, tidarrs] = await Promise.all([
      this.ctx.navidrome.configured ? this.ctx.navidrome.health(this.ctx.users.serviceCreds()).catch((e: Error) => ({ ok: false, message: e.message, latencyMs: 0 })) : Promise.resolve({ ok: false, message: 'not configured', latencyMs: 0 }),
      Promise.all(this.ctx.tidarrs.list().map(async (t) => ({ name: t.name, health: await this.ctx.tidarrs.client(t.id).health().catch((e: Error) => ({ ok: false, message: e.message, latencyMs: 0 })) }))),
    ]);
    let library: { ready?: boolean; message?: string | null; error?: string } = {};
    try {
      library = await this.ctx.libtools.status();
    } catch (err) {
      library = { error: (err as Error).message };
    }
    const libText = library.error ?? (library.ready ? 'ready' : (library.message ?? 'not ready'));
    const text = this.summaryText(s, { navidrome: `${navidrome.message} (${navidrome.latencyMs} ms)`, tidarrs: tidarrs.map((t) => `${t.name}: ${t.health.message} (${t.health.latencyMs} ms)`), library: libText });
    const report = {
      generatedAt: nowIso(),
      server: s,
      navidrome,
      tidarrs,
      library,
      libraryStats: safe(() => this.ctx.library.stats()),
      jobs: safe(() => this.ctx.scheduler.status()),
      cast: safe(() => this.ctx.cast.list(undefined, true).map((d) => ({ name: d.name, kind: d.kind, model: (d as unknown as { model?: string }).model ?? null, hidden: (d as unknown as { hidden?: boolean }).hidden ?? false }))),
      libraryChanges: safe(() => this.ctx.libtools.ops(50).map((o) => ({ summary: o.summary, status: o.status, files: o.files, error: o.error, warnings: o.warnings, createdAt: o.createdAt }))),
      settings: settingsSnapshot(this.ctx),
      users: safe(() => this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users')?.n ?? 0),
    };
    const files: { name: string; data: string }[] = [
      { name: 'summary.txt', data: text + '\n' },
      { name: 'report.json', data: JSON.stringify(report, null, 2) },
      { name: 'log-recent.ndjson', data: logRing.all.list(since).map((l) => JSON.stringify(l)).join('\n') + '\n' },
      { name: 'log-problems.ndjson', data: logRing.problems.list(since).map((l) => JSON.stringify(l)).join('\n') + '\n' },
    ];
    for (const p of this.packets(MAX_PACKETS)) {
      if (Date.parse(p.createdAt) < since) continue;
      const body = this.packet(p.id);
      if (body) files.push({ name: `packets/${p.createdAt.slice(0, 19).replace(/[:T]/g, '-')}-${p.platform}-${p.id.slice(0, 8)}.json`, data: body });
    }
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const root = `tidepool-report-${stamp}`;
    return { name: `${root}.tar.gz`, data: tarGz(files.map((f) => ({ name: `${root}/${f.name}`, data: f.data }))) };
  }

  private readJson<T>(name: string, fallback: T): T {
    try {
      return JSON.parse(readFileSync(path.join(this.dir, name), 'utf8')) as T;
    } catch {
      return fallback;
    }
  }

  private writeJson(name: string, v: unknown): void {
    try {
      writeFileSync(path.join(this.dir, name), JSON.stringify(v));
    } catch {
      /* ignore */
    }
  }

  /** Disk used by stored packets (for the admin page). */
  packetBytes(): number {
    try {
      return readdirSync(path.join(this.dir, 'packets')).reduce((n, f) => n + statSync(path.join(this.dir, 'packets', f)).size, 0);
    } catch {
      return 0;
    }
  }
}

function mb(n: number): number {
  return Math.round(n / 1048576);
}

function fmtDuration(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

/** The container's memory limit (cgroup v2 or v1), if there is one. */
function containerLimitMb(): number | null {
  for (const f of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
    try {
      const v = readFileSync(f, 'utf8').trim();
      if (v === 'max') return null;
      const n = Number(v);
      if (Number.isFinite(n) && n > 0 && n < 2 ** 50) return mb(n);
    } catch {
      /* not there */
    }
  }
  return null;
}

function safe<T>(fn: () => T): T | { error: string } {
  try {
    return fn();
  } catch (err) {
    return { error: (err as Error).message };
  }
}

/** Settings for the report: secrets are out, URLs lose any user name or password. */
function settingsSnapshot(ctx: Ctx): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const all = ctx.settings.toAdmin() as unknown as Record<string, { value: unknown; locked: boolean }>;
  for (const [k, v] of Object.entries(all)) {
    if (SECRETISH.test(k) && !/^(navidromeServiceUser)$/.test(k)) {
      out[k] = v.value ? '(set)' : '(empty)';
      continue;
    }
    out[k] = typeof v.value === 'string' ? stripUserinfo(v.value) : v.value;
  }
  return out;
}

function stripUserinfo(s: string): string {
  return s.replace(/(\w+:\/\/)[^/@\s]+@/g, '$1');
}

/** Drop anything that looks like a credential from a packet an app sent. */
export function scrub(v: unknown, depth = 0): unknown {
  if (depth > 12) return '[deep]';
  if (Array.isArray(v)) return v.slice(0, 5000).map((x) => scrub(x, depth + 1));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = SECRETISH.test(k) && typeof x === 'string' ? '[redacted]' : scrub(x, depth + 1);
    return out;
  }
  if (typeof v === 'string') return stripUserinfo(v).replace(/([?&](?:t|s|p|token|key|u)=)[^&\s"]+/gi, '$1[redacted]').replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer [redacted]').slice(0, 20_000);
  return v;
}
