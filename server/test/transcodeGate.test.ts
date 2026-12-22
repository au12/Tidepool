import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { FastifyReply } from 'fastify';
import { Gate } from '../src/lib/gate.js';
import { TranscodeGate, isTranscode } from '../src/services/transcodeGate.js';

function fakeReply() {
  const raw = new EventEmitter();
  const headers: Record<string, string> = {};
  const reply = { raw, header: (k: string, v: string) => ((headers[k] = v), reply) };
  return { reply: reply as unknown as FastifyReply, raw, headers };
}

describe('Gate', () => {
  it('runs at most `limit` at once and hands slots on in order, playback first', async () => {
    const g = new Gate(2);
    const a = await g.acquire({ waitMs: 1000 });
    const b = await g.acquire({ waitMs: 1000 });
    expect(g.running).toBe(2);
    const order: string[] = [];
    const c = g.acquire({ waitMs: 1000 }).then((r) => (order.push('download'), r));
    const d = g.acquire({ waitMs: 1000, priority: true }).then((r) => (order.push('playback'), r));
    expect(g.queued).toBe(2);
    a!();
    a!(); // twice is harmless
    await d;
    expect(order).toEqual(['playback']);
    b!();
    await c;
    expect(order).toEqual(['playback', 'download']);
    expect(g.running).toBe(2);
  });

  it('gives up after waitMs or when the request goes away', async () => {
    const g = new Gate(1);
    await g.acquire({ waitMs: 1000 });
    expect(await g.acquire({ waitMs: 20 })).toBeNull();
    const ctrl = new AbortController();
    const p = g.acquire({ waitMs: 5000, signal: ctrl.signal });
    ctrl.abort();
    expect(await p).toBeNull();
    expect(g.queued).toBe(0);
  });
});

describe('TranscodeGate', () => {
  it('knows which streams convert', () => {
    expect(isTranscode('stream', new URLSearchParams({ id: '1', format: 'mp3', maxBitRate: '320' }))).toBe(true);
    expect(isTranscode('stream', new URLSearchParams({ id: '1', format: 'raw' }))).toBe(false);
    expect(isTranscode('stream', new URLSearchParams({ id: '1' }))).toBe(false);
    expect(isTranscode('stream', new URLSearchParams({ id: '1', maxBitRate: '128' }))).toBe(true);
    expect(isTranscode('download', new URLSearchParams({ id: '1', format: 'mp3' }))).toBe(false);
  });

  it('caps downloads below the total so playback keeps room, and frees slots when responses close', async () => {
    const gate = new TranscodeGate(3, 2, 60_000);
    const r1 = fakeReply();
    const r2 = fakeReply();
    await gate.enter(r1.reply, { download: true });
    await gate.enter(r2.reply, { download: true });
    const r3 = fakeReply();
    await expect(gate.enter(r3.reply, { download: true, waitMs: 20 })).rejects.toMatchObject({ status: 503 });
    expect(r3.headers['retry-after']).toBe('15');
    // Playback still gets in.
    await gate.enter(fakeReply().reply, { download: false, waitMs: 20 });
    expect(gate.all.running).toBe(3);
    Object.assign(r1.raw, { writableFinished: true });
    r1.raw.emit('close');
    expect(gate.downloads.running).toBe(1);
    await gate.enter(fakeReply().reply, { download: true, waitMs: 50 });
    expect(gate.downloads.running).toBe(2);
  });

  it('counts a conversion a client walked away from until it is probably done, but never makes playback wait for it', async () => {
    const gate = new TranscodeGate(3, 1, 60_000, 80);
    const r1 = fakeReply();
    await gate.enter(r1.reply, { download: true });
    r1.raw.emit('close');
    expect(gate.downloads.running).toBe(1);
    await expect(gate.enter(fakeReply().reply, { download: true, waitMs: 20 })).rejects.toMatchObject({ status: 503 });
    await gate.enter(fakeReply().reply, { download: true, waitMs: 500 });
    const play = fakeReply();
    await gate.enter(play.reply, { download: false });
    expect(gate.all.running).toBe(2);
    play.raw.emit('close');
    expect(gate.all.running).toBe(1);
  });

  it('lets go after the hold time even if the player is still reading', async () => {
    const gate = new TranscodeGate(1, 1, 30);
    await gate.enter(fakeReply().reply, { download: false });
    await gate.enter(fakeReply().reply, { download: false, waitMs: 500 });
    expect(gate.all.running).toBe(1);
  });
});
