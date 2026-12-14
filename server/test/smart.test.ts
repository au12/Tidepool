import { describe, expect, it } from 'vitest';
import { checkRules } from '../src/services/smartPlaylists.js';

describe('smart playlist rules', () => {
  it('accepts nested groups, sort, limit', () => {
    const r = checkRules({
      all: [{ is: { genre: 'Rock' } }, { any: [{ is: { loved: true } }, { gt: { rating: 3 } }, { inTheRange: { year: [1990, 1999] } }] }, { inPlaylist: { id: 'abc' } }, { inTheLast: { lastplayed: 30 } }],
      sort: '-playcount, title',
      limit: 50,
    });
    expect(r.sort).toBe('-playcount,title');
    expect(r.limit).toBe(50);
    expect((r.all![1] as { any: unknown[] }).any).toHaveLength(3);
  });

  it('keeps only one kind of limit', () => {
    expect(checkRules({ any: [{ is: { loved: true } }], limit: 10, limitPercent: 20 })).toEqual({ any: [{ is: { loved: true } }], limit: 10 });
    expect(checkRules({ any: [{ is: { loved: true } }], limitPercent: 20 })).toEqual({ any: [{ is: { loved: true } }], limitPercent: 20 });
  });

  it('rejects what Navidrome would not understand', () => {
    expect(() => checkRules({ all: [] })).toThrow();
    expect(() => checkRules({ all: [{ drop: { title: 'x' } }] })).toThrow(/Unknown condition/);
    expect(() => checkRules({ all: [{ is: { 'title; drop': 'x' } }] })).toThrow();
    expect(() => checkRules({ all: [{ is: { title: 'a', album: 'b' } }] })).toThrow();
    expect(() => checkRules({ all: [{ is: { title: { $ne: 1 } } }] })).toThrow();
    expect(() => checkRules({ all: [{ is: { title: 'x' } }], any: [{ is: { title: 'y' } }] })).toThrow();
    expect(() => checkRules({ all: [{ is: { title: 'x' } }], sort: 'title; drop table' })).toThrow();
    expect(() => checkRules({ all: [{ is: { title: 'x' } }], extra: 1 })).toThrow();
    const deep = { all: [{ any: [{ all: [{ any: [{ all: [{ is: { title: 'x' } }] }] }] }] }] };
    expect(() => checkRules(deep)).toThrow(/four deep/);
    expect(() => checkRules({ all: Array.from({ length: 101 }, () => ({ is: { title: 'x' } })) })).toThrow(/100/);
  });
});
