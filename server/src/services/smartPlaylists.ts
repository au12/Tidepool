import { z } from 'zod';
import type { SmartPlaylist, SmartPreview, SmartRules } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { badRequest, notFound } from '../lib/errors.js';
import { NavidromeNative, type NdNativePlaylist } from '../integrations/navidromeNative.js';
import type { UserRow } from '../security/sessions.js';
import type { NdSong } from '../integrations/navidrome.js';

/**
 * Smart playlists are Navidrome's own: Tidepool writes the rules, Navidrome evaluates them
 * (as the owner, so plays, ratings, favorites and library access are that person's) and every
 * Subsonic app sees the result as an ordinary playlist that keeps itself up to date.
 */

const OPS = ['is', 'isNot', 'gt', 'lt', 'contains', 'notContains', 'startsWith', 'endsWith', 'inTheRange', 'before', 'after', 'inTheLast', 'notInTheLast', 'inPlaylist', 'notInPlaylist', 'isMissing', 'isPresent'] as const;
const opSet = new Set<string>(OPS);
const FIELD = /^[a-z][a-z0-9_]{0,40}$/;

type Value = string | number | boolean | (string | number)[] | { id: string };

/** Checks the shape of a rules tree (depth, size, operators, field names, value types). */
export function checkRules(input: unknown): SmartRules {
  let count = 0;
  const value = (v: unknown): Value => {
    if (typeof v === 'string') return v.slice(0, 500);
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'boolean') return v;
    if (Array.isArray(v) && v.length === 2 && v.every((x) => (typeof x === 'number' && Number.isFinite(x)) || typeof x === 'string')) return v.map((x) => (typeof x === 'string' ? x.slice(0, 40) : x));
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { id?: unknown }).id === 'string') return { id: String((v as { id: string }).id).slice(0, 100) };
    throw badRequest('A rule has a value Tidepool can’t send.');
  };
  const node = (n: unknown, depth: number): Record<string, unknown> => {
    if (!n || typeof n !== 'object' || Array.isArray(n)) throw badRequest('Rules are not in the right shape.');
    const keys = Object.keys(n);
    if (keys.length !== 1) throw badRequest('Each rule needs exactly one condition.');
    const k = keys[0]!;
    const body = (n as Record<string, unknown>)[k];
    if (k === 'all' || k === 'any') {
      if (depth > 4) throw badRequest('Groups can be nested four deep at most.');
      if (!Array.isArray(body) || !body.length) throw badRequest('A group needs at least one rule.');
      return { [k]: body.map((c) => node(c, depth + 1)) };
    }
    if (!opSet.has(k)) throw badRequest(`Unknown condition “${k}”.`);
    if (++count > 100) throw badRequest('That’s more than 100 rules.');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('A rule is missing its field.');
    const fields = Object.entries(body as Record<string, unknown>);
    if (fields.length !== 1 || !FIELD.test(fields[0]![0])) throw badRequest('A rule has an unknown field.');
    return { [k]: { [fields[0]![0]]: value(fields[0]![1]) } };
  };
  const top = z
    .object({
      all: z.array(z.unknown()).optional(),
      any: z.array(z.unknown()).optional(),
      sort: z.string().max(200).regex(/^[a-z0-9_+\-, ]*$/i).optional(),
      order: z.enum(['asc', 'desc']).optional(),
      limit: z.number().int().min(0).max(100000).optional(),
      limitPercent: z.number().int().min(0).max(100).optional(),
    })
    .strict()
    .safeParse(input);
  if (!top.success) throw badRequest('Rules are not in the right shape.');
  const t = top.data;
  if (!!t.all === !!t.any) throw badRequest('Start with “all” or “any”.');
  const root = t.all ? node({ all: t.all }, 1) : node({ any: t.any }, 1);
  const out: SmartRules = { ...(root as Pick<SmartRules, 'all' | 'any'>) };
  if (t.sort) out.sort = t.sort.replace(/\s+/g, '');
  if (t.order) out.order = t.order;
  if (t.limit) out.limit = t.limit;
  else if (t.limitPercent) out.limitPercent = t.limitPercent;
  return out;
}

export const PREVIEW_NAME = '⏳ Tidepool preview';

export class SmartPlaylistService {
  readonly native: NavidromeNative;
  private previews = new Map<string, { id: string; timer: NodeJS.Timeout }>();

  constructor(private ctx: Ctx) {
    this.native = new NavidromeNative(
      () => ctx.settings.get('navidromeUrl'),
      () => {
        const u = ctx.settings.get('navidromeServiceUser');
        const p = ctx.settings.get('navidromeServicePassword');
        return u && p ? { username: u, password: p } : null;
      },
    );
  }

  private toSmart(p: NdNativePlaylist): SmartPlaylist {
    return {
      id: p.id,
      name: p.name,
      comment: p.comment ?? '',
      public: !!p.public,
      rules: (p.rules ?? { all: [] }) as SmartRules,
      songCount: p.songCount ?? 0,
      duration: p.duration ?? 0,
      evaluatedAt: p.evaluatedAt ?? null,
    };
  }

  private async mine(user: UserRow, id: string): Promise<NdNativePlaylist> {
    const p = await this.native.playlist(id);
    const owner = await this.native.userId(user.username);
    if (p.ownerId !== owner || !p.rules) throw notFound('That smart playlist isn’t yours.');
    return p;
  }

  async list(user: UserRow): Promise<SmartPlaylist[]> {
    const owner = await this.native.userId(user.username);
    return (await this.native.playlists()).filter((p) => p.ownerId === owner && p.rules && p.name !== PREVIEW_NAME).map((p) => this.toSmart(p));
  }

  async get(user: UserRow, id: string): Promise<SmartPlaylist> {
    return this.toSmart(await this.mine(user, id));
  }

  async create(user: UserRow, body: { name: string; comment?: string; public?: boolean; rules: unknown }): Promise<SmartPlaylist> {
    const rules = checkRules(body.rules);
    const owner = await this.native.userId(user.username);
    // Created by the service account, then handed to its owner: Navidrome evaluates smart
    // playlists as their owner, so plays, ratings and library access are this person's.
    const id = await this.native.create({ name: body.name, comment: body.comment ?? '', public: !!body.public, rules });
    try {
      await this.native.update(id, { ownerId: owner });
    } catch (err) {
      await this.native.remove(id).catch(() => {});
      throw err;
    }
    await this.touch(user, id);
    return this.get(user, id);
  }

  async update(user: UserRow, id: string, body: { name?: string; comment?: string; public?: boolean; rules?: unknown }): Promise<SmartPlaylist> {
    await this.mine(user, id);
    const patch: Parameters<NavidromeNative['update']>[1] = {};
    if (body.name !== undefined) patch.name = body.name;
    if (body.comment !== undefined) patch.comment = body.comment;
    if (body.public !== undefined) patch.public = body.public;
    if (body.rules !== undefined) patch.rules = checkRules(body.rules);
    await this.native.update(id, patch);
    await this.touch(user, id);
    return this.get(user, id);
  }

  /** Reading it as its owner makes Navidrome evaluate the rules now. */
  private async touch(user: UserRow, id: string): Promise<NdSong[]> {
    const creds = this.ctx.users.creds(user);
    if (!creds) return [];
    const r = await this.ctx.navidrome.call<{ playlist?: { entry?: NdSong[] } }>(creds, 'getPlaylist', { id });
    return r.playlist?.entry ?? [];
  }

  /**
   * What these rules would pick, right now: evaluated by Navidrome in a temporary playlist that
   * belongs to this person (so it is exact), cleared ten minutes after the last preview.
   */
  async preview(user: UserRow, rawRules: unknown): Promise<SmartPreview> {
    const rules = checkRules(rawRules);
    const creds = this.ctx.users.creds(user);
    if (!creds) throw badRequest('Sign in again with your Navidrome password first.');
    let slot = this.previews.get(user.id);
    if (slot) clearTimeout(slot.timer);
    let id = slot?.id;
    try {
      if (id) await this.native.update(id, { rules });
    } catch {
      id = undefined;
    }
    if (!id) {
      const owner = await this.native.userId(user.username);
      id = await this.native.create({ name: PREVIEW_NAME, comment: 'Made by Tidepool while you edit a smart playlist. It goes away by itself.', public: false, rules });
      await this.native.update(id, { ownerId: owner });
    }
    const timer = setTimeout(() => void this.dropPreview(user.id), 10 * 60_000);
    timer.unref?.();
    this.previews.set(user.id, { id, timer });
    const songs = await this.touch(user, id);
    return { count: songs.length, duration: songs.reduce((a, s) => a + (s.duration ?? 0), 0), songs: songs.slice(0, 100) as SmartPreview['songs'] };
  }

  async dropPreview(userId: string): Promise<void> {
    const slot = this.previews.get(userId);
    if (!slot) return;
    clearTimeout(slot.timer);
    this.previews.delete(userId);
    await this.native.remove(slot.id).catch(() => {});
  }

  /** Remove previews left behind by a restart. */
  async sweep(): Promise<void> {
    if (!this.ctx.settings.get('navidromeServiceUser')) return;
    try {
      const live = new Set([...this.previews.values()].map((s) => s.id));
      for (const p of await this.native.playlists()) if (p.name === PREVIEW_NAME && !live.has(p.id)) await this.native.remove(p.id).catch(() => {});
    } catch {
      /* Navidrome down or no service account: try again next start */
    }
  }
}
