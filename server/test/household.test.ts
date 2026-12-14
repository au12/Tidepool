import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { initSecretKey } from '../src/lib/crypto.js';
import { Db } from '../src/db/index.js';
import { Settings } from '../src/db/settings.js';
import { KvCache } from '../src/lib/cache.js';
import { SseHub } from '../src/lib/sse.js';
import { ConnectHub } from '../src/services/connect.js';
import { HouseholdService } from '../src/services/household.js';
import { firstStreamFromPlaylist, parseIcyTitle } from '../src/services/radio.js';
import { parseParametricEq } from '../src/services/autoeq.js';
import type { Ctx } from '../src/context.js';
import type { ServerEvent } from '@tidepool/shared';

describe('radio helpers', () => {
  it('reads playlists and stream titles', () => {
    expect(firstStreamFromPlaylist('[playlist]\nNumberOfEntries=1\nFile1=http://ice.example/live\nTitle1=x')).toBe('http://ice.example/live');
    expect(firstStreamFromPlaylist('#EXTM3U\n#EXTINF:-1,Radio\nhttps://s.example/a.mp3\n')).toBe('https://s.example/a.mp3');
    expect(firstStreamFromPlaylist('nothing here')).toBeNull();
    expect(parseIcyTitle("StreamTitle='Mara Quinn - Low Tide';StreamUrl='';")).toBe('Mara Quinn - Low Tide');
    expect(parseIcyTitle("StreamTitle='';")).toBeNull();
  });
});

describe('AutoEq', () => {
  it('reads Equalizer APO parametric files', () => {
    const p = parseParametricEq('Preamp: -6.0 dB\nFilter 1: ON LSC Fc 105 Hz Gain 5.5 dB Q 0.70\nFilter 2: ON PK Fc 180 Hz Gain -3.3 dB Q 0.57\nFilter 3: ON HSC Fc 10000 Hz Gain -1.1 dB Q 0.70\nFilter 4: OFF PK Fc 1 Hz Gain 0 dB Q 1');
    expect(p.preamp).toBe(-6);
    expect(p.filters).toEqual([
      { type: 'lowshelf', freq: 105, gain: 5.5, q: 0.7 },
      { type: 'peak', freq: 180, gain: -3.3, q: 0.57 },
      { type: 'highshelf', freq: 10000, gain: -1.1, q: 0.7 },
    ]);
  });
});

describe('Tidepool Connect', () => {
  const events: { user: string; device?: string; e: ServerEvent }[] = [];
  const sse = new SseHub();
  sse.toUser = (user, e) => void events.push({ user, e });
  sse.toDevice = (user, device, e) => void events.push({ user, device, e });
  sse.close();
  const hub = new ConnectHub({ sse } as unknown as Ctx);
  const song = (id: string) => ({ id, title: `Song ${id}` });
  const state = (over: object = {}) => ({ playing: true, song: song('b'), positionMs: 60_000, durationMs: 200_000, volume: 0.8, index: 1, shuffle: false, repeat: 'off' as const, queueVersion: 1, at: Date.now(), ...over });

  it('lists only your own devices and moves playback between them', () => {
    const closePhone = hub.register('adam', { id: 'phone-1234', name: 'iPhone', kind: 'ios' }, true);
    hub.register('adam', { id: 'desk-12345', name: 'Chrome on Mac', kind: 'web' }, true);
    hub.register('allison', { id: 'her-phone1', name: 'iPhone', kind: 'ios' }, true);
    hub.report('adam', 'phone-1234', state(), [song('a'), song('b'), song('c')]);
    const list = hub.list('adam');
    expect(list.map((d) => d.id)).toEqual(['phone-1234', 'desk-12345']);
    expect(list[0]!.queueLength).toBe(3);
    expect(() => hub.send('allison', 'phone-1234', { from: null, action: 'pause' })).toThrow();

    events.length = 0;
    hub.transfer('adam', 'phone-1234', 'desk-12345', 'desk-12345');
    const cmds = events.filter((x) => x.e.type === 'connect-command');
    expect(cmds.map((x) => x.device)).toEqual(['desk-12345', 'phone-1234']);
    const load = cmds[0]!.e as Extract<ServerEvent, { type: 'connect-command' }>;
    expect(load.command.action).toBe('load');
    expect(load.command.index).toBe(1);
    expect(load.command.queue?.length).toBe(3);
    expect(load.command.positionMs).toBeGreaterThanOrEqual(60_000);

    // A device without an open stream gets commands when it next checks in.
    closePhone();
    hub.send('adam', 'phone-1234', { from: null, action: 'next' });
    expect(hub.report('adam', 'phone-1234', state({ playing: false })).map((c) => c.action)).toEqual(['next']);
    expect(hub.take('adam', 'phone-1234')).toEqual([]);
  });
});

describe('household', () => {
  it('blends favorites from people who share, only songs the viewer can see', async () => {
    initSecretKey(mkdtempSync(path.join(tmpdir(), 'tp-key-')));
    const db = new Db(path.join(mkdtempSync(path.join(tmpdir(), 'tp-db-')), 'db.sqlite'));
    const now = new Date().toISOString();
    for (const [id, name, prefs, libs] of [
      ['u1', 'adam', '{"shareListening":true}', '[1]'],
      ['u2', 'allison', '{"shareListening":true}', '[1,2]'],
      ['u3', 'guest', '{}', '[1]'],
    ]) {
      db.run("INSERT INTO users (id, username, name, prefs, created_at, library_ids, nd_salt, nd_token, creds_valid) VALUES (?, ?, ?, ?, ?, ?, 'x', 'x', 1)", id, name, name, prefs, now, libs);
    }
    const lib = (id: string, l: number) => db.run("INSERT INTO library_tracks (id, title, n_title, n_artist, n_album, n_album_artist, seen_at, library_id) VALUES (?, ?, '', '', '', '', ?, ?)", id, id, now, l);
    for (const id of ['a1', 'a2', 'shared']) lib(id, 1);
    for (const id of ['her1', 'her2']) lib(id, 2);
    const favs: Record<string, string[]> = { adam: ['a1', 'a2', 'shared'], allison: ['shared', 'her1', 'her2'], guest: ['a1'] };
    const users = {
      get: (id: string) => db.get('SELECT * FROM users WHERE id = ?', id),
      prefs: (u: { prefs: string }) => ({ shareListening: false, ...JSON.parse(u.prefs) }),
      creds: (u: { username: string }) => ({ username: u.username, salt: '', token: '' }),
      serviceCreds: () => ({ username: 'admin', salt: '', token: '' }),
    };
    const navidrome = {
      starred: async (c: { username: string }) => ({ songs: favs[c.username]!.map((id) => ({ id, title: id, starred: 'yes' })) }),
      albumList: async () => [],
      album: async () => ({ songs: [] }),
    };
    const ctx = { db, kv: new KvCache(db), settings: new Settings(db), users, navidrome, log: { debug() {}, warn() {} } } as unknown as Ctx;
    const h = new HouseholdService(ctx);
    const adam = users.get('u1') as never;
    const mix = await h.blend(adam);
    expect(mix.members.map((m) => m.name)).toEqual(['adam', 'allison']);
    const ids = mix.songs.map((s) => s.id);
    expect(ids[0]).toBe('shared');
    expect(ids).not.toContain('her1'); // Allison's own library; Adam can't play it
    expect(ids.sort()).toEqual(['a1', 'a2', 'shared']);
    expect(mix.songs.every((s) => !('starred' in s))).toBe(true);
    expect(h.sharers(adam).map((m) => m.name)).toEqual(['allison']);
  });
});
