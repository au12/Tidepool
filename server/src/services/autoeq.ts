import type { EqFilter, EqProfile, EqSearchResult } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { http } from '../lib/http.js';
import { badRequest, notFound } from '../lib/errors.js';

const RAW = 'https://raw.githubusercontent.com/jaakkopasanen/AutoEq/master/results';

/** Parse AutoEq's "ParametricEQ.txt" (the Equalizer APO format). */
export function parseParametricEq(text: string): { preamp: number; filters: EqFilter[] } {
  let preamp = 0;
  const filters: EqFilter[] = [];
  for (const line of text.split(/\r?\n/)) {
    const pre = /^Preamp:\s*(-?[\d.]+)\s*dB/i.exec(line);
    if (pre) {
      preamp = Number(pre[1]);
      continue;
    }
    const f = /^Filter\s*\d*:\s*ON\s+(PK|PEQ|LSC|LS|HSC|HS)\s+Fc\s+([\d.]+)\s*Hz\s+Gain\s+(-?[\d.]+)\s*dB(?:\s+Q\s+([\d.]+))?/i.exec(line);
    if (!f) continue;
    const kind = f[1]!.toUpperCase();
    const type = kind.startsWith('L') ? 'lowshelf' : kind.startsWith('H') ? 'highshelf' : 'peak';
    const freq = Number(f[2]);
    const gain = Number(f[3]);
    const q = f[4] ? Number(f[4]) : 0.707;
    if (freq > 10 && freq < 24000 && Math.abs(gain) <= 30 && q > 0 && q <= 20) filters.push({ type, freq, gain, q });
  }
  return { preamp: Math.max(-30, Math.min(0, preamp)), filters: filters.slice(0, 20) };
}

/**
 * Headphone EQ from the AutoEq project: search its index of measured headphones and fetch one
 * profile as plain filters the apps (and the web player) apply themselves.
 */
export class AutoEqService {
  constructor(private ctx: Ctx) {}

  private async index(): Promise<EqSearchResult[]> {
    const cached = this.ctx.kv.get<EqSearchResult[]>('autoeq:index');
    if (cached) return cached;
    const res = await http(`${RAW}/INDEX.md`, { service: 'AutoEq', timeoutMs: 20_000, retries: 1 });
    if (!res.ok) throw notFound('The AutoEq list isn’t reachable right now.');
    const out: EqSearchResult[] = [];
    for (const line of (await res.text()).split('\n')) {
      const m = /^- \[(.+?)\]\(\.\/(.+?)\) by (.+)$/.exec(line.trim());
      if (m) out.push({ name: m[1]!, path: decodeURIComponent(m[2]!), source: m[3]! });
    }
    this.ctx.kv.set('autoeq:index', out, 7 * 24 * 3600_000);
    return out;
  }

  async search(q: string): Promise<EqSearchResult[]> {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const all = await this.index();
    return all.filter((r) => words.every((w) => r.name.toLowerCase().includes(w))).slice(0, 40);
  }

  async profile(path: string): Promise<EqProfile> {
    // Only paths from the index, so this can't be pointed anywhere else.
    const entry = (await this.index()).find((r) => r.path === path);
    if (!entry) throw badRequest('Unknown headphone.');
    const key = `autoeq:profile:${path}`;
    const cached = this.ctx.kv.get<EqProfile>(key);
    if (cached) return cached;
    const name = path.split('/').pop()!;
    const url = `${RAW}/${path.split('/').map(encodeURIComponent).join('/')}/${encodeURIComponent(`${name} ParametricEQ.txt`)}`;
    const res = await http(url, { service: 'AutoEq', timeoutMs: 15_000, retries: 1 });
    if (!res.ok) throw notFound('That headphone has no parametric EQ in AutoEq.');
    const parsed = parseParametricEq(await res.text());
    const out: EqProfile = { name: entry.name, source: entry.source, ...parsed };
    this.ctx.kv.set(key, out, 30 * 24 * 3600_000);
    return out;
  }
}
