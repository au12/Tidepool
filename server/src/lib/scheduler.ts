import { Cron } from 'croner';
import type { FastifyBaseLogger } from 'fastify';
import type { Db } from '../db/index.js';
import { nowIso } from '../db/index.js';

interface Job {
  name: string;
  cron: Cron;
  running: boolean;
  fn: () => Promise<void>;
}

/** Cron-style background jobs that never overlap and record their last outcome. */
export class Scheduler {
  private jobs = new Map<string, Job>();

  constructor(
    private db: Db,
    private log: FastifyBaseLogger,
    private tz: string,
  ) {}

  add(name: string, pattern: string, fn: () => Promise<void>, opts: { runOnStart?: boolean; startDelayMs?: number } = {}): void {
    const job: Job = {
      name,
      running: false,
      fn,
      cron: new Cron(pattern, { timezone: this.tz, protect: true }, () => {
        void this.run(name);
      }),
    };
    this.jobs.set(name, job);
    if (opts.runOnStart) setTimeout(() => void this.run(name), opts.startDelayMs ?? 5_000).unref();
  }

  async run(name: string): Promise<boolean> {
    const job = this.jobs.get(name);
    if (!job || job.running) return false;
    job.running = true;
    const started = Date.now();
    try {
      await job.fn();
      this.db.run(
        'INSERT INTO jobs (name, last_run_at, last_status, last_error) VALUES (?, ?, ?, NULL) ON CONFLICT(name) DO UPDATE SET last_run_at = excluded.last_run_at, last_status = excluded.last_status, last_error = NULL',
        name,
        nowIso(),
        `ok in ${((Date.now() - started) / 1000).toFixed(1)}s`,
      );
      return true;
    } catch (err) {
      this.log.warn({ err, job: name }, 'job failed');
      this.db.run(
        'INSERT INTO jobs (name, last_run_at, last_status, last_error) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET last_run_at = excluded.last_run_at, last_status = excluded.last_status, last_error = excluded.last_error',
        name,
        nowIso(),
        'failed',
        String((err as Error).message ?? err).slice(0, 500),
      );
      return false;
    } finally {
      job.running = false;
    }
  }

  status(): { name: string; lastRunAt: string | null; lastStatus: string | null; nextRunAt: string | null }[] {
    return [...this.jobs.values()].map((j) => {
      const row = this.db.get<{ last_run_at: string | null; last_status: string | null }>('SELECT last_run_at, last_status FROM jobs WHERE name = ?', j.name);
      return {
        name: j.name,
        lastRunAt: row?.last_run_at ?? null,
        lastStatus: j.running ? 'running' : (row?.last_status ?? null),
        nextRunAt: j.cron.nextRun()?.toISOString() ?? null,
      };
    });
  }

  isRunning(name: string): boolean {
    return this.jobs.get(name)?.running ?? false;
  }

  stop(): void {
    for (const j of this.jobs.values()) j.cron.stop();
  }
}
