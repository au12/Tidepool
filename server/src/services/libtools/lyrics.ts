import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Ctx } from '../../context.js';
import { http } from '../../lib/http.js';
import type { NnSong } from '../../integrations/ndnative.js';

const MISS_TTL = 30 * 24 * 3600_000;
const PER_RUN = 300;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function hasLyrics(s: NnSong & { lyrics?: string }): boolean {
  const l = (s.lyrics ?? '').trim();
  return !!l && l !== '[]' && l !== 'null';
}

/**
 * Fills in missing lyrics from LRCLIB (free, no key) by saving a .lrc file next to each song,
 * so Navidrome, and every app that reads Navidrome, shows them. Synced lyrics when LRCLIB has
 * them, plain text otherwise. Songs LRCLIB doesn't know are retried after 30 days.
 */
export class LyricsFiller {
  private running = false;
  private progress = { done: 0, found: 0, total: 0 };

  constructor(
    private ctx: Ctx,
    private base = 'https://lrclib.net',
  ) {}

  get status() {
    return { running: this.running, ...this.progress, lastRun: this.ctx.kv.get<string>('lt:lyrics:last') ?? null, enabled: this.ctx.settings.get('fillLyrics') };
  }

  private async lookup(s: NnSong): Promise<string | null> {
    const q = new URLSearchParams({ artist_name: s.artist || s.albumArtist, track_name: s.title, album_name: s.album, duration: String(Math.round(s.duration)) });
    const res = await http(`${this.base}/api/get?${q}`, { service: 'lrclib', timeoutMs: 12_000, retries: 1 });
    if (res.status === 404) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`lrclib ${res.status}`);
    }
    const body = (await res.json()) as { syncedLyrics?: string | null; plainLyrics?: string | null; instrumental?: boolean };
    if (body.instrumental) return null;
    return body.syncedLyrics?.trim() || body.plainLyrics?.trim() || null;
  }

  /** Fill lyrics for some songs (a whole run, or one album after a download). */
  async fill(songs?: NnSong[]): Promise<number> {
    if (!this.ctx.settings.get('fillLyrics') || this.running) return 0;
    const lt = this.ctx.libtools;
    if (!lt.native.configured) return 0;
    const st = await lt.status().catch(() => null);
    if (!st?.ready) return 0;
    this.running = true;
    let written = 0;
    try {
      const pool = (songs ?? (await lt.native.allSongs())) as (NnSong & { lyrics?: string })[];
      const todo = pool.filter((s) => !s.missing && !hasLyrics(s) && !this.ctx.kv.get(`lt:lyrics:miss:${s.id}`)).slice(0, PER_RUN);
      this.progress = { done: 0, found: 0, total: todo.length };
      for (const s of todo) {
        this.progress.done++;
        let abs: string;
        try {
          abs = lt.roots.resolve(s.libraryId, s.path.replace(/^\/+/, ''));
        } catch {
          continue;
        }
        const lrc = path.join(path.dirname(abs), `${path.basename(abs, path.extname(abs))}.lrc`);
        if (existsSync(lrc) || !existsSync(abs)) continue;
        try {
          const text = await this.lookup(s);
          if (!text) {
            this.ctx.kv.set(`lt:lyrics:miss:${s.id}`, 1, MISS_TTL);
          } else {
            await writeFile(lrc, `${text}\n`, { flag: 'wx' });
            written++;
            this.progress.found++;
          }
        } catch (err) {
          this.ctx.log.debug({ err, song: s.title }, 'lyrics lookup failed');
        }
        await sleep(700);
      }
      this.ctx.kv.set('lt:lyrics:last', new Date().toISOString());
    } finally {
      this.running = false;
    }
    if (written) {
      const creds = this.ctx.users.serviceCreds();
      if (creds) await this.ctx.navidrome.startScan(creds).catch(() => {});
    }
    return written;
  }

  async fillAlbum(albumId: string): Promise<number> {
    const songs = await this.ctx.libtools.native.albumSongs(albumId).catch(() => []);
    return songs.length ? this.fill(songs) : 0;
  }
}
