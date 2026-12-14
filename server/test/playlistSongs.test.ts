import { describe, expect, it } from 'vitest';
import { PlaylistSongs } from '../src/services/playlistSongs.js';
import type { Ctx } from '../src/context.js';
import type { UserRow } from '../src/security/sessions.js';

function fakeCtx(lists: Record<string, { owner: string; entry: string[]; smart?: boolean }>) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const navidrome = {
    playlists: async () =>
      Object.entries(lists).map(([id, p]) => ({ id, name: `List ${id}`, owner: p.owner, songCount: p.entry.length, changed: `c${p.entry.length}`, ...(p.smart ? { readonly: true, validUntil: 'x' } : {}) })),
    playlist: async (_c: unknown, id: string) => {
      const p = lists[id];
      return p ? { id, name: `List ${id}`, owner: p.owner, entry: p.entry.map((s) => ({ id: s, title: s })) } : null;
    },
    call: async (_c: unknown, method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      return {};
    },
  };
  const ctx = {
    navidrome,
    users: { creds: () => ({ username: 'adam', token: 't', salt: 's' }), markCredsInvalid: () => {} },
    kv: { get: () => undefined, set: () => {} },
  } as unknown as Ctx;
  return { ctx, calls };
}

const user = { id: 'u1', username: 'adam' } as unknown as UserRow;

describe('playlist songs', () => {
  it('lists your editable playlists with the songs they already hold', async () => {
    const { ctx } = fakeCtx({
      a: { owner: 'adam', entry: ['s1', 's2'] },
      b: { owner: 'adam', entry: ['s3'] },
      c: { owner: 'allison', entry: ['s1'] },
      d: { owner: 'adam', entry: ['s1'], smart: true },
    });
    const ps = new PlaylistSongs(ctx);
    const out = await ps.membership(user, ['s1']);
    expect(out.map((p) => p.id)).toEqual(['a', 'b']);
    expect(out[0]!.contains).toEqual(['s1']);
    expect(out[1]!.contains).toEqual([]);
  });

  it('never adds a song a playlist already has, or the same song twice', async () => {
    const { ctx } = fakeCtx({ a: { owner: 'adam', entry: ['s1', 's2'] } });
    const ps = new PlaylistSongs(ctx);
    const creds = { username: 'adam', token: 't', salt: 's' };
    const add = new Map([['playlistId', ['a']], ['songIdToAdd', ['s1', 's3', 's3', 's4']]]);
    expect(await ps.dedupe(user, creds, 'updatePlaylist', add)).toBe(2);
    expect(add.get('songIdToAdd')).toEqual(['s3', 's4']);

    // Removing a song and adding it back in the same call is a move, so it is allowed.
    const move = new Map([['playlistId', ['a']], ['songIndexToRemove', ['0']], ['songIdToAdd', ['s1']]]);
    await ps.dedupe(user, creds, 'updatePlaylist', move);
    expect(move.get('songIdToAdd')).toEqual(['s1']);

    const all = new Map([['playlistId', ['a']], ['songIdToAdd', ['s2']]]);
    await ps.dedupe(user, creds, 'updatePlaylist', all);
    expect(all.has('songIdToAdd')).toBe(false);

    const create = new Map([['name', ['New']], ['songId', ['x', 'y', 'x']]]);
    expect(await ps.dedupe(user, creds, 'createPlaylist', create)).toBe(1);
    expect(create.get('songId')).toEqual(['x', 'y']);
  });

  it('removes second copies of songs', async () => {
    const { ctx, calls } = fakeCtx({ a: { owner: 'adam', entry: ['s1', 's2', 's1', 's3', 's2'] } });
    const ps = new PlaylistSongs(ctx);
    expect(await ps.removeDuplicates(user, 'a')).toBe(2);
    expect(calls[0]).toEqual({ method: 'updatePlaylist', params: { playlistId: 'a', songIndexToRemove: ['2', '4'] } });
  });
});

describe('car playlist', () => {
  it('takes a song out of the car playlist once it is added somewhere else', async () => {
    const { ctx, calls } = fakeCtx({ car: { owner: 'adam', entry: ['s1', 's2', 's3'] }, b: { owner: 'adam', entry: [] } });
    (ctx as unknown as { users: { prefs: () => unknown } }).users.prefs = () => ({ carPlaylistId: 'car' });
    (ctx as unknown as { log: unknown }).log = { debug: () => {} };
    const ps = new PlaylistSongs(ctx);
    const creds = { username: 'adam', token: 't', salt: 's' };
    await ps.afterAdd(user, creds, 'b', ['s2', 's9']);
    expect(calls).toEqual([{ method: 'updatePlaylist', params: { playlistId: 'car', songIndexToRemove: ['1'] } }]);
    calls.length = 0;
    await ps.afterAdd(user, creds, 'car', ['s5']);
    expect(calls).toEqual([]);
  });
});
