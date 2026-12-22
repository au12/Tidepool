import type { FastifyReply, FastifyRequest } from 'fastify';
import { Gate } from '../lib/gate.js';
import { AppError } from '../lib/errors.js';

/** Conversions (ffmpeg on the Navidrome server) allowed at once, for everyone together. */
export const TRANSCODE_LIMIT = 4;
/** How many of those may be downloads, so playback always has room. */
export const DOWNLOAD_LIMIT = 2;
/**
 * A slot is held until the song has been sent or for this long, whichever comes first. ffmpeg
 * finishes a song in seconds, long before a player has read all of it, and Navidrome keeps the
 * result in its cache.
 */
const HOLD_MS = 30_000;
/** Downloads give up sooner than the apps' own 30 s read timeout and try again later. */
const DOWNLOAD_WAIT_MS = 25_000;
const PLAY_WAIT_MS = 45_000;
/**
 * Navidrome keeps converting after a client leaves. The apps fetch the opening of a few songs coming
 * up and hang up, so a download's slot stays taken for as long as its conversion probably runs.
 */
const LINGER_MS = 6_000;

/** True when this Subsonic call makes Navidrome convert the file rather than send it as it is. */
export function isTranscode(method: string, query: URLSearchParams): boolean {
  if (method !== 'stream') return false;
  const format = (query.get('format') ?? '').toLowerCase();
  if (format === 'raw') return false;
  if (format) return true;
  return Number(query.get('maxBitRate') ?? 0) > 0;
}

/** The apps mark downloads, and songs fetched ahead of the queue, so playback can go before them. */
export function isDownload(req: FastifyRequest): boolean {
  return String(req.headers['x-tidepool-purpose'] ?? '').toLowerCase() === 'download';
}

export class TranscodeGate {
  readonly all: Gate;
  readonly downloads: Gate;

  constructor(limit = TRANSCODE_LIMIT, downloadLimit = DOWNLOAD_LIMIT, private holdMs = HOLD_MS, private lingerMs = LINGER_MS) {
    this.all = new Gate(limit);
    this.downloads = new Gate(downloadLimit);
  }

  /**
   * Waits for a free conversion slot and keeps it until the response closes (or `holdMs`).
   * Throws 503 with Retry-After when the wait runs out, which the apps retry.
   */
  async enter(reply: FastifyReply, opts: { download: boolean; signal?: AbortSignal; waitMs?: number }): Promise<void> {
    const waitMs = opts.waitMs ?? (opts.download ? DOWNLOAD_WAIT_MS : PLAY_WAIT_MS);
    const started = Date.now();
    const releaseDownload = opts.download ? await this.downloads.acquire({ waitMs, signal: opts.signal }) : undefined;
    if (releaseDownload === null) throw busy(reply);
    const releaseAll = await this.all.acquire({
      waitMs: Math.max(1000, waitMs - (Date.now() - started)),
      priority: !opts.download,
      signal: opts.signal,
    });
    if (!releaseAll) {
      releaseDownload?.();
      throw busy(reply);
    }
    const got = Date.now();
    const release = () => {
      clearTimeout(timer);
      releaseAll();
      releaseDownload?.();
    };
    const timer = setTimeout(release, this.holdMs);
    timer.unref?.();
    reply.raw.once('close', () => {
      const left = opts.download && !reply.raw.writableFinished ? this.lingerMs - (Date.now() - got) : 0;
      if (left <= 0) return release();
      clearTimeout(timer);
      setTimeout(release, left).unref?.();
    });
  }
}

function busy(reply: FastifyReply): AppError {
  reply.header('retry-after', '15');
  return new AppError(503, 'transcode_busy', 'Navidrome is busy converting other songs. Try again in a moment.');
}

/** One for the whole server: every person and every app shares Navidrome's ffmpeg. */
export const transcodeGate = new TranscodeGate();
