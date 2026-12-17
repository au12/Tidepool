import { randomBytes } from 'node:crypto';
import { chmod, chown, copyFile, mkdir, readdir, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { File as TagFile, Id3v2FrameClassType, Id3v2FrameIdentifiers, Id3v2UserTextInformationFrame as UserTextInformationFrame, Mpeg4BoxType, TagTypes, type Mpeg4AppleTag as AppleTag, type Id3v2Tag, type XiphComment } from 'node-taglib-sharp';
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
  /** The date tags exactly as written (Navidrome reads all three; see EXTRA_FIELDS). */
  recordingDate: string;
  originalDate: string;
  releaseDate: string;
  /** "Deluxe", "2023 Remaster"…: Navidrome keeps albums with different versions apart. */
  albumVersion: string;
  mbTrackId: string;
  mbReleaseTrackId: string;
  mbArtistId: string;
  catalogNumber: string;
}

/** Raw tag values by the file format's own key (DATE, TDOR, ----:ORIGINALDATE…), for exact undo. */
export type RawFields = Record<string, string[]>;

export type TagPatch = Partial<TagSet> & { raw?: RawFields };

/**
 * Tags taglib's common interface doesn't cover, by format: the first key is where Tidepool writes,
 * the rest are other spellings Navidrome also reads (they're cleared when the field is written so
 * an old value can't win). Keys follow Navidrome's mappings.yaml.
 */
type ExtraField = 'recordingDate' | 'originalDate' | 'releaseDate' | 'albumVersion' | 'mbReleaseTrackId' | 'catalogNumber';
export const EXTRA_FIELDS: ExtraField[] = ['recordingDate', 'originalDate', 'releaseDate', 'albumVersion', 'mbReleaseTrackId', 'catalogNumber'];
const EXTRA_KEYS: Record<'xiph' | 'id3' | 'apple', Record<ExtraField, string[]>> = {
  xiph: {
    recordingDate: ['DATE'],
    originalDate: ['ORIGINALDATE', 'ORIGINALYEAR'],
    releaseDate: ['RELEASEDATE', 'YEAR'],
    albumVersion: ['ALBUMVERSION', 'MUSICBRAINZ_ALBUMCOMMENT'],
    mbReleaseTrackId: ['MUSICBRAINZ_RELEASETRACKID'],
    catalogNumber: ['CATALOGNUMBER'],
  },
  id3: {
    recordingDate: ['TDRC'],
    originalDate: ['TDOR'], // taglib maps v2.3's TORY to TDOR itself
    releaseDate: ['TDRL'],
    albumVersion: ['TXXX:ALBUMVERSION', 'TXXX:MusicBrainz Album Comment'],
    mbReleaseTrackId: ['TXXX:MusicBrainz Release Track Id'],
    catalogNumber: ['TXXX:CATALOGNUMBER'],
  },
  apple: {
    // MP4 has one date atom, which Navidrome reads as the release date.
    recordingDate: [],
    originalDate: ['----:ORIGINALDATE', '----:ORIGINALYEAR'],
    releaseDate: ['©day'],
    albumVersion: ['----:ALBUMVERSION', '----:MusicBrainz Album Comment'],
    mbReleaseTrackId: ['----:MusicBrainz Release Track Id'],
    catalogNumber: ['----:CATALOGNUMBER'],
  },
};
const ITUNES = 'com.apple.iTunes';

type Native = { kind: 'xiph'; tag: XiphComment } | { kind: 'id3'; tag: Id3v2Tag } | { kind: 'apple'; tag: AppleTag } | null;

function nativeTag(f: TagFile, create: boolean): Native {
  const x = f.getTag(TagTypes.Xiph, false) as XiphComment | undefined;
  if (x) return { kind: 'xiph', tag: x };
  const a = f.getTag(TagTypes.Apple, false) as AppleTag | undefined;
  if (a) return { kind: 'apple', tag: a };
  const i = f.getTag(TagTypes.Id3v2, false) as Id3v2Tag | undefined;
  if (i) return { kind: 'id3', tag: i };
  if (!create) return null;
  // Formats with a natural home for these tags, created on first write.
  for (const [type, kind] of [[TagTypes.Xiph, 'xiph'], [TagTypes.Apple, 'apple'], [TagTypes.Id3v2, 'id3']] as const) {
    try {
      const t = f.getTag(type, true);
      if (t) return { kind, tag: t } as Native;
    } catch {
      /* this format can't hold that tag type */
    }
  }
  return null;
}

function readKey(n: NonNullable<Native>, key: string): string[] {
  try {
    if (n.kind === 'xiph') return n.tag.getField(key).filter(Boolean);
    if (n.kind === 'id3') {
      if (key.startsWith('TXXX:')) {
        const frames = n.tag.getFramesByClassType<UserTextInformationFrame>(Id3v2FrameClassType.UserTextInformationFrame);
        const fr = UserTextInformationFrame.findUserTextInformationFrame(frames, key.slice(5), false);
        return fr ? fr.text.filter(Boolean) : [];
      }
      const id = (Id3v2FrameIdentifiers as Record<string, unknown>)[key];
      const v = id ? n.tag.getTextAsString(id as never) : '';
      return v ? [v] : [];
    }
    if (key === '©day') {
      const v = n.tag.getFirstQuickTimeString(Mpeg4BoxType.DAY);
      return v ? [v] : [];
    }
    return n.tag.getItunesStrings(ITUNES, key.slice(5)).filter(Boolean);
  } catch {
    return [];
  }
}

function writeKey(n: NonNullable<Native>, key: string, values: string[]): void {
  const vals = values.filter(Boolean);
  if (n.kind === 'xiph') {
    if (vals.length) n.tag.setFieldAsStrings(key, ...vals);
    else n.tag.removeField(key);
    return;
  }
  if (n.kind === 'id3') {
    if (key.startsWith('TXXX:')) {
      const frames = n.tag.getFramesByClassType<UserTextInformationFrame>(Id3v2FrameClassType.UserTextInformationFrame);
      const fr = UserTextInformationFrame.findUserTextInformationFrame(frames, key.slice(5), false);
      if (fr) n.tag.removeFrame(fr);
      if (vals.length) {
        const nf = UserTextInformationFrame.fromDescription(key.slice(5));
        nf.text = vals;
        n.tag.addFrame(nf);
      }
      return;
    }
    const id = (Id3v2FrameIdentifiers as Record<string, unknown>)[key];
    if (!id) return;
    if (vals.length) n.tag.setTextFrame(id as never, ...vals);
    else n.tag.removeFrames(id as never);
    return;
  }
  if (key === '©day') {
    n.tag.setQuickTimeString(Mpeg4BoxType.DAY, vals[0] ?? '');
    return;
  }
  n.tag.setItunesStrings(ITUNES, key.slice(5), ...vals);
}

/** Which extra field a raw key belongs to (any format), for undo's changed-since check. */
export function rawKeyField(key: string): string | null {
  for (const kinds of Object.values(EXTRA_KEYS)) for (const [field, keys] of Object.entries(kinds)) if (keys.includes(key)) return field;
  return null;
}

function extraKeys(n: Native, field: ExtraField): string[] {
  return n ? EXTRA_KEYS[n.kind][field] : [];
}

function readExtra(n: Native, field: ExtraField): string {
  if (!n) return '';
  for (const k of extraKeys(n, field)) {
    const v = readKey(n, k);
    if (v.length) return v.join(';');
  }
  return '';
}

/** Every raw key the given fields live in, with its current value (for an exact undo). */
export function readRaw(abs: string, fields: string[]): RawFields {
  const f = TagFile.createFromPath(abs);
  try {
    const n = nativeTag(f, false);
    const out: RawFields = {};
    if (!n) return out;
    for (const field of fields) {
      if (!(EXTRA_FIELDS as string[]).includes(field)) continue;
      for (const k of extraKeys(n, field as ExtraField)) out[k] = readKey(n, k);
    }
    return out;
  } finally {
    f.dispose();
  }
}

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
    const n = nativeTag(f, false);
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
      recordingDate: readExtra(n, 'recordingDate'),
      originalDate: readExtra(n, 'originalDate'),
      releaseDate: readExtra(n, 'releaseDate'),
      albumVersion: readExtra(n, 'albumVersion'),
      mbTrackId: str(t.musicBrainzTrackId),
      mbReleaseTrackId: readExtra(n, 'mbReleaseTrackId'),
      mbArtistId: str(t.musicBrainzArtistId),
      catalogNumber: readExtra(n, 'catalogNumber'),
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
  const extras = Object.keys(patch).filter((k) => (EXTRA_FIELDS as string[]).includes(k));
  const n = extras.length || patch.raw ? nativeTag(f, true) : null;
  if ((extras.length || patch.raw) && !n) throw new Error('This file type has no place for those tags.');
  for (const [k, v] of Object.entries(patch) as [keyof TagSet | 'raw', unknown][]) {
    if ((EXTRA_FIELDS as string[]).includes(k)) {
      const keys = extraKeys(n, k as ExtraField);
      // Write the main spelling, clear the others so an old value can't win.
      keys.forEach((key, i) => writeKey(n!, key, i === 0 && v ? String(v).split(';') : []));
      continue;
    }
    if (k === 'raw') {
      for (const [key, vals] of Object.entries(v as RawFields)) writeKey(n!, key, vals);
      continue;
    }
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
      case 'mbTrackId': t.musicBrainzTrackId = v as string; break;
      case 'mbArtistId': t.musicBrainzArtistId = v as string; break;
    }
  }
}

/**
 * What to journal so undo puts a file back exactly: the current value of each field the patch
 * changes, and for the extra date/version tags every raw spelling as it was.
 */
export function beforeOf(abs: string, cur: TagSet, patch: TagPatch): TagPatch {
  const out: TagPatch = {};
  const extras: string[] = [];
  for (const k of Object.keys(patch)) {
    if (k === 'raw') continue;
    if ((EXTRA_FIELDS as string[]).includes(k)) extras.push(k);
    else (out as Record<string, unknown>)[k] = cur[k as keyof TagSet];
  }
  if (extras.length) out.raw = readRaw(abs, extras);
  return out;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Drop fields that already have the wanted value. */
export function diffPatch(cur: TagSet, patch: TagPatch): TagPatch {
  const out: TagPatch = {};
  for (const [k, v] of Object.entries(patch) as [keyof TagSet | 'raw', unknown][]) {
    if (k === 'raw') {
      out.raw = v as RawFields;
      continue;
    }
    if (v === undefined) continue;
    if (!same(cur[k], v)) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

/** True when a patch would change nothing. */
export function emptyPatch(p: TagPatch): boolean {
  return !Object.keys(p).some((k) => k !== 'raw') && !(p.raw && Object.keys(p.raw).length);
}

function audioFingerprint(abs: string): { ms: number; rate: number; bits: number; channels: number } {
  const f = TagFile.createFromPath(abs);
  try {
    const p = f.properties;
    return { ms: Math.round(p?.durationMilliseconds ?? 0), rate: p?.audioSampleRate ?? 0, bits: p?.bitsPerSample ?? 0, channels: p?.audioChannels ?? 0 };
  } finally {
    f.dispose();
  }
}

/** After writing a copy: the audio is untouched and every field reads back as intended. */
function verifyCopy(original: { ms: number; rate: number; bits: number; channels: number }, copy: string, patch: TagPatch): void {
  const after = audioFingerprint(copy);
  if (Math.abs(after.ms - original.ms) > 60 || after.rate !== original.rate || after.bits !== original.bits || after.channels !== original.channels) {
    throw new Error('Safety check failed: the audio looked different after editing the tags, so the original file was left untouched.');
  }
  const back = readTags(copy);
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'raw' || v === undefined) continue;
    if ((EXTRA_FIELDS as string[]).includes(k) && !EXTRA_KEYS_SUPPORTED(copy, k)) continue;
    const got = back[k as keyof TagSet];
    const want = typeof v === 'string' ? v : v;
    if (!same(got, want) && !(Array.isArray(want) && !want.length && (got === '' || (Array.isArray(got) && !got.length)))) {
      throw new Error(`Safety check failed: “${k}” didn’t read back as written (${JSON.stringify(got)} instead of ${JSON.stringify(want)}), so the original file was left untouched.`);
    }
  }
}

function EXTRA_KEYS_SUPPORTED(abs: string, field: string): boolean {
  const f = TagFile.createFromPath(abs);
  try {
    return extraKeys(nativeTag(f, false), field as ExtraField).length > 0;
  } finally {
    f.dispose();
  }
}

/**
 * Write tags safely: edit a copy beside the file, then rename it over the original, so a crash
 * or a full disk never leaves a half-written song. The path stays the same, so Navidrome keeps
 * the song's id, plays, stars and playlist entries.
 */
export async function writeTags(abs: string, patch: TagPatch): Promise<void> {
  if (emptyPatch(patch)) return;
  const dir = path.dirname(abs);
  const tmp = path.join(dir, `.tidepool-${randomBytes(4).toString('hex')}${path.extname(abs)}`);
  const st = statSync(abs);
  const audio = audioFingerprint(abs);
  await copyFile(abs, tmp);
  try {
    const f = TagFile.createFromPath(tmp);
    try {
      applyPatch(f, patch);
      f.save();
    } finally {
      f.dispose();
    }
    verifyCopy(audio, tmp, patch);
    // Keep the file's permissions and, where allowed, its owner.
    await chmod(tmp, st.mode & 0o7777).catch(() => {});
    await chown(tmp, st.uid, st.gid).catch(() => {});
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

/** Move a file into the library's trash (kept until the trash is emptied, hidden from Navidrome). */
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

/** Container folders that are never music: Tidepool won't link or write there. */
const SYSTEM_DIRS = new Set(['/', '/bin', '/boot', '/config', '/dev', '/etc', '/home', '/lib', '/lib32', '/lib64', '/libx32', '/proc', '/root', '/run', '/sbin', '/sys', '/tmp', '/usr', '/var', '/app', '/src', '/opt', '/srv', '/snap', '/lost+found']);

/** True for a path Tidepool must never treat as a music folder (system folders and its own /config). */
export function isSystemPath(p: string): boolean {
  const abs = path.resolve(p);
  if (SYSTEM_DIRS.has(abs)) return true;
  if (/^\/(nix|old_root|lib\w*\.usr-is-merged|bin\.usr-is-merged|sbin\.usr-is-merged)(\/|$)/.test(abs)) return true;
  const top = `/${abs.split('/')[1] ?? ''}`;
  return ['/proc', '/sys', '/dev', '/etc', '/usr', '/bin', '/sbin', '/boot', '/config', '/app', '/run', '/var', '/root', '/lib', '/lib64'].includes(top);
}

/**
 * Maps Navidrome libraries to folders inside the Tidepool container, and resolves song paths
 * safely. A library's folder can be anywhere in the container (for example /adam-music mapped to
 * /mnt/user/Media/Music on the host), not only under the optional /media mount.
 */
export class MediaRoots {
  constructor(
    private mediaDir: string,
    private roots: () => Record<string, string>,
  ) {}

  /** Some music folder is visible: the /media mount, a linked folder, or another mount. */
  get mounted(): boolean {
    return existsSync(this.mediaDir) || Object.values(this.roots()).some((r) => existsSync(r));
  }

  get base(): string {
    return this.mediaDir;
  }

  rootFor(libraryId: number): string | null {
    const r = this.roots()[String(libraryId)];
    return r && path.isAbsolute(r) && !isSystemPath(r) ? path.resolve(r) : null;
  }

  /** Absolute path for a song, given Navidrome's library id/path and the song path (relative or absolute). */
  resolve(libraryId: number, songPath: string, libraryPath?: string): string {
    const root = this.rootFor(libraryId);
    if (!root) throw badRequest(`Library ${libraryId} isn't linked to a folder yet. Set it in Fix library, Setup.`);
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

  /**
   * Folders that could be music libraries: the /media mount two levels deep, plus every folder
   * mounted at the top of the container (like /adam-music or /music) and under /mnt, one level deep.
   */
  async candidates(): Promise<string[]> {
    const out = new Set<string>();
    const walk = async (dir: string, depth: number, max: number) => {
      if (depth > max || out.size > 400) return;
      let entries: import('node:fs').Dirent[];
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.')) continue;
        const p = path.join(dir, e.name);
        if (isSystemPath(p)) continue;
        out.add(p);
        await walk(p, depth + 1, max);
      }
    };
    if (existsSync(this.mediaDir)) {
      out.add(this.mediaDir);
      await walk(this.mediaDir, 1, 2);
    }
    let top: import('node:fs').Dirent[] = [];
    try {
      top = await readdir('/', { withFileTypes: true });
    } catch {
      /* not allowed */
    }
    for (const e of top) {
      const p = `/${e.name}`;
      if (!e.isDirectory() || e.name.startsWith('.') || isSystemPath(p) || p === this.mediaDir) continue;
      out.add(p);
      await walk(p, 1, p === '/mnt' ? 2 : 1);
    }
    for (const r of Object.values(this.roots())) if (existsSync(r)) out.add(r);
    return [...out].sort();
  }

  /** Can Tidepool create files in this folder (it needs to, to rewrite tags safely)? */
  async writable(folder: string): Promise<boolean> {
    const probe = path.join(folder, `.tidepool-probe-${randomBytes(3).toString('hex')}`);
    try {
      await writeFile(probe, '');
      await rm(probe, { force: true });
      return true;
    } catch {
      return false;
    }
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
        scored.push({ lib: l.id, folder: c, score: h * 100 + nameMatch * 10 - extra - (c === this.mediaDir || c === '/mnt' ? 5 : 0) });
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
