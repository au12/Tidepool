import { describe, expect, it } from 'vitest';
import { IpodRandom, shuffleList } from '@tidepool/shared';
import { shuffledLibrary } from '../src/services/shuffleAll.js';
import type { Ctx } from '../src/context.js';
import type { UserRow } from '../src/security/sessions.js';

describe('classic (iPod) shuffle', () => {
  it('matches the original firmware routine, run in an ARM emulator', () => {
    // seed in, list size, position picked, seed out
    const vectors = [
      [0x12345678, 10, 3, 0x2a18e99e],
      [0x2a18e99e, 100, 57, 0x499199a9],
      [0x499199a9, 1000, 921, 0x75ff4bfa],
      [0x75ff4bfa, 32767, 19412, 0x4bd5469b],
      [0x4bd5469b, 2, 0, 0x1f0e9102],
      [0x1f0e9102, 52, 47, 0x75522a3b],
      [0x75522a3b, 7, 5, 0x6552c3a9],
      [0x6552c3a9, 500, 111, 0x1cabc037],
      [0x1cabc037, 12000, 7485, 0x4fd86995],
      [0x4fd86995, 3, 0, 0x08fbde27],
      [0x80000000, 100, 99, 0x7fffbe58],
      [0x7fffffc0, 100, 99, 0x7fefd7e6],
    ] as const;
    for (const [seed, n, j, out] of vectors) {
      const r = new IpodRandom(seed);
      expect([r.pick(n), r.state]).toEqual([j, out]);
    }
  });

  it('gives the same orders as the C reference', () => {
    const r = new IpodRandom(0x12345678);
    expect(r.order(60)).toEqual([
      27, 10, 51, 35, 41, 49, 46, 6, 29, 44, 1, 20, 2, 59, 56, 24, 30, 8, 26, 23, 17, 4, 21, 14, 5, 39, 22, 47, 37, 52, 55, 40, 34, 12, 38, 25, 48, 45, 15,
      36, 57, 7, 9, 54, 43, 0, 18, 28, 16, 31, 3, 32, 11, 42, 50, 13, 58, 53, 33, 19,
    ]);
    expect(r.state).toBe(0x6c572db3);
    // The song playing comes first; the ones before it move down one.
    expect(new IpodRandom(0x12345678).order(10, 4)).toEqual([4, 2, 8, 0, 9, 6, 1, 7, 5, 3]);
    expect(new IpodRandom(0xc0ffee11).order(12, 0)).toEqual([0, 2, 11, 7, 5, 10, 1, 6, 3, 8, 4, 9]);
    // A pick that rounds up to n: on the first, the second and the third turn.
    expect(new IpodRandom(0x56f92933).order(8)).toEqual([4, 0, 1, 3, 2, 5, 6, 7]);
    expect(new IpodRandom(0x5974205e).order(8)).toEqual([1, 0, 3, 2, 4, 7, 5, 6]);
    expect(new IpodRandom(0x488802dd).order(8, 2)).toEqual([2, 0, 1, 3, 6, 4, 7, 5]);
    // A seed that would lock the generator.
    expect(new IpodRandom(0).order(8)).toEqual([1, 3, 6, 5, 2, 4, 7, 0]);
  });

  it('keeps every song once, in both styles, with the current one first', () => {
    const list = Array.from({ length: 40_000 }, (_, i) => i);
    for (const style of ['classic', 'modern'] as const) {
      const out = shuffleList(list, style, 123);
      expect(out[0]).toBe(123);
      expect(out).not.toEqual(list);
      expect([...out].sort((a, b) => a - b)).toEqual(list);
    }
    expect(shuffleList([], 'classic')).toEqual([]);
    expect(shuffleList(['a'], 'classic', 0)).toEqual(['a']);
  });
});

describe('Shuffle all', () => {
  const setup = (style: 'classic' | 'modern', ids: string[], missing = new Set<string>()) => {
    const folders: (number | undefined)[] = [];
    const ctx = {
      users: { prefs: () => ({ shuffleStyle: style }) },
      library: { withUser: (_: string, fn: () => unknown) => fn(), songIds: (f?: number) => (folders.push(f), ids) },
      navidrome: { call: async (_c: unknown, _m: string, p: { id: string }) => (missing.has(p.id) ? Promise.reject(new Error('gone')) : { song: { id: p.id, title: p.id } }) },
    } as unknown as Ctx;
    const ask = (q: string) => shuffledLibrary(ctx, { id: 'u' } as UserRow, { username: 'u', salt: '', token: '' }, new URLSearchParams(q));
    return { ask, folders };
  };
  const ids = Array.from({ length: 1000 }, (_, i) => `s${i}`);

  it('draws from the whole library without repeats, and skips songs that are gone', async () => {
    const { ask, folders } = setup('classic', ids, new Set(['s1', 's2', 's3']));
    const songs = (await ask('size=150&musicFolderId=2'))!;
    expect(folders).toEqual([2]);
    expect(songs).toHaveLength(150);
    expect(new Set(songs.map((s) => s.id)).size).toBe(150);
    expect(songs.map((s) => s.id)).not.toContain('s1');
    expect((await setup('classic', ids.slice(0, 30)).ask('size=150'))!).toHaveLength(30);
  });

  it('leaves it to Navidrome for modern shuffle, filters, and a missing or outdated library copy', async () => {
    expect(await setup('modern', ids).ask('size=150')).toBeNull();
    expect(await setup('classic', ids).ask('size=150&genre=Jazz')).toBeNull();
    expect(await setup('classic', []).ask('size=150')).toBeNull();
    expect(await setup('classic', ids, new Set(ids)).ask('size=150')).toBeNull();
  });
});
