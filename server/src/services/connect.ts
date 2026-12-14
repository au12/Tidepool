import { randomUUID } from 'node:crypto';
import type { ConnectAction, ConnectCommand, ConnectDevice, ConnectKind, ConnectState, SubsonicSong } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { badRequest, notFound } from '../lib/errors.js';

interface Device {
  id: string;
  userId: string;
  name: string;
  kind: ConnectKind;
  /** Open event streams for this device (a tab can reconnect before the old one closes). */
  streams: number;
  state: ConnectState | null;
  queue: SubsonicSong[];
  lastSeen: number;
  /** Commands waiting for a device that polls instead of listening (apps in the background). */
  inbox: ConnectCommand[];
}

/** A device that hasn't been heard from in this long drops off the list. */
const STALE_MS = 2 * 60_000;
const MAX_QUEUE = 1000;

/**
 * Tidepool Connect: every player you're signed in on (browser tabs, the apps) shows up as a
 * device. From any of them you can see what the others are playing, control them, and move
 * playback from one to another, picking up at the same song and second.
 * Only your own devices; it all lives in memory, since it only matters while things are running.
 */
export class ConnectHub {
  private devices = new Map<string, Device>();
  private timer: NodeJS.Timeout;

  constructor(private ctx: Ctx) {
    this.timer = setInterval(() => this.sweep(), 30_000);
    this.timer.unref();
  }

  private sweep(): void {
    const now = Date.now();
    const touched = new Set<string>();
    for (const d of this.devices.values()) {
      if (d.streams === 0 && now - d.lastSeen > STALE_MS) {
        this.devices.delete(d.id);
        touched.add(d.userId);
      }
    }
    for (const u of touched) this.broadcast(u);
  }

  private dto(d: Device): ConnectDevice {
    return {
      id: d.id,
      name: d.name,
      kind: d.kind,
      online: d.streams > 0 || Date.now() - d.lastSeen < 45_000,
      state: d.state,
      queueLength: d.queue.length,
      lastSeen: new Date(d.lastSeen).toISOString(),
    };
  }

  list(userId: string): ConnectDevice[] {
    return [...this.devices.values()]
      .filter((d) => d.userId === userId)
      .sort((a, b) => Number(b.state?.playing ?? false) - Number(a.state?.playing ?? false) || b.lastSeen - a.lastSeen)
      .map((d) => this.dto(d));
  }

  private broadcast(userId: string): void {
    this.ctx.sse.toUser(userId, { type: 'connect', devices: this.list(userId) });
  }

  private own(userId: string, id: string): Device {
    const d = this.devices.get(id);
    if (!d || d.userId !== userId) throw notFound('That device isn’t around any more.');
    return d;
  }

  private clean(id: string): string {
    if (!/^[\w-]{6,64}$/.test(id)) throw badRequest('Bad device id.');
    return id;
  }

  /** A device says hello (or reconnects its event stream). Returns a function for when it closes. */
  register(userId: string, info: { id: string; name: string; kind: ConnectKind }, stream: boolean): () => void {
    const id = this.clean(info.id);
    let d = this.devices.get(id);
    if (d && d.userId !== userId) {
      // Same id signed in as someone else now (shared computer): start fresh.
      this.devices.delete(id);
      this.broadcast(d.userId);
      d = undefined;
    }
    if (!d) {
      d = { id, userId, name: info.name.slice(0, 60) || 'Player', kind: info.kind, streams: 0, state: null, queue: [], lastSeen: Date.now(), inbox: [] };
      this.devices.set(id, d);
    } else {
      d.name = info.name.slice(0, 60) || d.name;
      d.kind = info.kind;
      d.lastSeen = Date.now();
    }
    if (stream) d.streams++;
    this.broadcast(userId);
    const dev = d;
    let closed = false;
    return () => {
      if (closed || !stream) return;
      closed = true;
      dev.streams = Math.max(0, dev.streams - 1);
      dev.lastSeen = Date.now();
      this.broadcast(userId);
    };
  }

  /** A device reports what it's doing. The queue only comes along when it changed. */
  report(userId: string, id: string, state: ConnectState, queue?: SubsonicSong[], meta?: { name?: string; kind?: ConnectKind }): ConnectCommand[] {
    let d = this.devices.get(this.clean(id));
    if (!d || d.userId !== userId) {
      this.register(userId, { id, name: meta?.name ?? 'Player', kind: meta?.kind ?? 'web' }, false);
      d = this.devices.get(id)!;
    }
    if (meta?.name) d.name = meta.name.slice(0, 60);
    d.state = { ...state, at: Date.now() };
    if (queue) d.queue = queue.slice(0, MAX_QUEUE);
    d.lastSeen = Date.now();
    this.broadcast(userId);
    const waiting = d.inbox;
    d.inbox = [];
    return waiting;
  }

  /** Commands for a device that polls instead of keeping an event stream open. */
  take(userId: string, id: string): ConnectCommand[] {
    const d = this.own(userId, this.clean(id));
    d.lastSeen = Date.now();
    const waiting = d.inbox;
    d.inbox = [];
    return waiting;
  }

  queue(userId: string, id: string): SubsonicSong[] {
    return this.own(userId, id).queue;
  }

  forget(userId: string, id: string): void {
    const d = this.own(userId, id);
    this.devices.delete(d.id);
    this.broadcast(userId);
  }

  send(userId: string, target: string, cmd: Omit<ConnectCommand, 'id'>): ConnectCommand {
    const d = this.own(userId, target);
    const command: ConnectCommand = { ...cmd, id: randomUUID() };
    if (command.queue) command.queue = command.queue.slice(0, MAX_QUEUE);
    if (d.streams > 0) this.ctx.sse.toDevice(userId, d.id, { type: 'connect-command', command });
    else {
      d.inbox.push(command);
      if (d.inbox.length > 20) d.inbox.shift();
    }
    return command;
  }

  /**
   * Move playback from one device to another: the target loads the same queue at the same song
   * and second (the position moves on by the time that passed), then the source pauses.
   */
  transfer(userId: string, fromId: string, toId: string, by: string | null): void {
    if (fromId === toId) return;
    const from = this.own(userId, fromId);
    this.own(userId, toId);
    const s = from.state;
    if (!s || !from.queue.length) throw badRequest('Nothing is playing there to move.');
    const elapsed = s.playing ? Date.now() - s.at : 0;
    const positionMs = Math.max(0, Math.min(s.positionMs + elapsed, Math.max(0, s.durationMs - 1000)));
    this.send(userId, toId, {
      from: by,
      action: 'load',
      queue: from.queue,
      index: Math.max(0, Math.min(s.index, from.queue.length - 1)),
      positionMs,
      autoplay: true,
      shuffle: s.shuffle,
      repeat: s.repeat,
      volume: s.volume,
    });
    this.send(userId, fromId, { from: by, action: 'pause' });
  }

  static readonly ACTIONS: ConnectAction[] = ['play', 'pause', 'toggle', 'next', 'previous', 'seek', 'volume', 'load', 'jump'];
}
