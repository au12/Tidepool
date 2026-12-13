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
  it('env overrides lock values and secrets are sealed at rest', () => {
    const db = new Db(':memory:');
    const s = new Settings(db, { tidarrUrl: 'http://tidarr:8484' });
    expect(s.get('tidarrUrl')).toBe('http://tidarr:8484');
    expect(s.set({ tidarrUrl: 'http://other' })).toEqual([]);
    s.set({ tidarrApiKey: 'super-secret', memberMaxTracks: 99999 });
    expect(s.get('tidarrApiKey')).toBe('super-secret');
    expect(s.get('memberMaxTracks')).toBe(5000);
    const raw = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'tidarrApiKey'");
    expect(raw?.value.startsWith('v1.')).toBe(true);
    expect(s.toAdmin().tidarrApiKey.value).toBe('••••••••');
    expect(s.toAdmin().tidarrUrl.locked).toBe(true);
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
