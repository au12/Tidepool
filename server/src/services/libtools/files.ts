import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, readdir, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { File as TagFile } from 'node-taglib-sharp';
import { badRequest } from '../../lib/errors.js';

/** The tag fields library tools read and write. Arrays are multi-value tags. */
export interface TagSet {
  title: string;
  album: string;
  albumArtists: string[];
  artists: string[];
  year: number;
  genres: string[];
  track: number;
  trackCount: number;
  disc: number;
  discCount: number;
  mbAlbumId: string;
  mbReleaseGroupId: string;
  mbAlbumArtistId: string;
  mbReleaseType: string;
  label: string;
  composers: string[];
  comment: string;
  bpm: number;
}

export type TagPatch = Partial<TagSet>;

export interface AudioInfo {
  bitrate: number;
  sampleRate: number;
  bitDepth: number;
  lossless: boolean;
}

const LOSSLESS = new Set(['flac', 'alac', 'wav', 'aiff', 'aif', 'ape', 'wv', 'dsf', 'dff']);

/** Higher is better: lossless first, then bit depth, sample rate and bitrate. */
export function qualityScore(q: { suffix?: string; codec?: string; bitRate?: number; sampleRate?: number; bitDepth?: number }): number {
  const kind = (q.codec || q.suffix || '').toLowerCase();
  const lossless = LOSSLESS.has(kind) || (kind === 'm4a' && (q.bitDepth ?? 0) > 0 && (q.bitRate ?? 0) > 600);
  return (lossless ? 1_000_000 : 0) + (q.bitDepth ?? 0) * 10_000 + Math.round((q.sampleRate ?? 0) / 100) * 10 + Math.min(9, Math.round((q.bitRate ?? 0) / 100));
}

export function isLossless(q: { suffix?: string; codec?: string; bitRate?: number; bitDepth?: number }): boolean {
  return qualityScore(q) >= 1_000_000;
}

const str = (v: string | undefined | null) => v ?? '';

export function readTags(abs: string): TagSet & { audio: AudioInfo } {
  const f = TagFile.createFromPath(abs);
  try {
    const t = f.tag;
    const p = f.properties;
    const ext = path.extname(abs).slice(1).toLowerCase();
    return {
      title: str(t.title),
      album: str(t.album),
      albumArtists: [...(t.albumArtists ?? [])],
      artists: [...(t.performers ?? [])],
      year: t.year ?? 0,
      genres: [...(t.genres ?? [])],
      track: t.track ?? 0,
      trackCount: t.trackCount ?? 0,
      disc: t.disc ?? 0,
      discCount: t.discCount ?? 0,
      mbAlbumId: str(t.musicBrainzReleaseId),
      mbReleaseGroupId: str(t.musicBrainzReleaseGroupId),
      mbAlbumArtistId: str(t.musicBrainzReleaseArtistId),
      mbReleaseType: str(t.musicBrainzReleaseType),
      label: str(t.publisher),
      composers: [...(t.composers ?? [])],
      comment: str(t.comment),
      bpm: t.beatsPerMinute ?? 0,
      audio: {
        bitrate: p?.audioBitrate ?? 0,
        sampleRate: p?.audioSampleRate ?? 0,
        bitDepth: p?.bitsPerSample ?? 0,
        lossless: LOSSLESS.has(ext) || (p?.bitsPerSample ?? 0) > 0,
      },
    };
  } finally {
    f.dispose();
  }
}

function applyPatch(f: TagFile, patch: TagPatch): void {
  const t = f.tag;
  for (const [k, v] of Object.entries(patch) as [keyof TagSet, TagSet[keyof TagSet]][]) {
    switch (k) {
      case 'title': t.title = v as string; break;
      case 'album': t.album = v as string; break;
      case 'albumArtists': t.albumArtists = v as string[]; break;
      case 'artists': t.performers = v as string[]; break;
      case 'year': t.year = v as number; break;
      case 'genres': t.genres = v as string[]; break;
      case 'track': t.track = v as number; break;
      case 'trackCount': t.trackCount = v as number; break;
      case 'disc': t.disc = v as number; break;
      case 'discCount': t.discCount = v as number; break;
      case 'mbAlbumId': t.musicBrainzReleaseId = v as string; break;
      case 'mbReleaseGroupId': t.musicBrainzReleaseGroupId = v as string; break;
      case 'mbAlbumArtistId': t.musicBrainzReleaseArtistId = v as string; break;
      case 'mbReleaseType': t.musicBrainzReleaseType = v as string; break;
      case 'label': t.publisher = v as string; break;
      case 'composers': t.composers = v as string[]; break;
      case 'comment': t.comment = v as string; break;
      case 'bpm': t.beatsPerMinute = v as number; break;
    }
  }
}

/** The current values of just the fields a patch would change (for undo). */
export function snapshot(abs: string, patch: TagPatch): TagPatch {
  const cur = readTags(abs);
  const out: TagPatch = {};
  for (const k of Object.keys(patch) as (keyof TagSet)[]) (out as Record<string, unknown>)[k] = cur[k];
  return out;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Drop fields that already have the wanted value. */
export function diffPatch(cur: TagSet, patch: TagPatch): TagPatch {
  const out: TagPatch = {};
  for (const [k, v] of Object.entries(patch) as [keyof TagSet, unknown][]) {
    if (!same(cur[k], v)) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

/**
 * Write tags safely: edit a copy beside the file, then rename it over the original, so a crash
 * or a full disk never leaves a half-written song. The path stays the same, so Navidrome keeps
 * the song's id, plays, stars and playlist entries.
 */
export async function writeTags(abs: string, patch: TagPatch): Promise<void> {
  if (!Object.keys(patch).length) return;
  const dir = path.dirname(abs);
  const tmp = path.join(dir, `.tidepool-${randomBytes(4).toString('hex')}${path.extname(abs)}`);
  await copyFile(abs, tmp);
  try {
    const f = TagFile.createFromPath(tmp);
    try {
      applyPatch(f, patch);
      f.save();
    } finally {
      f.dispose();
    }
    await rename(tmp, abs);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

/** Move a file, creating folders, never overwriting. Returns the final path. */
export async function moveFile(from: string, to: string): Promise<string> {
  await mkdir(path.dirname(to), { recursive: true });
  let dest = to;
  for (let i = 2; existsSync(dest); i++) {
    const ext = path.extname(to);
    dest = `${to.slice(0, -ext.length || undefined)} (${i})${ext}`;
  }
  await rename(from, dest);
  return dest;
}

/** Remove now-empty folders upward from `dir`, stopping at `stopAt`. Leftover artwork alone doesn't count as content. */
export async function pruneEmpty(dir: string, stopAt: string): Promise<void> {
  let cur = dir;
  while (cur.startsWith(stopAt) && cur !== stopAt) {
    let entries: string[];
    try {
      entries = await readdir(cur);
    } catch {
      return;
    }
    const meaningful = entries.filter((e) => !/^(cover|folder|front|album)\.(jpe?g|png|webp)$/i.test(e) && !/^\.(DS_Store|tidepool-.*)$/.test(e) && e !== 'Thumbs.db');
    if (meaningful.length) return;
    for (const e of entries) await rm(path.join(cur, e), { force: true }).catch(() => {});
    await rmdir(cur).catch(() => {});
    cur = path.dirname(cur);
  }
}

export const TRASH_DIR = '.tidepool-trash';

/** Move a file into the library's trash (kept for 30 days, hidden from Navidrome). */
export async function trashFile(abs: string, libRoot: string, opId: string): Promise<string> {
  const trashRoot = path.join(libRoot, TRASH_DIR);
  if (!existsSync(trashRoot)) {
    await mkdir(trashRoot, { recursive: true });
    // Navidrome skips folders holding a .ndignore file.
    await writeFile(path.join(trashRoot, '.ndignore'), '*\n').catch(() => {});
  }
  const rel = path.relative(libRoot, abs);
  return moveFile(abs, path.join(trashRoot, opId, rel));
}

/**
 * Maps Navidrome libraries to folders under the media mount, and resolves song paths safely.
 */
export class MediaRoots {
  constructor(
    private mediaDir: string,
    private roots: () => Record<string, string>,
  ) {}

  get mounted(): boolean {
    return existsSync(this.mediaDir);
  }

  get base(): string {
    return this.mediaDir;
  }

  rootFor(libraryId: number): string | null {
    const r = this.roots()[String(libraryId)];
    return r && this.inside(r) ? r : null;
  }

  private inside(p: string): boolean {
    const rel = path.relative(this.mediaDir, path.resolve(p));
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  }

  /** Absolute path for a song, given Navidrome's library id/path and the song path (relative or absolute). */
  resolve(libraryId: number, songPath: string, libraryPath?: string): string {
    const root = this.rootFor(libraryId);
    if (!root) throw badRequest(`Library ${libraryId} isn't linked to a folder yet. Set it in Library tools, Folders.`);
    let rel = songPath;
    if (libraryPath && path.isAbsolute(rel) && rel.startsWith(libraryPath)) rel = path.relative(libraryPath, rel);
    if (path.isAbsolute(rel)) rel = rel.replace(/^\/+/, '');
    const abs = path.resolve(root, rel);
    const back = path.relative(root, abs);
    if (back.startsWith('..') || path.isAbsolute(back)) throw badRequest('That song is outside its library folder.');
    return abs;
  }

  /** Navidrome-relative path for a file inside a library root. */
  relative(libraryId: number, abs: string): string {
    const root = this.rootFor(libraryId);
    if (!root) throw badRequest('Library folder not set.');
    return path.relative(root, abs);
  }

  /** Folders under the media mount, two levels deep, for picking or auto-detecting library roots. */
  async candidates(): Promise<string[]> {
    const out = [this.mediaDir];
    const walk = async (dir: string, depth: number) => {
      if (depth > 2) return;
      let entries: import('node:fs').Dirent[];
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.')) continue;
        const p = path.join(dir, e.name);
        out.push(p);
        await walk(p, depth + 1);
      }
    };
    await walk(this.mediaDir, 1);
    return out;
  }

  /** How many of these sample songs (relative paths) exist under a folder. */
  async hits(samples: string[], folder: string): Promise<number> {
    let hits = 0;
    for (const s of samples) {
      const rel = path.isAbsolute(s) ? s.replace(/^\/+/, '') : s;
      try {
        if ((await stat(path.join(folder, rel))).isFile()) hits++;
      } catch {
        /* not here */
      }
    }
    return hits;
  }

  /**
   * Which folder each library lives in: the folder holding most of its sample songs, ties going
   * to the folder whose name looks like the library ("Allison" → Music-Allison). A folder is
   * only given to one library.
   */
  async detectAll(libs: { id: number; name: string; path: string; samples: string[] }[], candidates: string[]): Promise<Map<number, string>> {
    const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && w !== 'music' && w !== 'library' && w !== 'media');
    const scored: { lib: number; folder: string; score: number }[] = [];
    for (const l of libs) {
      if (!l.samples.length) continue;
      const want = new Set([...words(l.name), ...words(path.basename(l.path))]);
      for (const c of candidates) {
        const h = await this.hits(l.samples, c);
        if (h < Math.ceil(l.samples.length / 2)) continue;
        const have = words(path.basename(c));
        const nameMatch = have.filter((w) => want.has(w)).length;
        const extra = have.filter((w) => !want.has(w)).length;
        scored.push({ lib: l.id, folder: c, score: h * 100 + nameMatch * 10 - extra - (c === this.mediaDir ? 5 : 0) });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    const out = new Map<number, string>();
    const used = new Set<string>();
    for (const s of scored) {
      if (out.has(s.lib) || used.has(s.folder)) continue;
      out.set(s.lib, s.folder);
      used.add(s.folder);
    }
    return out;
  }
}
