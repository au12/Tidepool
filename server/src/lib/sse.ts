import type { ServerResponse } from 'node:http';
import type { ServerEvent } from '@tidepool/shared';

interface Client {
  userId: string;
  isAdmin: boolean;
  res: ServerResponse;
  /** Tidepool Connect device id, when the stream belongs to a player. */
  deviceId?: string;
}

/** Per-user Server-Sent Events fan-out with heartbeats. */
export class SseHub {
  private clients = new Set<Client>();
  private heartbeat: NodeJS.Timeout;

  constructor() {
    this.heartbeat = setInterval(() => {
      for (const c of this.clients) {
        try {
          c.res.write(': ping\n\n');
        } catch {
          this.clients.delete(c);
        }
      }
    }, 25_000);
    this.heartbeat.unref();
  }

  attach(userId: string, isAdmin: boolean, res: ServerResponse, deviceId?: string): () => void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 4000\n\n');
    const client: Client = { userId, isAdmin, res, deviceId };
    this.clients.add(client);
    const detach = () => this.clients.delete(client);
    res.on('close', detach);
    return detach;
  }

  private send(c: Client, event: ServerEvent): void {
    try {
      c.res.write(`data: ${JSON.stringify(event)}\n\n`);
    } catch {
      this.clients.delete(c);
    }
  }

  toUser(userId: string, event: ServerEvent): void {
    for (const c of this.clients) if (c.userId === userId) this.send(c, event);
  }

  toDevice(userId: string, deviceId: string, event: ServerEvent): void {
    for (const c of this.clients) if (c.userId === userId && c.deviceId === deviceId) this.send(c, event);
  }

  toAdmins(event: ServerEvent): void {
    for (const c of this.clients) if (c.isAdmin) this.send(c, event);
  }

  toAll(event: ServerEvent): void {
    for (const c of this.clients) this.send(c, event);
  }

  get size(): number {
    return this.clients.size;
  }

  close(): void {
    clearInterval(this.heartbeat);
    for (const c of this.clients) {
      try {
        c.res.end();
      } catch {
        /* ignore */
      }
    }
    this.clients.clear();
  }
}
