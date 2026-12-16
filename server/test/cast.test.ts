import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { initSecretKey } from '../src/lib/crypto.js';
import { makeCastKey, pickCastBase, verifyCastKey } from '../src/cast/service.js';
import { candidateLocations, describe as describeRenderer, didl, dlnaFeatures, hms, parseHms, plays, soap, spelledFor, AVT } from '../src/cast/upnp.js';
import { parseXml, find } from '../src/cast/xml.js';
import { iscpPacket, isNetworkInput, powerKind, readPower, setPower } from '../src/cast/power.js';
// @ts-expect-error plain JS dev mock
import { startRenderer } from '../../dev/mock/renderer.mjs';

beforeAll(() => {
  initSecretKey(mkdtempSync(path.join(tmpdir(), 'tp-key-')));
});

describe('cast keys', () => {
  it('round-trips, expires and rejects tampering', () => {
    const now = Date.now();
    const k = makeCastKey('u-adam', now);
    expect(verifyCastKey(k, now)).toBe('u-adam');
    expect(verifyCastKey(k, now + 25 * 3600_000)).toBeNull();
    expect(verifyCastKey(k.replace('u-adam', 'u-sarah'), now)).toBeNull();
    expect(verifyCastKey(`${k}x`, now)).toBeNull();
    expect(verifyCastKey('garbage', now)).toBeNull();
  });
});

describe('the address speakers fetch songs from', () => {
  const docker = { port: 8080, interfaces: ['172.17.0.5'], speakerHost: '10.0.10.30' };
  it('uses the admin setting first', () => {
    expect(pickCastBase({ ...docker, castBaseUrl: 'http://10.0.10.14:8080/', requestOrigin: 'https://tidepool.example.com' })).toBe('http://10.0.10.14:8080');
  });
  it('uses an interface on the speaker\'s network (host networking)', () => {
    expect(pickCastBase({ ...docker, interfaces: ['172.17.0.5', '10.0.10.14'], requestOrigin: 'https://tidepool.example.com' })).toBe('http://10.0.10.14:8080');
  });
  it('uses the phone\'s address when it is on the speaker\'s network', () => {
    expect(pickCastBase({ ...docker, homeUrl: 'http://tidepool.lan:8080', requestOrigin: 'http://10.0.10.14:8080' })).toBe('http://10.0.10.14:8080');
  });
  it('uses the home address when the phone came in through the public URL or a VPN', () => {
    const o = { ...docker, homeUrl: 'http://10.0.10.14:8080', publicUrl: 'https://tidepool.example.com' };
    expect(pickCastBase({ ...o, requestOrigin: 'https://tidepool.example.com' })).toBe('http://10.0.10.14:8080');
    expect(pickCastBase({ ...o, requestOrigin: 'http://100.101.102.103:8080' })).toBe('http://10.0.10.14:8080');
    expect(pickCastBase({ ...o, requestOrigin: 'http://192.168.50.2:8080' })).toBe('http://10.0.10.14:8080');
  });
  it('falls back to a private phone address, then the public URL', () => {
    expect(pickCastBase({ ...docker, requestOrigin: 'http://192.168.50.2:8080', publicUrl: 'https://tidepool.example.com' })).toBe('http://192.168.50.2:8080');
    expect(pickCastBase({ ...docker, requestOrigin: 'https://tidepool.example.com', publicUrl: 'https://tidepool.example.com' })).toBe('https://tidepool.example.com');
  });
  it('learns the home address from the phones when none is set', () => {
    expect(pickCastBase({ ...docker, learnedHome: 'http://10.0.10.14:8080', requestOrigin: 'https://tidepool.example.com', publicUrl: 'https://tidepool.example.com' })).toBe('http://10.0.10.14:8080');
  });
  it('leaves Chromecasts (no speaker host) on the old order', () => {
    expect(pickCastBase({ port: 8080, interfaces: [], homeUrl: 'http://10.0.10.14:8080', publicUrl: 'https://tidepool.example.com', requestOrigin: 'https://tidepool.example.com' })).toBe('https://tidepool.example.com');
  });
});

describe('upnp helpers', () => {
  it('parses namespaced XML and entities', () => {
    const doc = parseXml('<?xml version="1.0"?><s:Envelope xmlns:s="x"><s:Body><u:GetVolumeResponse><CurrentVolume>42</CurrentVolume><Note>a &amp; b &lt;c&gt;</Note></u:GetVolumeResponse></s:Body></s:Envelope>');
    expect(find(doc, 'CurrentVolume')?.text).toBe('42');
    expect(find(doc, 'Note')?.text).toBe('a & b <c>');
  });

  it('formats and reads times', () => {
    expect(hms(3725.5, true)).toBe('1:02:05.500');
    expect(parseHms('0:03:45')).toBe(225);
    expect(parseHms('NOT_IMPLEMENTED')).toBe(0);
  });

  it('writes DIDL-Lite with escaped metadata and DLNA flags', () => {
    const x = didl({ id: 't1', title: 'Rock & Roll <Live>', artist: 'A', url: 'http://h/s?a=1&b=2', mime: 'audio/flac', duration: 200, seekable: true });
    expect(x).toContain('<dc:title>Rock &amp; Roll &lt;Live&gt;</dc:title>');
    expect(x).toContain('protocolInfo="http-get:*:audio/flac:DLNA.ORG_OP=01;');
    expect(x).toContain('duration="0:03:20.000"');
    expect(x).toContain('http://h/s?a=1&amp;b=2');
  });

  it('matches sink protocols, including x- aliases', () => {
    const sinks = ['http-get:*:audio/x-flac:*', 'http-get:*:audio/mpeg:*'];
    expect(plays(sinks, 'audio/flac')).toBe(true);
    expect(plays(sinks, 'audio/mp4')).toBe(false);
    expect(plays([], 'audio/ogg')).toBe(true);
  });

  it('spells types the way the renderer does and gives only MP3 a DLNA profile', () => {
    expect(spelledFor(['http-get:*:audio/x-flac:*'], 'audio/flac')).toBe('audio/x-flac');
    expect(spelledFor(['http-get:*:audio/flac:*', 'http-get:*:audio/x-flac:*'], 'audio/flac')).toBe('audio/flac');
    expect(spelledFor([], 'audio/flac')).toBe('audio/flac');
    expect(dlnaFeatures('audio/mp4', true)).not.toContain('DLNA.ORG_PN');
    expect(dlnaFeatures('audio/mpeg', false)).toContain('DLNA.ORG_PN=MP3;');
  });

  it('knows where Denon/Marantz publish their description', () => {
    expect(candidateLocations('10.0.10.20')[0]).toBe('http://10.0.10.20:60006/upnp/desc/aios_device/aios_device.xml');
    expect(candidateLocations('10.0.10.20:8080')).toContain('http://10.0.10.20:8080/description.xml');
  });
});

describe('a Denon-like renderer', () => {
  let r: { close: () => void };
  const port = 19410 + Math.floor(Math.random() * 500);
  beforeAll(() => {
    r = startRenderer({ port, name: 'Test Room', speed: 1 });
  });
  afterAll(() => r.close());

  it('finds the embedded renderer, its controls, gapless support and formats', async () => {
    const info = await describeRenderer(`http://localhost:${port}/upnp/desc/aios_device/aios_device.xml`);
    expect(info.name).toBe('Test Room');
    expect(info.manufacturer).toBe('Denon');
    expect(info.avTransport).toBe(`http://localhost:${port}/upnp/control/AVTransport`);
    expect(info.renderingControl).toBeTruthy();
    expect(info.canNext).toBe(true);
    expect(plays(info.sinks, 'audio/flac')).toBe(true);
  });

  it('reports UPnP errors with their code', async () => {
    const url = `http://localhost:${port}/upnp/control/AVTransport`;
    await expect(soap(url, AVT, 'SetAVTransportURI', { InstanceID: 0, CurrentURI: 'http://x/y.flac', CurrentURIMetaData: '' })).rejects.toMatchObject({ code: 714 });
  });
});

describe('receiver power', () => {
  let r: { close: () => void; state: { power: string; input: string; powerLog: string[] } };
  const port = 20010 + Math.floor(Math.random() * 500);
  beforeAll(() => {
    r = startRenderer({ port, name: 'Power Room', speed: 1 });
  });
  afterAll(() => r.close());

  it('knows which makers it can switch off', () => {
    expect(powerKind('Denon', '*AVR-X3800H')).toBe('denon');
    expect(powerKind('Marantz', 'SR6015')).toBe('denon');
    expect(powerKind('Yamaha Corporation', 'RX-V6A')).toBe('yamaha');
    expect(powerKind('ONKYO', 'TX-NR6100')).toBe('onkyo');
    expect(powerKind('Sonos, Inc.', 'Five')).toBeNull();
  });

  it('only counts the network inputs as Tidepool still playing', () => {
    expect(isNetworkInput('denon', 'NET')).toBe(true);
    expect(isNetworkInput('denon', 'TV')).toBe(false);
    expect(isNetworkInput('denon', null)).toBe(true);
    expect(isNetworkInput('yamaha', 'server')).toBe(true);
    expect(isNetworkInput('onkyo', '2B')).toBe(true);
    expect(isNetworkInput('onkyo', '12')).toBe(false);
  });

  it('reads and switches a Denon over its HTTP control', async () => {
    const t = { host: '127.0.0.1', kind: 'denon' as const, ports: [port] };
    expect(await readPower(t)).toEqual({ on: false, input: 'TV' });
    expect(await setPower(t, true)).toBe(true);
    expect((await readPower(t))?.on).toBe(true);
    expect(await setPower(t, false)).toBe(true);
    expect(r.state.powerLog).toEqual(['PWON', 'PWSTANDBY']);
    expect(r.state.power).toBe('STANDBY');
  });

  it('builds eISCP packets for Onkyo and Pioneer', () => {
    const p = iscpPacket('PWR00');
    expect(p.subarray(0, 4).toString()).toBe('ISCP');
    expect(p.readUInt32BE(4)).toBe(16);
    expect(p.readUInt32BE(8)).toBe(8);
    expect(p.subarray(16).toString()).toBe('!1PWR00\r');
  });
});
