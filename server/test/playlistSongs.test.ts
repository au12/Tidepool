import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Db } from '../src/db/index.js';
import { KvCache } from '../src/lib/cache.js';
import { UpstreamError } from '../src/lib/errors.js';
import { MirrorService } from '../src/services/mirrors.js';
import { PlaylistSongs } from '../src/services/playlistSongs.js';
import type { Ctx } from '../src/context.js';
import type { UserRow } from '../src/security/sessions.js';

type Lists = Record<string, { owner: string; entry: string[]; smart?: boolean; down?: boolean; hidden?: number }>;

/** A small Navidrome that keeps its playlists. `twins`: groups of ids that are the same song. */
function fakeCtx(lists: Lists, twins: string[][] = []) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const family: { id: string; songIds: string[] }[] = [];
  const kv = new Map<string, unknown>();
  let version = 0;
  const smart = { readonly: true, validUntil: 'x' };
  const navidrome = {
    playlists: async () =>
      Object.entries(lists).map(([id, p]) => ({ id, name: `List ${id}`, owner: p.owner, songCount: p.entry.length + (p.hidden ?? 0), changed: `c${version}`, ...(p.smart ? smart : {}) })),
    playlist: async (_c: unknown, id: string) => {
      const p = lists[id];
      if (p?.down) throw new UpstreamError('navidrome', 502, 'Navidrome did not answer.');
      return p ? { id, name: `List ${id}`, owner: p.owner, entry: p.entry.map((s) => ({ id: s, title: s })), ...(p.smart ? smart : {}) } : null;
    },
    call: async (_c: unknown, method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      const p = lists[params.playlistId as string];
      const drop = new Set((params.songIndexToRemove as string[] | undefined)?.map(Number));
      if (p) p.entry = p.entry.filter((_, i) => !drop.has(i));
      version++;
      return {};
    },
    appendToPlaylist: async (_c: unknown, id: string, songIds: string[]) => {
      calls.push({ method: 'append', params: { playlistId: id, songIds } });
      lists[id]!.entry.push(...songIds);
      version++;
    },
    savePlaylist: async (_c: unknown, o: { playlistId: string; songIds: string[] }) => {
      calls.push({ method: 'save', params: o });
      lists[o.playlistId]!.entry = [...o.songIds];
      version++;
      return o.playlistId;
    },
  };
  const ctx = {
    navidrome,
    users: { creds: () => ({ username: 'adam', token: 't', salt: 's' }), markCredsInvalid: () => {}, prefs: () => ({}) },
    kv: { get: (k: string) => kv.get(k), set: (k: string, v: unknown) => void kv.set(k, structuredClone(v)) },
    log: { debug: () => {}, warn: () => {} },
    library: {
      otherCopies: (ids: Iterable<string>) =>
        new Map([...ids].map((id) => [id, (twins.find((t) => t.includes(id)) ?? []).filter((x) => x !== id)] as const).filter(([, o]) => o.length)),
    },
    household: {
      playlistIds: () => new Set(Object.keys(lists).filter((id) => lists[id]!.owner === 'service')),
      creds: () => ({ username: 'service', token: 't', salt: 's' }),
      add: async (_u: unknown, id: string, songIds: string[]) => navidrome.appendToPlaylist(null, id, songIds),
      forgetAdded: (id: string, songIds: string[]) => {
        family.push({ id, songIds });
        return songIds.map((song_id) => ({ song_id, user_id: 'u2', added_at: 't' }));
      },
      restoreAdded: (id: string, rows: { song_id: string }[]) => void family.push({ id, songIds: rows.map((r) => `back:${r.song_id}`) }),
    },
    mirrors: { songsAdded: () => {}, songsRemoved: () => {} },
  } as unknown as Ctx;
  return { ctx, calls, family, lists };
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

describe('show in and remove from playlists', () => {
  const lists = () => ({
    a: { owner: 'adam', entry: ['s1', 's2', 's1'] },
    b: { owner: 'Adam', entry: ['s3', 's1'] },
    c: { owner: 'allison', entry: ['s1'] },
    d: { owner: 'adam', entry: ['s1'], smart: true },
    f: { owner: 'service', entry: ['s1'] },
  });

  it('lists every playlist with its songs, and which ones you can take songs out of', async () => {
    const out = await new PlaylistSongs(fakeCtx(lists()).ctx).all(user);
    expect(out.map((p) => [p.id, p.kind, p.removable, p.owner])).toEqual([
      ['a', 'own', true, null],
      ['b', 'own', true, null],
      ['c', 'shared', false, 'allison'],
      ['d', 'smart', false, null],
      ['f', 'family', true, null],
    ]);
    expect(out[0]!.songIds).toEqual(['s1', 's2']);
  });

  it('removes songs from the chosen playlists only, whatever their position', async () => {
    const { ctx, calls, family } = fakeCtx(lists());
    const r = await new PlaylistSongs(ctx).change(user, ['s1'], [], ['a', 'b', 'f']);
    expect(calls).toEqual([
      { method: 'updatePlaylist', params: { playlistId: 'a', songIndexToRemove: ['0', '2'] } },
      { method: 'updatePlaylist', params: { playlistId: 'b', songIndexToRemove: ['1'] } },
      { method: 'updatePlaylist', params: { playlistId: 'f', songIndexToRemove: ['0'] } },
    ]);
    expect(family).toEqual([{ id: 'f', songIds: ['s1'] }]);
    expect(r.removed.map((x) => [x.id, x.count])).toEqual([['a', 2], ['b', 1], ['f', 1]]);
    expect(r.failed).toEqual([]);
  });

  it("leaves other people's and smart playlists alone, and still does the rest", async () => {
    const { ctx, calls } = fakeCtx(lists());
    const ps = new PlaylistSongs(ctx);
    const r = await ps.change(user, ['s1'], [], ['c', 'd', 'gone', 'b']);
    expect(r.removed.map((x) => x.id)).toEqual(['b']);
    expect(r.failed.map((x) => x.id).sort()).toEqual(['c', 'd', 'gone']);
    expect(calls.length).toBe(1);
    await expect(ps.change(user, ['s1'], [], ['c'])).rejects.toThrow('Only the owner');
    await expect(ps.change(user, ['s1'], ['d'], [])).rejects.toThrow('fills itself');
  });

  it('counts another copy of a song as the same song', async () => {
    const f = fakeCtx({ a: { owner: 'adam', entry: ['album1', 's2'] }, b: { owner: 'adam', entry: ['s2'] } }, [['album1', 'bestof1', 'single1']]);
    const ps = new PlaylistSongs(f.ctx);
    const [a, b] = await ps.all(user);
    expect(a!.songIds).toEqual(['album1', 's2', 'bestof1', 'single1']);
    expect(a!.copies).toEqual({ bestof1: 'album1', single1: 'album1' });
    expect(a!.songCount).toBe(2);
    expect(b!.songIds).toEqual(['s2']);
    expect((await ps.membership(user, ['bestof1'])).find((p) => p.id === 'a')!.contains).toEqual(['bestof1']);
    // Adding the best-of copy where the album's already is does nothing; removing it takes the album's out.
    expect((await ps.change(user, ['bestof1'], ['a', 'b'], [])).added.map((x) => [x.id, x.count])).toEqual([['a', 0], ['b', 1]]);
    expect(f.lists.b!.entry).toEqual(['s2', 'bestof1']);
    await ps.change(user, ['single1'], [], ['a', 'b']);
    expect([f.lists.a!.entry, f.lists.b!.entry]).toEqual([['s2'], ['s2']]);
  });

  it("never passes off a playlist Navidrome didn't answer for as empty", async () => {
    const f = fakeCtx({ a: { owner: 'adam', entry: ['s1'] }, b: { owner: 'adam', entry: ['s1'], down: true } });
    const ps = new PlaylistSongs(f.ctx);
    const first = await ps.all(user);
    expect(first.map((p) => [p.id, p.songIds, p.problem])).toEqual([['a', ['s1'], undefined], ['b', [], true]]);
    // It answers again: the failure wasn't remembered.
    f.lists.b!.down = false;
    expect((await ps.all(user))[1]!.songIds).toEqual(['s1']);
    // It changes, then stops answering: the songs last known, not none. Also after a restart.
    await ps.change(user, ['s9'], ['b'], []);
    f.lists.b!.down = true;
    expect((await ps.all(user))[1]!.songIds).toEqual(['s1']);
    expect((await new PlaylistSongs(f.ctx).all(user))[1]!.songIds).toEqual(['s1']);
    // And a removal says it failed instead of "Removed".
    const r = await ps.change(user, ['s1'], [], ['a', 'b']);
    expect(r.failed.map((x) => [x.id, x.message])).toEqual([['b', 'Navidrome did not answer.']]);
  });

  it('undoes a removal, back in the same places', async () => {
    const f = fakeCtx({ a: { owner: 'adam', entry: ['s1', 's2', 's3', 's1'] }, f: { owner: 'service', entry: ['s2', 's1'] } });
    const ps = new PlaylistSongs(f.ctx);
    const r = await ps.change(user, ['s1'], [], ['a', 'f']);
    expect([f.lists.a!.entry, f.lists.f!.entry]).toEqual([['s2', 's3'], ['s2']]);
    await expect(ps.undo({ ...user, id: 'someone else' }, r.undo!)).rejects.toThrow('too late');
    await ps.undo(user, r.undo!);
    expect([f.lists.a!.entry, f.lists.f!.entry]).toEqual([['s1', 's2', 's3', 's1'], ['s2', 's1']]);
    expect(f.family.at(-1)).toEqual({ id: 'f', songIds: ['back:s1'] });
    await expect(ps.undo(user, r.undo!)).rejects.toThrow('too late');
  });

  it('never rewrites a playlist that has songs Navidrome is hiding', async () => {
    const f = fakeCtx({ a: { owner: 'adam', entry: ['s1', 's2', 's3'], hidden: 1 } });
    const ps = new PlaylistSongs(f.ctx);
    const r = await ps.change(user, ['s1'], [], ['a']);
    await ps.undo(user, r.undo!);
    expect(f.calls.map((c) => c.method)).toEqual(['updatePlaylist', 'append']);
    expect(f.lists.a!.entry).toEqual(['s2', 's3', 's1']);
  });

  it('takes out the copy that was picked, even when the playlist moved on', async () => {
    const f = fakeCtx({ a: { owner: 'adam', entry: ['s1', 's2', 's3', 's1', 's4'] } });
    const ps = new PlaylistSongs(f.ctx);
    const r = await ps.removeAt(user, 'a', [{ index: 3, songId: 's1' }]);
    expect(f.lists.a!.entry).toEqual(['s1', 's2', 's3', 's4']);
    await ps.undo(user, r.undo!);
    expect(f.lists.a!.entry).toEqual(['s1', 's2', 's3', 's1', 's4']);
    // The page showed s4 at 2 and a song that's gone: only s4 goes.
    await ps.removeAt(user, 'a', [{ index: 2, songId: 's4' }, { index: 0, songId: 'gone' }]);
    expect(f.lists.a!.entry).toEqual(['s1', 's2', 's3', 's1']);
  });

  it('handles quick taps one after another', async () => {
    const f = fakeCtx({ a: { owner: 'adam', entry: ['s1', 's2', 's3', 's4'] } });
    const ps = new PlaylistSongs(f.ctx);
    await Promise.all([ps.change(user, ['s1'], [], ['a']), ps.change(user, ['s2'], [], ['a']), ps.change(user, ['s9'], ['a'], []), ps.change(user, ['s9'], ['a'], []), ps.change(user, ['s3'], [], ['a'])]);
    expect(f.lists.a!.entry).toEqual(['s4', 's9']);
  });
});

describe('mirrored playlists', () => {
  it("don't bring back a song that was taken out, until it's added again", async () => {
    const db = new Db(path.join(mkdtempSync(path.join(tmpdir(), 'tp-mirror-')), 't.db'));
    db.run("INSERT INTO users (id, username, name, created_at) VALUES ('u1', 'adam', 'Adam', '2026-01-01')");
    const tracks = ['1', '2', '3'].map((id) => ({ id, title: `T${id}`, duration: 100, artists: [] }));
    db.run(
      "INSERT INTO mirrors (id, user_id, kind, source_id, title, navidrome_playlist_id, track_ids, status, created_at) VALUES ('m1', 'u1', 'import', 'x', 'Mix', 'nd1', ?, 'waiting', '2026-01-01')",
      JSON.stringify(tracks),
    );
    const saved: string[][] = [];
    const ctx = {
      db,
      kv: new KvCache(db),
      users: { get: () => user, creds: () => ({ username: 'adam', token: 't', salt: 's' }) },
      library: { withUser: (_: string, fn: () => Promise<void>) => fn(), findSong: (t: { id: string }) => `s${t.id}` },
      navidrome: {
        playlist: async () => ({ id: 'nd1', name: 'Mix' }),
        savePlaylist: async (_: unknown, o: { songIds: string[] }) => {
          saved.push(o.songIds);
          return 'nd1';
        },
      },
    } as unknown as Ctx;
    const m = new MirrorService(ctx);
    await m.sync('m1');
    m.songsRemoved('nd1', ['s2']);
    await m.sync('m1');
    expect(saved.at(-1)).toEqual(['s1', 's3']);
    expect(m.find('u1', 'import', 'x')!.status).toBe('synced');
    m.songsAdded('nd1', ['s2']);
    await m.sync('m1');
    expect(saved.at(-1)).toEqual(['s1', 's2', 's3']);
  });
});

describe('car playlist', () => {
  it('takes a song out of the car playlist once it is added somewhere else', async () => {
    const { ctx, calls } = fakeCtx({ car: { owner: 'adam', entry: ['s1', 's2', 's3'] }, b: { owner: 'adam', entry: [] } });
    (ctx as unknown as { users: { prefs: () => unknown } }).users.prefs = () => ({ carPlaylistId: 'car' });
    const ps = new PlaylistSongs(ctx);
    const creds = { username: 'adam', token: 't', salt: 's' };
    await ps.afterAdd(user, creds, 'b', ['s2', 's9']);
    expect(calls).toEqual([{ method: 'updatePlaylist', params: { playlistId: 'car', songIndexToRemove: ['1'] } }]);
    calls.length = 0;
    await ps.afterAdd(user, creds, 'car', ['s5']);
    expect(calls).toEqual([]);
  });
});
