import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { tarGz } from '../src/lib/tar.js';
import { scrub } from '../src/services/diagnostics.js';

describe('diagnostics packets', () => {
  it('drops credentials an app might send', () => {
    const out = scrub({
      password: 'hunter2',
      apiToken: 'abc',
      nested: { url: 'https://adam:pw@music.example.com/rest/stream?id=1&u=adam&t=deadbeef&s=salt', header: 'Bearer eyJhbGciOi.x.y' },
      events: [{ msg: 'GET /api/subsonic/getAlbum?token=zzz failed' }],
      count: 3,
    }) as Record<string, any>;
    expect(out.password).toBe('[redacted]');
    expect(out.apiToken).toBe('[redacted]');
    expect(out.nested.url).toBe('https://music.example.com/rest/stream?id=1&u=[redacted]&t=[redacted]&s=[redacted]');
    expect(out.nested.header).toBe('Bearer [redacted]');
    expect(out.events[0].msg).not.toContain('zzz');
    expect(out.count).toBe(3);
  });
});

describe('tarGz', () => {
  it('writes a ustar archive that holds the files byte for byte', () => {
    const tar = gunzipSync(tarGz([{ name: 'summary.txt', data: 'hello' }, { name: 'packets/a.json', data: '{"x":1}' }]));
    expect(tar.length % 512).toBe(0);
    const name = (off: number) => tar.subarray(off, off + 100).toString('utf8').replace(/\0.*$/s, '');
    const size = (off: number) => parseInt(tar.subarray(off + 124, off + 135).toString('ascii'), 8);
    expect(name(0)).toBe('summary.txt');
    expect(size(0)).toBe(5);
    expect(tar.subarray(512, 517).toString()).toBe('hello');
    expect(tar.subarray(257, 262).toString()).toBe('ustar');
    expect(name(1024)).toBe('packets/a.json');
    expect(tar.subarray(1536, 1543).toString()).toBe('{"x":1}');
  });
});
