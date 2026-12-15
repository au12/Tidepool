/**
 * A small queue that lets only `limit` jobs run at once. Used to keep Navidrome from starting a
 * dozen ffmpeg conversions at the same moment (a whole album downloaded as MP3 did exactly that
 * and took Navidrome down). Waiters marked `priority` (playback) go ahead of the rest (downloads).
 */
export class Gate {
  private active = 0;
  private waiting: { priority: boolean; grant: (release: () => void) => void }[] = [];

  constructor(readonly limit: number) {}

  get running(): number {
    return this.active;
  }

  get queued(): number {
    return this.waiting.length;
  }

  /**
   * Resolves with a release function once a slot is free, or with null when it waited longer
   * than `waitMs` or `signal` aborted. Calling release more than once is harmless.
   */
  acquire(opts: { waitMs: number; priority?: boolean; signal?: AbortSignal }): Promise<(() => void) | null> {
    if (opts.signal?.aborted) return Promise.resolve(null);
    if (this.active < this.limit && this.waiting.length === 0) {
      this.active++;
      return Promise.resolve(this.releaser());
    }
    return new Promise((resolve) => {
      const cleanup = () => {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', giveUp);
      };
      const entry = {
        priority: !!opts.priority,
        grant: (release: () => void) => {
          cleanup();
          resolve(release);
        },
      };
      const giveUp = () => {
        cleanup();
        const i = this.waiting.indexOf(entry);
        if (i >= 0) this.waiting.splice(i, 1);
        resolve(null);
      };
      const timer = setTimeout(giveUp, opts.waitMs);
      opts.signal?.addEventListener('abort', giveUp, { once: true });
      if (entry.priority) {
        const firstNormal = this.waiting.findIndex((w) => !w.priority);
        this.waiting.splice(firstNormal < 0 ? this.waiting.length : firstNormal, 0, entry);
      } else {
        this.waiting.push(entry);
      }
    });
  }

  private releaser(): () => void {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.active--;
      this.next();
    };
  }

  private next(): void {
    while (this.active < this.limit && this.waiting.length) {
      const w = this.waiting.shift()!;
      this.active++;
      w.grant(this.releaser());
    }
  }
}
