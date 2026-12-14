import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { initSecretKey } from '../src/lib/crypto.js';
import { makeCastKey, verifyCastKey } from '../src/cast/service.js';
import { candidateLocations, describe as describeRenderer, didl, hms, parseHms, plays, soap, AVT } from '../src/cast/upnp.js';
import { parseXml, find } from '../src/cast/xml.js';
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
