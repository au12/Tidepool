/**
 * Keeps the server's recent log lines in memory for the diagnostics report, while still writing
 * them to stdout (the container log). Pino hands every line to `teeStream.write` as one JSON string.
 *
 * Two rings: the last few thousand lines of anything (info, and debug while debug mode is on), and
 * a longer memory of warnings and errors, which are what matter after the fact.
 */

export interface LogLine {
  time: number;
  level: number;
  msg: string;
  /** The rest of the line (already redacted by pino). */
  data?: Record<string, unknown>;
}

const MAX_ALL = 3000;
const MAX_PROBLEMS = 1000;
const MAX_LINE = 4000;

class Ring {
  private items: LogLine[] = [];
  constructor(private max: number) {}
  push(l: LogLine): void {
    this.items.push(l);
    if (this.items.length > this.max) this.items.splice(0, this.items.length - this.max);
  }
  list(sinceMs = 0): LogLine[] {
    return sinceMs ? this.items.filter((l) => l.time >= sinceMs) : [...this.items];
  }
}

export const logRing = {
  all: new Ring(MAX_ALL),
  problems: new Ring(MAX_PROBLEMS),
  /** Counts per level since start (30 info, 40 warn, 50 error, 60 fatal). */
  counts: {} as Record<number, number>,
  push(raw: string): void {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw.length > MAX_LINE * 4 ? raw.slice(0, MAX_LINE * 4) : raw) as Record<string, unknown>;
    } catch {
      parsed = { level: 30, time: Date.now(), msg: raw.slice(0, MAX_LINE) };
    }
    const { level, time, msg, pid: _pid, hostname: _host, ...rest } = parsed;
    const line: LogLine = {
      time: typeof time === 'number' ? time : Date.now(),
      level: typeof level === 'number' ? level : 30,
      msg: String(msg ?? '').slice(0, MAX_LINE),
    };
    if (Object.keys(rest).length) {
      const json = JSON.stringify(rest);
      line.data = json.length > MAX_LINE ? { truncated: json.slice(0, MAX_LINE) } : rest;
    }
    this.counts[line.level] = (this.counts[line.level] ?? 0) + 1;
    this.all.push(line);
    if (line.level >= 40) this.problems.push(line);
  },
};

/** A pino destination that writes to stdout and keeps a copy in `logRing`. */
export const teeStream = {
  write(s: string): void {
    process.stdout.write(s);
    try {
      logRing.push(s);
    } catch {
      /* never let diagnostics break logging */
    }
  },
};
