import type { DiagPacket, DiagPacketInfo } from '@tidepool/shared';

declare const __APP_VERSION__: string;
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

/**
 * A small, always-on record of what went wrong in this browser (script errors, failed requests,
 * songs that wouldn't play), kept in localStorage so it survives a reload. Nothing leaves the
 * browser until someone presses Send diagnostics in Settings.
 */
interface DiagEvent {
  at: string;
  kind: string;
  message: string;
  detail?: unknown;
}

const KEY = 'tp.diag.events';
const MAX = 300;
let events: DiagEvent[] = [];
let dirty = false;
let installed = false;
let stateProvider: (() => Record<string, unknown>) | null = null;

try {
  events = JSON.parse(localStorage.getItem(KEY) ?? '[]') as DiagEvent[];
} catch {
  events = [];
}

function save(): void {
  if (dirty) return;
  dirty = true;
  setTimeout(() => {
    dirty = false;
    try {
      localStorage.setItem(KEY, JSON.stringify(events.slice(-MAX)));
    } catch {
      /* storage full or blocked */
    }
  }, 1000);
}

/** Note something worth knowing later. Cheap; safe to call anywhere. */
export function note(kind: string, message: string, detail?: unknown): void {
  const last = events[events.length - 1];
  // The same failure over and over becomes one line with a count.
  if (last && last.kind === kind && last.message === message) {
    const d = (last.detail ?? {}) as { repeats?: number };
    last.detail = { ...(typeof last.detail === 'object' && last.detail ? last.detail : { first: last.detail }), repeats: (d.repeats ?? 1) + 1 };
    last.at = new Date().toISOString();
  } else {
    events.push({ at: new Date().toISOString(), kind, message: message.slice(0, 2000), detail });
    if (events.length > MAX) events = events.slice(-MAX);
  }
  save();
}

/** What the player and app are doing right now, included in a packet. */
export function setStateProvider(fn: () => Record<string, unknown>): void {
  stateProvider = fn;
}

export function installDiagnostics(): void {
  if (installed) return;
  installed = true;
  note('launch', `Opened ${location.pathname}`, { version: APP_VERSION, standalone: matchMedia('(display-mode: standalone)').matches });
  window.addEventListener('error', (e) => {
    const where = e.filename ? `${e.filename.split('/').pop()}:${e.lineno}:${e.colno}` : '';
    note('error', e.message || 'Script error', { where, stack: (e.error as Error | undefined)?.stack?.split('\n').slice(0, 8).join('\n') });
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason as Error | undefined;
    if (r?.name === 'AbortError') return;
    note('error', `Unhandled: ${r?.message ?? String(e.reason)}`, { stack: r?.stack?.split('\n').slice(0, 8).join('\n') });
  });
  window.addEventListener('online', () => note('network', 'Back online'));
  window.addEventListener('offline', () => note('network', 'Went offline'));
}

function device(): Record<string, unknown> {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { effectiveType?: string; downlink?: number; rtt?: number; saveData?: boolean }; userAgentData?: { platform?: string; mobile?: boolean; brands?: { brand: string; version: string }[] } };
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(ua) ? `iOS ${(/OS (\d+[_\d]*)/.exec(ua)?.[1] ?? '').replace(/_/g, '.')}` : /Android ([\d.]+)/.exec(ua)?.[0] ?? (/Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '');
  return {
    model: browser,
    os,
    userAgent: ua,
    language: navigator.language,
    screen: `${screen.width}x${screen.height} @${devicePixelRatio}x`,
    viewport: `${innerWidth}x${innerHeight}`,
    standalone: matchMedia('(display-mode: standalone)').matches,
    cores: navigator.hardwareConcurrency,
    memoryGb: nav.deviceMemory ?? null,
    connection: nav.connection ? { type: nav.connection.effectiveType, downlinkMbps: nav.connection.downlink, rttMs: nav.connection.rtt, saveData: nav.connection.saveData } : null,
    darkMode: matchMedia('(prefers-color-scheme: dark)').matches,
  };
}

async function metrics(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const mem = (performance as Performance & { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
  if (mem) out.jsHeapMb = { used: Math.round(mem.usedJSHeapSize / 1048576), total: Math.round(mem.totalJSHeapSize / 1048576), limit: Math.round(mem.jsHeapSizeLimit / 1048576) };
  const navTiming = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (navTiming) out.pageLoadMs = Math.round(navTiming.loadEventEnd || navTiming.domContentLoadedEventEnd);
  out.openForMin = Math.round(performance.now() / 60000);
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) out.storageMb = { used: Math.round((est.usage ?? 0) / 1048576), quota: Math.round((est.quota ?? 0) / 1048576) };
  } catch {
    /* not available */
  }
  try {
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean }> };
    const b = await nav.getBattery?.();
    if (b) out.battery = { level: Math.round(b.level * 100), charging: b.charging };
  } catch {
    /* not available */
  }
  out.serviceWorker = !!navigator.serviceWorker?.controller;
  return out;
}

export async function buildPacket(noteText: string): Promise<DiagPacket> {
  let state: Record<string, unknown> = {};
  try {
    state = stateProvider?.() ?? {};
  } catch (err) {
    state = { error: (err as Error).message };
  }
  return {
    platform: 'web',
    appVersion: APP_VERSION,
    note: noteText.trim() || undefined,
    device: device(),
    events: [...events],
    metrics: await metrics(),
    state: { route: location.pathname, ...state },
  };
}

export function eventCount(): number {
  return events.length;
}

/** Send what this browser has seen to the Tidepool server for the admin to download. */
export async function sendDiagnostics(noteText: string, post: <T>(path: string, body: unknown) => Promise<T>): Promise<DiagPacketInfo> {
  const packet = await buildPacket(noteText);
  const info = await post<DiagPacketInfo>('/api/diagnostics', packet);
  note('diagnostics', 'Sent diagnostics', { id: info.id });
  return info;
}
