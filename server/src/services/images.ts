import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import type { Ctx } from '../context.js';
import { badRequest, notFound } from '../lib/errors.js';
import { hostMatches, http } from '../lib/http.js';

const SIZES = [80, 160, 320, 480, 640, 750, 1080, 1280];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const URL_HOSTS = ['resources.tidal.com', 'images.tidal.com', 'i.discogs.com', 'st.discogs.com'];
const MAX_BYTES = 6 * 1024 * 1024;
const CACHE_LIMIT = 1024 * 1024 * 1024; // 1 GiB

function sniff(buf: Buffer): string | null {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 6).toString('ascii').startsWith('GIF8')) return 'image/gif';
  return null;
}

/** Image proxy + disk cache. Only Tidal/Discogs artwork, only real image bytes. */
export class ImageService {
  private dir: string;

  constructor(private ctx: Ctx) {
    this.dir = path.join(ctx.cfg.cacheDir, 'img');
    mkdirSync(this.dir, { recursive: true });
  }

  private nearest(size: number): number {
    return SIZES.reduce((best, s) => (Math.abs(s - size) < Math.abs(best - size) ? s : best), 320);
  }

  private candidates(ref: string, size: number): string[] {
    if (UUID.test(ref)) {
      const base = `${this.ctx.cfg.tidalResourcesUrl}/images/${ref.replace(/-/g, '/')}`;
      const want = this.nearest(size);
      // Not every image type has every size; walk outward from the request.
      const order = [want, ...[...SIZES].sort((a, b) => Math.abs(a - want) - Math.abs(b - want)).filter((s) => s !== want)];
      return order.slice(0, 5).map((s) => `${base}/${s}x${s}.jpg`);
    }
    if (ref.startsWith('u:')) {
      let decoded: string;
      try {
        decoded = Buffer.from(ref.slice(2), 'base64url').toString('utf8');
      } catch {
        throw badRequest('Bad image reference.');
      }
      let u: URL;
      try {
        u = new URL(decoded);
      } catch {
        throw badRequest('Bad image reference.');
      }
      const resHost = new URL(this.ctx.cfg.tidalResourcesUrl).hostname;
      const secure = u.protocol === 'https:' || (this.ctx.cfg.allowInsecureUpstreams && u.protocol === 'http:');
      if (!secure || u.username || u.password || !hostMatches(u.hostname, [...URL_HOSTS, resHost])) throw badRequest('Image host not allowed.');
      return [u.toString()];
    }
    throw badRequest('Bad image reference.');
  }

  private file(ref: string, size: number): string {
    const h = createHash('sha1').update(`${ref}|${size}`).digest('hex');
    return path.join(this.dir, h.slice(0, 2), `${h}.img`);
  }

  async get(ref: string, sizeRaw: number): Promise<{ body: Buffer; type: string }> {
    if (ref.length > 1200) throw badRequest('Bad image reference.');
    const size = Math.max(40, Math.min(1280, Math.round(sizeRaw) || 320));
    const file = this.file(ref, this.nearest(size));
    try {
      const body = await readFile(file);
      const type = sniff(body);
      if (type) return { body, type };
    } catch {
      /* miss */
    }
    for (const url of this.candidates(ref, size)) {
      const res = await http(url, { service: 'images', timeoutMs: 12_000, retries: 1 }).catch(() => null);
      if (!res || !res.ok) {
        await res?.body?.cancel().catch(() => {});
        continue;
      }
      const len = Number(res.headers.get('content-length') ?? 0);
      if (len > MAX_BYTES) {
        await res.body?.cancel().catch(() => {});
        continue;
      }
      const body = Buffer.from(await res.arrayBuffer());
      if (body.length > MAX_BYTES) continue;
      const type = sniff(body);
      if (!type) continue;
      mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, body);
      await rename(tmp, file);
      return { body, type };
    }
    throw notFound('Image not available.');
  }

  /** Trim the cache back under its limit, oldest-accessed first. */
  prune(): void {
    const files: { f: string; size: number; t: number }[] = [];
    let total = 0;
    for (const d of readdirSync(this.dir)) {
      const sub = path.join(this.dir, d);
      let entries: string[] = [];
      try {
        entries = readdirSync(sub);
      } catch {
        continue;
      }
      for (const name of entries) {
        const f = path.join(sub, name);
        try {
          const st = statSync(f);
          files.push({ f, size: st.size, t: st.atimeMs || st.mtimeMs });
          total += st.size;
        } catch {
          /* raced */
        }
      }
    }
    if (total <= CACHE_LIMIT) return;
    files.sort((a, b) => a.t - b.t);
    for (const x of files) {
      if (total <= CACHE_LIMIT * 0.85) break;
      try {
        unlinkSync(x.f);
        total -= x.size;
      } catch {
        /* ignore */
      }
    }
  }
}
