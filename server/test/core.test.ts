import { describe, expect, it, beforeAll } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as OTPAuth from 'otpauth';
import { normArtist, normBarcode, normIsrc, normText, similarity, stripQualifiers } from '../src/lib/normalize.js';
import { ipInCidrs, parseCidr, parseCidrList, parseIp } from '../src/lib/ip.js';
import { initSecretKey, seal, tryUnseal, unseal, hmac } from '../src/lib/crypto.js';
import { consumeRecoveryCode, newRecoveryCodes, newSecret, verifyTotp } from '../src/auth/totp.js';
import { parseApplePage, parseSpotifyEmbed } from '../src/integrations/playlists.js';
import { detectImport, parseTidalUrl } from '../src/services/links.js';
import { Db } from '../src/db/index.js';
import { LoginThrottle } from '../src/security/throttle.js';
import { Settings } from '../src/db/settings.js';

beforeAll(() => {
  initSecretKey(mkdtempSync(path.join(tmpdir(), 'tp-key-')));
});

describe('normalisation', () => {
  it('drops edition notes but keeps different recordings apart', () => {
    expect(normText('Wish You Were Here (2011 Remastered Version)')).toBe(normText('Wish You Were Here'));
    expect(normText('Song - Remastered 2009')).toBe(normText('Song'));
    expect(normText('Song (Live at Wembley)')).not.toBe(normText('Song'));
    expect(normText('Song (Acoustic Version)')).not.toBe(normText('Song'));
    expect(stripQualifiers('Track (feat. Somebody)')).toBe('Track ');
  });

  it('folds accents, ampersands and articles', () => {
    expect(normArtist('Beyoncé')).toBe('beyonce');
    expect(normArtist('Kestrel & Fox')).toBe(normArtist('Kestrel and Fox'));
    expect(normArtist('The Low Tides')).toBe(normArtist('Low Tides'));
    expect(normArtist('Mara Quinn feat. Elio Marsh')).toBe('mara quinn');
  });

  it('normalises ISRCs and barcodes', () => {
    expect(normIsrc('us-rc1-76-07839')).toBe('USRC17607839');
    expect(normBarcode('0 19604 80000 1')).toBe(normBarcode('19604800001'));
  });

  it('scores similarity sensibly', () => {
    expect(similarity('blue daydreams', 'blue daydreams')).toBe(1);
    expect(similarity('blue daydreams', 'daydreams')).toBeGreaterThan(0.8);
    expect(similarity('blue daydreams', 'red horizons')).toBe(0);
  });
});

describe('ip / cidr', () => {
  it('parses v4, v6 and mapped addresses', () => {
    expect(parseIp('10.0.10.42')?.family).toBe(4);
    expect(parseIp('::ffff:10.0.10.42')?.family).toBe(4);
    expect(parseIp('fd00::1')?.family).toBe(6);
    expect(parseIp('not-an-ip')).toBeNull();
    expect(parseCidr('10.0.10.0/33')).toBeNull();
  });

  it('matches only inside the admin networks', () => {
    const cidrs = parseCidrList('10.0.10.0/24, fc00::/7, 127.0.0.0/8');
    expect(ipInCidrs('10.0.10.200', cidrs)).toBe(true);
    expect(ipInCidrs('::ffff:10.0.10.7', cidrs)).toBe(true);
    expect(ipInCidrs('10.0.11.1', cidrs)).toBe(false);
    expect(ipInCidrs('203.0.113.9', cidrs)).toBe(false);
    expect(ipInCidrs('fd12:3456::1', cidrs)).toBe(true);
    expect(ipInCidrs('2001:db8::1', cidrs)).toBe(false);
    expect(ipInCidrs(undefined, cidrs)).toBe(false);
  });
});

describe('crypto', () => {
  it('seals and unseals with purpose binding', () => {
    const s = seal('hunter2', 'nd-creds');
    expect(s.startsWith('v1.')).toBe(true);
    expect(unseal(s, 'nd-creds')).toBe('hunter2');
    expect(tryUnseal(s, 'totp')).toBeNull();
    const parts = s.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(tryUnseal(parts.join('.'), 'nd-creds')).toBeNull();
  });

  it('hmac is stable per purpose', () => {
    expect(hmac('preview', 'a')).toBe(hmac('preview', 'a'));
    expect(hmac('preview', 'a')).not.toBe(hmac('other', 'a'));
  });
});

describe('totp', () => {
  it('accepts a fresh code once and refuses replays', () => {
    const secret = newSecret();
    const code = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate();
    const first = verifyTotp(secret, code, 0);
    expect(first.ok).toBe(true);
    const replay = verifyTotp(secret, code, first.ok ? first.step : 0);
    expect(replay.ok).toBe(false);
    expect(verifyTotp(secret, '12345', 0).ok).toBe(false);
  });

  it('recovery codes are single use', () => {
    const { codes, hashes } = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    const left = consumeRecoveryCode(hashes, codes[3]!.toUpperCase());
    expect(left).toHaveLength(9);
    expect(consumeRecoveryCode(left!, codes[3]!)).toBeNull();
  });
});

describe('link parsing', () => {
  it('reads Tidal links', () => {
    expect(parseTidalUrl('https://listen.tidal.com/album/251082404')).toEqual({ kind: 'album', id: '251082404' });
    expect(parseTidalUrl('https://tidal.com/browse/playlist/0d5165ae-81b4-4c3c-9ab4-3a1b7b4f2f6b')?.kind).toBe('playlist');
    expect(parseTidalUrl('https://evil.example/album/1')).toBeNull();
  });

  it('detects playlist imports', () => {
    expect(detectImport('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc')?.source).toBe('spotify');
    expect(detectImport('spotify:playlist:37i9dQZF1DXcBWIGoYBM5M')?.id).toBe('37i9dQZF1DXcBWIGoYBM5M');
    expect(detectImport('https://music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb')?.source).toBe('apple');
    expect(detectImport('https://music.apple.com.evil.example/us/playlist/x/pl.abcdef12')).toBeNull();
  });
});

describe('playlist page parsers', () => {
  it('parses a Spotify embed page', () => {
    const entity = { type: 'playlist', name: 'Road Trip', trackList: [{ title: 'Song A', subtitle: 'Artist One, Artist Two', duration: 201500 }] };
    const html = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity } } } } })}</script></body></html>`;
    const pl = parseSpotifyEmbed(html);
    expect(pl.title).toBe('Road Trip');
    expect(pl.tracks[0]).toMatchObject({ title: 'Song A', artists: ['Artist One', 'Artist Two'], duration: 202 });
  });

  it('parses Apple Music JSON-LD as a fallback', () => {
    const ld = { '@type': 'MusicPlaylist', name: 'Chill Hits', track: [{ name: 'Calm', duration: 'PT3M21S', byArtist: { name: 'Glass Lagoon' } }] };
    const html = `<html><head><meta property="og:title" content="Chill Hits on Apple Music"></head><body><script type="application/ld+json">${JSON.stringify(ld)}</script></body></html>`;
    const pl = parseApplePage(html);
    expect(pl.title).toBe('Chill Hits');
    expect(pl.tracks[0]).toMatchObject({ title: 'Calm', artists: ['Glass Lagoon'], duration: 201 });
  });

  it('prefers Apple serialized data when present', () => {
    const data = { sections: [{ items: [{ title: 'One', artistName: 'A', duration: 180000 }, { title: 'Two', artistName: 'B', duration: 200000 }] }] };
    const html = `<html><body><script type="application/json" id="serialized-server-data">${JSON.stringify(data)}</script></body></html>`;
    const pl = parseApplePage(html);
    expect(pl.tracks.map((t) => t.title)).toEqual(['One', 'Two']);
    expect(pl.tracks[1]?.duration).toBe(200);
  });
});

describe('login throttle', () => {
  it('locks a username after five failures and unlocks on success', () => {
    const db = new Db(':memory:');
    const t = new LoginThrottle(db);
    const keys = LoginThrottle.keys('Sarah', '203.0.113.9');
    for (let i = 0; i < 4; i++) expect(t.fail(keys).locked).toBe(false);
    const st = t.fail(keys);
    expect(st.locked).toBe(true);
    expect(st.retryAfterSec).toBeGreaterThan(30);
    expect(t.check(LoginThrottle.keys('sarah', '198.51.100.1')).locked).toBe(true);
    t.succeed([keys[0]!]);
    expect(t.check(LoginThrottle.keys('sarah', '198.51.100.1')).locked).toBe(false);
  });
});

describe('settings', () => {
  it('secrets are sealed at rest and only ADMIN_CIDRS can lock a value', () => {
    const db = new Db(':memory:');
    const s = new Settings(db, { adminCidrs: '10.0.0.0/8' });
    expect(s.get('adminCidrs')).toBe('10.0.0.0/8');
    expect(s.set({ adminCidrs: '192.168.1.0/24' })).toEqual([]);
    s.set({ lastfmApiKey: 'super-secret', memberMaxTracks: 99999 });
    expect(s.get('lastfmApiKey')).toBe('super-secret');
    expect(s.get('memberMaxTracks')).toBe(5000);
    const raw = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'lastfmApiKey'");
    expect(raw?.value.startsWith('v1.')).toBe(true);
    expect(s.toAdmin().lastfmApiKey.value).toBe('••••••••');
    expect(s.toAdmin().adminCidrs.locked).toBe(true);
    expect(s.toAdmin().publicUrl.locked).toBe(false);
  });

  it('copies old container variables in once, then the app wins', () => {
    const db = new Db(':memory:');
    const s = new Settings(db);
    const first = s.seedFromEnv({ publicUrl: 'https://music.example.com', navidromeUrl: 'http://nd:4533', unknownThing: 'x' });
    expect(first.imported.sort()).toEqual(['navidromeUrl', 'publicUrl']);
    expect(s.get('publicUrl')).toBe('https://music.example.com');
    s.set({ publicUrl: 'https://new.example.com' });
    const again = new Settings(db).seedFromEnv({ publicUrl: 'https://music.example.com' });
    expect(again).toEqual({ imported: [], ignored: ['publicUrl'] });
    expect(new Settings(db).get('publicUrl')).toBe('https://new.example.com');
  });
});

describe('tidarr instances', () => {
  const user = (db: Db, id: string) =>
    db.run("INSERT INTO users (id, username, name, created_at) VALUES (?, ?, ?, '2026-01-01')", id, id, id);

  it('turns the old single tidarr into the first instance and backfills old requests', async () => {
    const { TidarrPool } = await import('../src/services/tidarrs.js');
    const db = new Db(':memory:');
    const s = new Settings(db);
    // An older version saved tidarr in settings
    db.run("INSERT INTO settings (key, value, secret) VALUES ('tidarrUrl', 'http://old:8484', 0)");
    db.run("INSERT INTO settings (key, value, secret) VALUES ('tidarrApiKey', ?, 1)", seal('old-key', 'settings'));
    user(db, 'u1');
    db.run(
      `INSERT INTO requests (id, user_id, kind, tidal_id, title, url, status, source, created_at, updated_at)
       VALUES ('r1', 'u1', 'album', '1', 'A', 'u', 'queued', 'manual', '2026-01-01', '2026-01-01')`,
    );
    const pool = new TidarrPool(db);
    expect(pool.bootstrap(s, {})).toEqual({ imported: true, ignoredEnv: false });
    const [main] = pool.list();
    expect(main).toMatchObject({ name: 'tidarr', url: 'http://old:8484', hasApiKey: true, isDefault: true });
    expect(db.get('SELECT 1 FROM settings WHERE key = ?', 'tidarrUrl')).toBeUndefined();
    expect(db.get<{ t: string }>("SELECT tidarr_instance_id AS t FROM requests WHERE id = 'r1'")?.t).toBe(main!.id);
    // Second start: nothing more to import; a leftover env var is reported as ignored
    expect(pool.bootstrap(s, { tidarrUrl: 'http://env:8484' })).toEqual({ imported: false, ignoredEnv: true });
  });

  it('prefers the env value over a stored one, like the old lock did', async () => {
    const { TidarrPool } = await import('../src/services/tidarrs.js');
    const db = new Db(':memory:');
    db.run("INSERT INTO settings (key, value, secret) VALUES ('tidarrUrl', 'http://stored:8484', 0)");
    const pool = new TidarrPool(db);
    pool.bootstrap(new Settings(db), { tidarrUrl: 'http://env:8484', tidarrApiKey: 'k' });
    expect(pool.list()[0]).toMatchObject({ url: 'http://env:8484', hasApiKey: true });
  });

  it('assigns people, keeps one default, and refuses to remove a busy instance', async () => {
    const { TidarrPool } = await import('../src/services/tidarrs.js');
    const db = new Db(':memory:');
    const pool = new TidarrPool(db);
    const adam = pool.add({ name: 'Adam', url: 'http://tidarr:8484/', apiKey: 'a' });
    const sarah = pool.add({ name: 'Sarah', url: 'http://tidarr-sarah:8484', apiKey: 'b' });
    expect(adam.isDefault).toBe(true);
    expect(adam.url).toBe('http://tidarr:8484');
    user(db, 'adam');
    user(db, 'sarah');
    pool.assignUser('sarah', sarah.id);
    expect(pool.forUser('adam')).toBe(adam.id);
    expect(pool.forUser('sarah')).toBe(sarah.id);
    expect(pool.client(sarah.id)).toBe(pool.client(sarah.id));

    // Masked key leaves the stored key alone
    pool.update(sarah.id, { apiKey: '••••••••', name: 'Sarah’s music' });
    expect(pool.list().find((i) => i.id === sarah.id)).toMatchObject({ name: 'Sarah’s music', hasApiKey: true, people: 1 });

    pool.update(sarah.id, { isDefault: true });
    expect(pool.defaultId()).toBe(sarah.id);
    expect(pool.list().filter((i) => i.isDefault)).toHaveLength(1);

    db.run(
      `INSERT INTO requests (id, user_id, kind, tidal_id, title, url, status, source, tidarr_instance_id, created_at, updated_at)
       VALUES ('r1', 'sarah', 'album', '1', 'A', 'u', 'downloading', 'manual', ?, '2026-01-01', '2026-01-01')`,
      sarah.id,
    );
    expect(() => pool.remove(sarah.id)).toThrow(/still has 1 download/);
    db.run("UPDATE requests SET status = 'available' WHERE id = 'r1'");
    pool.remove(sarah.id);
    expect(pool.defaultId()).toBe(adam.id);
    expect(pool.forUser('sarah')).toBe(adam.id);
    expect(() => pool.add({ name: ' ', url: 'http://x' })).toThrow();
    expect(() => pool.add({ name: 'x', url: 'ftp://x' })).toThrow();
  });
});

describe('subsonic passthrough', () => {
  it('drops client credentials and forces json for API calls', async () => {
    const { subsonicQuery, SUBSONIC_METHODS } = await import('../src/routes/subsonic.js');
    const q = subsonicQuery('getAlbum', { id: 'al-1', u: 'evil', t: 'x', s: 'y', p: 'enc:00', apiKey: 'k', f: 'jsonp', callback: 'cb' });
    expect(q.get('id')).toBe('al-1');
    for (const k of ['u', 't', 's', 'p', 'apiKey', 'callback']) expect(q.has(k)).toBe(false);
    expect(q.get('f')).toBe('json');
    const s = subsonicQuery('stream', { id: 'tr-1', format: 'mp3', maxBitRate: '320' });
    expect(s.has('f')).toBe(false);
    expect(s.get('maxBitRate')).toBe('320');
    expect(SUBSONIC_METHODS.has('createUser')).toBe(false);
    expect(SUBSONIC_METHODS.has('startScan')).toBe(false);
  });

  it('treats state changes as writes and cleans POST bodies', async () => {
    const { SUBSONIC_WRITES, SUBSONIC_METHODS, subsonicBody } = await import('../src/routes/subsonic.js');
    for (const m of ['star', 'scrobble', 'createPlaylist', 'savePlayQueue']) expect(SUBSONIC_WRITES.has(m)).toBe(true);
    for (const m of ['getAlbum', 'stream', 'getCoverArt']) expect(SUBSONIC_WRITES.has(m)).toBe(false);
    for (const m of SUBSONIC_WRITES) expect(SUBSONIC_METHODS.has(m)).toBe(true);
    const b = subsonicBody({ id: 'x', songId: ['a', 2, { no: 1 }], u: 'evil', t: 't', f: 'xml', 'bad key': 'z', public: true });
    expect(b).toEqual({ id: 'x', songId: ['a', '2'], public: 'true' });
    expect(subsonicBody(null)).toEqual({});
    expect(subsonicBody(['a'])).toEqual({});
  });
});

describe('adding a Tidal playlist to a Navidrome playlist', () => {
  const t = (id: string, title = `Song ${id}`) => ({ id, title, version: null, duration: 200, isrc: null, artists: [{ id: '1', name: 'Artist' }] });

  it('appends only songs that are in the library and not already in the playlist', async () => {
    const { planAppend } = await import('../src/services/appends.js');
    const map: Record<string, string | null> = { a: 'nd-a', b: 'nd-b', c: null, d: 'nd-d', e: 'nd-a' };
    const plan = planAppend([t('a'), t('b'), t('c'), t('d'), t('e')], {}, (x) => map[x.id] ?? null, new Set(['nd-b']));
    expect(plan.toAdd).toEqual(['nd-a', 'nd-d']);
    expect(plan.handled).toEqual({ a: 'added', b: 'there', d: 'added', e: 'there' });
    expect(plan.missing.map((x) => x.id)).toEqual(['c']);
  });

  it('never re-adds songs it already handled (so removing one later sticks)', async () => {
    const { planAppend } = await import('../src/services/appends.js');
    const plan = planAppend([t('a'), t('c')], { a: 'added' }, (x) => (x.id === 'a' ? 'nd-a' : 'nd-c'), new Set());
    expect(plan.toAdd).toEqual(['nd-c']);
    expect(plan.handled).toEqual({ c: 'added' });
  });
});

describe('library scope per person', () => {
  it('only counts Navidrome libraries the person can see', async () => {
    const { LibraryService } = await import('../src/services/library.js');
    const db = new Db(':memory:');
    db.run("INSERT INTO users (id, username, name, created_at, library_ids) VALUES ('adam', 'adam', 'Adam', '2026-01-01', '[1]')");
    db.run("INSERT INTO users (id, username, name, created_at, library_ids) VALUES ('allison', 'allison', 'Allison', '2026-01-01', '[1,2]')");
    db.run("INSERT INTO users (id, username, name, created_at) VALUES ('old', 'old', 'Old', '2026-01-01')");
    const add = (id: string, title: string, lib: number | null) =>
      db.run(
        `INSERT INTO library_tracks (id, title, artist, album, album_artist, album_id, duration, n_title, n_artist, n_album, n_album_artist, seen_at, library_id)
         VALUES (?, ?, 'Artist', 'Album', 'Artist', ?, 200, ?, 'artist', ?, 'artist', '2026-01-01', ?)`,
        id,
        title,
        `al-${title}`,
        normText(title),
        normText(`Album ${title}`),
        lib,
      );
    add('s1', 'Shared Song', 1);
    add('s2', 'Her Song', 2);
    add('s3', 'Unknown Song', null);
    const lib = new LibraryService({ db } as never);
    const t = (title: string) => ({ title, version: null, duration: 200, isrc: null, artists: [{ id: '1', name: 'Artist' }] });
    // No scope (background, admin views): everything
    expect(lib.findSong(t('Her Song'))).toBe('s2');
    lib.withUser('adam', () => {
      expect(lib.findSong(t('Shared Song'))).toBe('s1');
      expect(lib.findSong(t('Her Song'))).toBeNull();
      expect(lib.findSong(t('Unknown Song'))).toBe('s3');
    });
    lib.withUser('allison', () => expect(lib.findSong(t('Her Song'))).toBe('s2'));
    // What Shuffle all draws from, by title
    expect(lib.withUser('adam', () => lib.songIds())).toEqual(['s1', 's3']);
    expect(lib.withUser('allison', () => lib.songIds())).toEqual(['s2', 's1', 's3']);
    expect(lib.withUser('allison', () => lib.songIds(2))).toEqual(['s2', 's3']);
    // Not known yet which libraries they see: everything
    lib.withUser('old', () => expect(lib.findSong(t('Her Song'))).toBe('s2'));
    expect(lib.withUser('adam', () => lib.artistStatus({ id: '1', name: 'Artist' } as never)).have).toBe(2);
    expect(lib.withUser('allison', () => lib.artistStatus({ id: '1', name: 'Artist' } as never)).have).toBe(3);
  });
});

describe('Tidepool admins', () => {
  it('starts from the Navidrome role, keeps an override across sign-ins, and never drops the last admin', async () => {
    const { UserService } = await import('../src/services/users.js');
    const db = new Db(':memory:');
    const revoked: string[] = [];
    const users = new UserService({ db, sessions: { revokeAllForUser: (id: string) => revoked.push(id) } } as never);
    const login = (id: string, isAdmin: boolean) =>
      users.upsertFromLogin({ id, username: id, name: id, isAdmin, subsonicSalt: 's', subsonicToken: 't' });
    const admin = login('admin', true);
    const adam = login('adam', false);
    expect(admin.is_admin).toBe(1);
    expect(adam.is_admin).toBe(0);

    users.setAdmin(admin, 'adam', true);
    expect(users.get('adam')!.is_admin).toBe(1);
    expect(revoked).toEqual(['adam']); // signs in again and sets up two-step
    expect(login('adam', false).is_admin).toBe(1); // Navidrome still says member: override wins
    expect(users.get('adam')!.nd_admin).toBe(0);

    expect(() => users.setAdmin(adam, 'adam', false)).toThrow(/your own role/);
    users.setAdmin(adam, 'admin', false);
    expect(login('admin', true).is_admin).toBe(0);
    expect(() => users.setAdmin(admin, 'adam', false)).toThrow(/at least one admin/);
    users.setAdmin(adam, 'admin', null); // back to Navidrome's role
    expect(users.get('admin')!.is_admin).toBe(1);
  });
});
