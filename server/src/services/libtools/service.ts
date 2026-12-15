import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type {
  AlbumGenreRow,
  DupAlbum,
  EditableTags,
  SongTags,
  TagEdit,
  TagEditPlan,
  DupGroup,
  DupSongGroup,
  GenreOverview,
  GenreRule,
  GenreSuggestion,
  LibFolder,
  LibOp,
  LibToolsStatus,
  MergeAction,
  MergePlan,
} from '@tidepool/shared';
import type { Ctx } from '../../context.js';
import { nowIso } from '../../db/index.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { normArtist, normText } from '../../lib/normalize.js';
import { NavidromeNative, type NnAlbum, type NnSong } from '../../integrations/ndnative.js';
import { LastFmClient } from '../../integrations/scrobbles.js';
import { httpJson } from '../../lib/http.js';
import type { UserRow } from '../../security/sessions.js';
import { CompletionService } from './completion.js';
import { LyricsFiller } from './lyrics.js';
import { MediaRoots, diffPatch, moveFile, pruneEmpty, qualityScore, readTags, trashFile, writeTags, type TagPatch, type TagSet, TRASH_DIR } from './files.js';

interface OpFileRow {
  op_id: string;
  seq: number;
  action: 'retag' | 'move' | 'trash';
  library_id: number;
  from_path: string;
  to_path: string | null;
  before: string | null;
  after: string | null;
  song_id: string | null;
}

interface OpRow {
  id: string;
  kind: LibOp['kind'];
  summary: string;
  status: LibOp['status'];
  detail: string | null;
  user_id: string | null;
  auto: number;
  created_at: string;
  finished_at: string | null;
  undone_at: string | null;
}

/** Stars, ratings and playlist spots one person had on songs that are about to get new ids. */
interface Carry {
  userId: string;
  starred: string[];
  ratings: Record<string, number>;
  playlists: { id: string; name: string; songIds: string[] }[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const EDITABLE: (keyof EditableTags)[] = ['title', 'artists', 'album', 'albumArtists', 'year', 'genres', 'track', 'trackCount', 'disc', 'discCount', 'composers', 'comment', 'bpm', 'label'];
const LIST_FIELDS = new Set<keyof EditableTags>(['artists', 'albumArtists', 'genres', 'composers']);

function pickEditable(t: TagSet): EditableTags {
  const out = {} as Record<string, unknown>;
  for (const k of EDITABLE) out[k] = t[k];
  return out as unknown as EditableTags;
}

/** Only editable fields, trimmed; lists without blanks or repeats; numbers as whole numbers from 0. */
export function cleanPatch(patch: Partial<EditableTags>): TagPatch {
  const out: Record<string, unknown> = {};
  for (const k of EDITABLE) {
    const v = patch[k];
    if (v === undefined) continue;
    if (LIST_FIELDS.has(k)) {
      const seen = new Set<string>();
      out[k] = (v as string[]).map((x) => x.trim()).filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()));
    } else if (typeof v === 'number') out[k] = Math.max(0, Math.round(v));
    else out[k] = String(v).trim();
  }
  return out as TagPatch;
}

function sidecarPath(audio: string): string {
  return path.join(path.dirname(audio), `${path.basename(audio, path.extname(audio))}.lrc`);
}

function sidecar(audio: string): string | null {
  const p = sidecarPath(audio);
  return existsSync(p) ? p : null;
}

function fmtQuality(s: Pick<NnSong, 'suffix' | 'bitRate' | 'sampleRate' | 'bitDepth'>): string {
  const kind = (s.suffix || '').toUpperCase();
  if (s.bitDepth && s.sampleRate) return `${kind} ${s.bitDepth}/${Math.round(s.sampleRate / 100) / 10}`;
  return s.bitRate ? `${kind} ${s.bitRate}k` : kind;
}

/** "Hip Hop", "hip-hop" and "HipHop" compare equal; so do "R&B" and "R and B". */
const GENRE_SYNONYMS: Record<string, string> = { rnb: 'randb', rhythmandblues: 'randb', hiphoprap: 'hiphop', raphiphop: 'hiphop' };

export function genreKey(g: string): string {
  const k = g
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&|\+|\bn\b/g, 'and')
    .replace(/[^a-z0-9]/g, '');
  return GENRE_SYNONYMS[k] ?? k;
}

/** Split multi-value genre strings the way Navidrome does. */
export function splitGenres(list: string[]): string[] {
  const out: string[] = [];
  for (const g of list) for (const part of g.split(/[;/,]/)) if (part.trim()) out.push(part.trim());
  return out;
}

export function dedupeGenres(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const g of list) {
    const k = genreKey(g);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(g);
  }
  return out;
}

/** Title Case for genre names typed in lower case ("indie rock" → "Indie Rock"); keeps "R&B", "EDM". */
export function tidyGenre(g: string): string {
  const t = g.trim().replace(/\s+/g, ' ');
  if (t !== t.toLowerCase()) return t;
  return t.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

/**
 * Library maintenance on the actual music files: merge albums Navidrome shows twice,
 * clean up genres, and undo any of it. Every change is journaled before it happens.
 */
export class LibraryToolsService {
  readonly native: NavidromeNative;
  readonly roots: MediaRoots;
  readonly completion: CompletionService;
  readonly lyrics: LyricsFiller;
  private lfm: LastFmClient;
  private busy: Promise<unknown> = Promise.resolve();

  constructor(private ctx: Ctx) {
    this.native = new NavidromeNative(
      () => ctx.settings.get('navidromeUrl'),
      () => {
        const u = ctx.settings.get('navidromeServiceUser');
        const p = ctx.settings.get('navidromeServicePassword');
        return u && p ? { username: u, password: p } : null;
      },
    );
    this.roots = new MediaRoots(ctx.cfg.mediaDir, () => this.rootMap());
    this.lfm = new LastFmClient(ctx.cfg.lastfmApiUrl, () => ctx.settings.get('lastfmApiKey'));
    this.completion = new CompletionService(ctx);
    this.lyrics = new LyricsFiller(ctx);
    ctx.settings.onChange((keys) => {
      if (keys.some((k) => k.startsWith('navidrome'))) this.native.reset();
    });
  }

  private rootMap(): Record<string, string> {
    try {
      const v = JSON.parse(this.ctx.settings.get('libraryFolders') || '{}') as unknown;
      return v && typeof v === 'object' ? (v as Record<string, string>) : {};
    } catch {
      return {};
    }
  }

  /** One library job at a time: two merges touching the same folder must not interleave. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.busy.then(fn, fn);
    this.busy = run.catch(() => {});
    return run;
  }

  /* ------------------------------------------------------------ folders */

  async status(): Promise<LibToolsStatus> {
    const mounted = this.roots.mounted;
    const base: LibToolsStatus = {
      mounted,
      mediaDir: this.roots.base,
      ready: false,
      message: null,
      folders: [],
      candidates: [],
      autoMerge: this.ctx.settings.get('autoMergeAlbums'),
      autoGenreRules: this.ctx.settings.get('autoGenreRules'),
      fillLyrics: this.ctx.settings.get('fillLyrics'),
    };
    if (!this.native.configured) return { ...base, message: 'Set the Navidrome service account (a Navidrome admin) in Admin, Settings first.' };
    let libs;
    try {
      libs = await this.native.libraries();
    } catch (err) {
      return { ...base, message: (err as Error).message };
    }
    const map = this.rootMap();
    const candidates = mounted ? await this.roots.candidates() : [];
    let changed = false;
    const folders: LibFolder[] = [];
    const unmapped = libs.filter((l) => !map[String(l.id)] || !existsSync(map[String(l.id)]!));
    let found = new Map<number, string>();
    if (mounted && unmapped.length) {
      const taken = new Set(Object.values(map));
      const withSamples = await Promise.all(
        unmapped.map(async (l) => ({ id: l.id, name: l.name, path: l.path, samples: (await this.native.allSongsSample(l.id).catch(() => [])).map((s) => this.relPath(s)) })),
      );
      found = await this.roots.detectAll(withSamples, candidates.filter((c) => !taken.has(c)));
    }
    for (const l of libs) {
      let folder = map[String(l.id)] ?? null;
      let detected = false;
      if (folder && !existsSync(folder)) folder = null;
      if (!folder && found.has(l.id)) {
        folder = found.get(l.id)!;
        map[String(l.id)] = folder;
        detected = true;
        changed = true;
      }
      folders.push({ libraryId: l.id, name: l.name, navidromePath: l.path, folder, detected, songs: l.totalSongs ?? 0 });
    }
    if (changed) this.ctx.settings.set({ libraryFolders: JSON.stringify(map) });
    const ready = mounted && folders.length > 0 && folders.every((f) => f.folder);
    let message: string | null = null;
    if (!mounted) message = `Tidepool can't see your music files yet. Add a path to the container: your music share (for example /mnt/user/Media) → ${this.roots.base}.`;
    else if (!ready) message = 'Pick the folder for each library below.';
    return { ...base, ready, message, folders, candidates };
  }

  async setFolder(libraryId: number, folder: string | null): Promise<LibToolsStatus> {
    const map = this.rootMap();
    if (folder) {
      const abs = path.resolve(folder);
      const rel = path.relative(this.roots.base, abs);
      if (rel.startsWith('..') || path.isAbsolute(rel) || !existsSync(abs)) throw badRequest(`Pick a folder inside ${this.roots.base}.`);
      map[String(libraryId)] = abs;
    } else delete map[String(libraryId)];
    this.ctx.settings.set({ libraryFolders: JSON.stringify(map) });
    return this.status();
  }

  private relPath(s: Pick<NnSong, 'path' | 'libraryPath'>): string {
    if (s.libraryPath && path.isAbsolute(s.path) && s.path.startsWith(s.libraryPath)) return path.relative(s.libraryPath, s.path);
    return s.path.replace(/^\/+/, '');
  }

  private abs(s: NnSong): string {
    return this.roots.resolve(s.libraryId, this.relPath(s));
  }

  private async requireReady(): Promise<void> {
    const st = await this.status();
    if (!st.ready) throw conflict(st.message ?? 'Library tools are not set up yet.');
  }

  /* ------------------------------------------------------------ scanning */

  /** Start a Navidrome scan and wait for it to finish (up to 15 minutes). */
  async scanAndWait(): Promise<void> {
    const creds = this.ctx.users.serviceCreds();
    if (!creds) return;
    const start = Date.now();
    // If a scan is already running, wait for it first so ours sees the latest files.
    for (let i = 0; i < 2; i++) {
      try {
        if (i === 1) await this.ctx.navidrome.startScan(creds);
      } catch (err) {
        this.ctx.log.warn({ err }, 'could not start a Navidrome scan');
        return;
      }
      await sleep(1500);
      while (Date.now() - start < 15 * 60_000) {
        const s = await this.ctx.navidrome.scanStatus(creds).catch(() => ({ scanning: false }));
        if (!s.scanning) break;
        await sleep(2000);
      }
    }
  }

  /* ------------------------------------------------------------ duplicates */

  private albumCard(a: NnAlbum, songs?: NnSong[]): DupAlbum {
    const best = songs?.length ? songs.reduce((b, s) => (qualityScore(s) > qualityScore(b) ? s : b)) : null;
    const folder = songs?.length ? path.dirname(this.relPath(songs[0]!)) : '';
    return {
      id: a.id,
      name: a.name,
      artist: a.albumArtist,
      songCount: a.songCount,
      year: a.maxYear || null,
      quality: best ? fmtQuality(best) : '',
      folder,
      coverId: `al-${a.id}`,
    };
  }

  /** Albums Navidrome lists more than once in the same library. */
  async findDuplicates(includeDismissed = false): Promise<DupGroup[]> {
    const albums = await this.native.albums();
    const libName = new Map<number, string>();
    const groups = new Map<string, NnAlbum[]>();
    for (const a of albums) {
      if (a.missing) continue;
      if (a.libraryName) libName.set(a.libraryId, a.libraryName);
      const artist = a.compilation ? 'various' : normArtist(a.albumArtist);
      const name = normText(a.name);
      if (!name) continue;
      const key = `${a.libraryId}|${artist}|${name}`;
      const list = groups.get(key);
      if (list) list.push(a);
      else groups.set(key, [a]);
    }
    const dismissed = new Set(this.ctx.db.all<{ key: string }>('SELECT key FROM lib_dismissed').map((r) => r.key));
    const out: DupGroup[] = [];
    for (const [key, list] of groups) {
      if (list.length < 2) continue;
      const gkey = `${key}|${list.map((a) => a.id).sort().join(',')}`;
      if (!includeDismissed && dismissed.has(gkey)) continue;
      const names = new Set(list.map((a) => a.name.trim().toLowerCase()));
      const sorted = [...list].sort((a, b) => b.songCount - a.songCount || (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
      out.push({
        key: gkey,
        libraryId: list[0]!.libraryId,
        libraryName: libName.get(list[0]!.libraryId) ?? '',
        name: sorted[0]!.name,
        artist: sorted[0]!.albumArtist,
        confidence: names.size === 1 ? 'same' : 'edition',
        albums: sorted.map((a) => this.albumCard(a)),
        targetId: sorted[0]!.id,
      });
    }
    // Albums holding two copies of a song (an upgrade landed beside the old files).
    try {
      const byAlbum = new Map<string, NnSong[]>();
      for (const s of await this.native.allSongs()) {
        if (s.missing) continue;
        const l = byAlbum.get(s.albumId);
        if (l) l.push(s);
        else byAlbum.set(s.albumId, [s]);
      }
      const inGroups = new Set(out.flatMap((g) => g.albums.map((a) => a.id)));
      const albumById = new Map(albums.map((a) => [a.id, a]));
      for (const [albumId, songs] of byAlbum) {
        if (inGroups.has(albumId) || songs.length < 2) continue;
        const dup = songs.some((a, i) => songs.slice(i + 1).some((b) => this.sameSong(a, b)));
        const a = albumById.get(albumId);
        if (!dup || !a) continue;
        const gkey = `${a.libraryId}|${a.compilation ? 'various' : normArtist(a.albumArtist)}|${normText(a.name)}|${a.id}`;
        if (!includeDismissed && dismissed.has(gkey)) continue;
        out.push({ key: gkey, libraryId: a.libraryId, libraryName: libName.get(a.libraryId) ?? '', name: a.name, artist: a.albumArtist, confidence: 'same', albums: [this.albumCard(a, songs)], targetId: a.id });
      }
    } catch (err) {
      this.ctx.log.debug({ err }, 'could not check albums for duplicate songs');
    }
    return out.sort((a, b) => (a.confidence === b.confidence ? a.artist.localeCompare(b.artist) || a.name.localeCompare(b.name) : a.confidence === 'same' ? -1 : 1));
  }

  dismiss(key: string, dismissed: boolean): void {
    if (dismissed) this.ctx.db.run('INSERT OR IGNORE INTO lib_dismissed (key, created_at) VALUES (?, ?)', key, nowIso());
    else this.ctx.db.run('DELETE FROM lib_dismissed WHERE key = ?', key);
  }

  /** The album-wide tags merged songs take on, read from the target album's own files. */
  private albumPatch(t: TagSet): TagPatch {
    return {
      album: t.album,
      albumArtists: t.albumArtists,
      year: t.year,
      genres: t.genres,
      discCount: t.discCount,
      mbAlbumId: t.mbAlbumId,
      mbReleaseGroupId: t.mbReleaseGroupId,
      mbAlbumArtistId: t.mbAlbumArtistId,
      mbReleaseType: t.mbReleaseType,
      label: t.label,
    };
  }

  private sameSong(a: NnSong, b: NnSong): boolean {
    const ta = normText(a.title);
    const tb = normText(b.title);
    if (!ta || ta !== tb) return false;
    if (a.trackNumber && b.trackNumber && (a.discNumber || 1) === (b.discNumber || 1) && a.trackNumber === b.trackNumber) return true;
    return Math.abs((a.duration || 0) - (b.duration || 0)) <= 3;
  }

  /** Work out, without touching anything, what merging these albums into `targetId` would do. */
  async planMerge(albumIds: string[], targetId?: string): Promise<MergePlan & { internal: InternalPlan }> {
    if (!albumIds.length) throw badRequest('Pick an album.');
    const loaded = await Promise.all(albumIds.map(async (id) => ({ album: await this.native.album(id), songs: (await this.native.albumSongs(id)).filter((s) => !s.missing) })));
    const libs = new Set(loaded.map((l) => l.album.libraryId));
    if (libs.size > 1) throw badRequest("These albums are in different libraries. Tidepool keeps each person's library separate, so it won't merge them.");
    const target = loaded.find((l) => l.album.id === (targetId ?? '')) ?? [...loaded].sort((a, b) => b.songs.length - a.songs.length)[0]!;
    if (!target.songs.length) throw badRequest('The album to keep has no songs Navidrome can find. Run a scan first.');
    const sources = loaded.filter((l) => l !== target);
    const targetFile = this.abs(target.songs[0]!);
    if (!existsSync(targetFile)) throw conflict(`Tidepool can't find ${targetFile}. Check the library folders in Library tools.`);
    const targetTags = readTags(targetFile);
    const patch = this.albumPatch(targetTags);
    // Songs go to the folder of the target song on the same disc, else the target's main folder.
    const folderFor = (disc: number) => {
      const s = target.songs.find((x) => (x.discNumber || 1) === (disc || 1)) ?? target.songs[0]!;
      return path.dirname(this.abs(s));
    };
    const actions: MergeAction[] = [];
    const steps: InternalStep[] = [];
    const warnings: string[] = [];
    const claimed = new Set<string>();
    for (const src of sources) {
      for (const s of src.songs) {
        const from = this.abs(s);
        if (!existsSync(from)) {
          warnings.push(`"${s.title}" is listed by Navidrome but the file isn't there; it will be skipped.`);
          continue;
        }
        const match = target.songs.find((t) => !claimed.has(t.id) && this.sameSong(s, t));
        if (match) {
          claimed.add(match.id);
          const keepSource = qualityScore(s) > qualityScore(match);
          if (keepSource) {
            const matchPath = this.abs(match);
            const to = path.join(path.dirname(matchPath), path.basename(matchPath, path.extname(matchPath)) + path.extname(from));
            actions.push({ kind: 'replace', songId: s.id, title: s.title, fromAlbum: src.album.name, note: `Better quality (${fmtQuality(s)} instead of ${fmtQuality(match)}): replaces the copy on the album.`, from: this.relPath(s), to: path.relative(this.roots.rootFor(s.libraryId)!, to) });
            steps.push({ kind: 'trash', songId: match.id, libraryId: match.libraryId, from: matchPath, replacementOf: null });
            steps.push({ kind: 'retag', songId: s.id, libraryId: s.libraryId, from, patch: { ...patch, track: match.trackNumber || s.trackNumber, disc: match.discNumber || s.discNumber }, replacementOf: null });
            steps.push({ kind: 'move', songId: s.id, libraryId: s.libraryId, from, to, replacementOf: match.id });
          } else {
            actions.push({ kind: 'remove-duplicate', songId: s.id, title: s.title, fromAlbum: src.album.name, note: `Already on the album${qualityScore(match) > qualityScore(s) ? ` in better quality (${fmtQuality(match)})` : ''}. This copy goes to the trash.`, from: this.relPath(s), to: null });
            steps.push({ kind: 'trash', songId: s.id, libraryId: s.libraryId, from, replacementOf: match.id });
          }
        } else {
          const to = path.join(folderFor(s.discNumber), path.basename(from));
          actions.push({ kind: 'move', songId: s.id, title: s.title, fromAlbum: src.album.name, note: 'Joins the album.', from: this.relPath(s), to: path.relative(this.roots.rootFor(s.libraryId)!, to) });
          steps.push({ kind: 'retag', songId: s.id, libraryId: s.libraryId, from, patch, replacementOf: null });
          if (path.resolve(to) !== path.resolve(from)) steps.push({ kind: 'move', songId: s.id, libraryId: s.libraryId, from, to, replacementOf: null });
        }
      }
    }
    // Two copies of a song inside the album to keep (an upgrade landed next to the old files): keep the best.
    const live = target.songs.filter((t) => !steps.some((x) => x.kind === 'trash' && x.songId === t.id));
    for (let i = 0; i < live.length; i++) {
      const a = live[i]!;
      if (claimed.has(`dup:${a.id}`)) continue;
      const copies = [a, ...live.slice(i + 1).filter((b) => !claimed.has(`dup:${b.id}`) && this.sameSong(a, b))];
      if (copies.length < 2) continue;
      copies.sort((x, y) => qualityScore(y) - qualityScore(x));
      const keep = copies[0]!;
      for (const c of copies) claimed.add(`dup:${c.id}`);
      for (const extra of copies.slice(1)) {
        const p = this.abs(extra);
        if (!existsSync(p)) continue;
        actions.push({ kind: 'remove-duplicate', songId: extra.id, title: extra.title, fromAlbum: target.album.name, note: `Two copies on the album; keeping the ${fmtQuality(keep)} one. This ${fmtQuality(extra)} copy goes to the trash.`, from: this.relPath(extra), to: null });
        steps.push({ kind: 'trash', songId: extra.id, libraryId: extra.libraryId, from: p, replacementOf: keep.id });
      }
    }
    if (!sources.length && !actions.length) throw badRequest('This album has no duplicate songs.');
    // The target's own songs get the same album tags, so stragglers inside it stop splitting off too.
    for (const t of target.songs) {
      if (steps.some((x) => x.kind === 'trash' && x.songId === t.id)) continue;
      const p = this.abs(t);
      if (!existsSync(p)) continue;
      const d = diffPatch(readTags(p), patch);
      if (Object.keys(d).length) steps.push({ kind: 'retag', songId: t.id, libraryId: t.libraryId, from: p, patch: d, replacementOf: null });
    }
    const card = (l: (typeof loaded)[number]) => ({ ...this.albumCard(l.album, l.songs), songCount: l.songs.length });
    return {
      key: albumIds.slice().sort().join(','),
      target: card(target),
      sources: sources.map(card),
      tags: { album: targetTags.album, albumArtist: targetTags.albumArtists.join(', '), year: targetTags.year || null, genres: targetTags.genres },
      actions,
      warnings,
      internal: { libraryId: target.album.libraryId, targetAlbumId: target.album.id, steps, sourceDirs: sources.flatMap((s) => s.songs.map((x) => path.dirname(this.abs(x)))) },
    };
  }

  /** Merge albums into one. Runs in the background; returns the journal entry. */
  async merge(user: UserRow | null, albumIds: string[], targetId?: string, opts: { auto?: boolean } = {}): Promise<LibOp> {
    await this.requireReady();
    const plan = await this.planMerge(albumIds, targetId);
    if (!plan.internal.steps.length) throw badRequest('Nothing to change: these albums already match.');
    const summary = plan.sources.length
      ? plan.sources.every((s) => s.name.toLowerCase() === plan.target.name.toLowerCase())
        ? `Joined the split-off copy of “${plan.target.name}” by ${plan.target.artist} into one album`
        : `Merged ${plan.sources.map((s) => `“${s.name}”`).join(', ')} into “${plan.target.name}” by ${plan.target.artist}`
      : `Removed duplicate songs from “${plan.target.name}” by ${plan.target.artist}`;
    const op = this.startOp('merge', summary, user, !!opts.auto);
    void this.exclusive(() => this.runMerge(op.id, plan)).catch(() => {});
    return op;
  }

  private startOp(kind: LibOp['kind'], summary: string, user: UserRow | null, auto: boolean): LibOp {
    const id = randomUUID();
    this.ctx.db.run('INSERT INTO lib_ops (id, kind, summary, status, user_id, auto, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, kind, summary, 'running', user?.id ?? null, auto ? 1 : 0, nowIso());
    this.ctx.audit.log({ userId: user?.id ?? null, username: user?.username ?? null, action: `library.${kind}`, detail: summary });
    return this.op(id)!;
  }

  private finishOp(id: string, status: LibOp['status'], detail: Record<string, unknown>): void {
    this.ctx.db.run('UPDATE lib_ops SET status = ?, detail = ?, finished_at = ? WHERE id = ?', status, JSON.stringify(detail), nowIso(), id);
    const op = this.op(id);
    if (op) this.ctx.sse.toAdmins({ type: 'libop', op });
  }

  private journal(opId: string, seq: number, row: Omit<OpFileRow, 'op_id' | 'seq'>): void {
    this.ctx.db.run(
      'INSERT INTO lib_op_files (op_id, seq, action, library_id, from_path, to_path, before, after, song_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      opId,
      seq,
      row.action,
      row.library_id,
      row.from_path,
      row.to_path,
      row.before,
      row.after,
      row.song_id,
    );
  }

  private async runMerge(opId: string, plan: Awaited<ReturnType<LibraryToolsService['planMerge']>>): Promise<void> {
    const { steps, libraryId } = plan.internal;
    const root = this.roots.rootFor(libraryId)!;
    const changing = [...new Set(steps.filter((s) => s.kind !== 'retag').map((s) => s.songId))];
    let carries: Carry[] = [];
    try {
      carries = await this.collectCarry(changing);
    } catch (err) {
      this.ctx.log.warn({ err }, 'could not read stars and playlists before a merge');
    }
    const finalPath = new Map<string, string>(); // song id → where it ends up
    const replacement = new Map<string, string>(); // old song id → song id that takes its place
    let seq = 0;
    const errors: string[] = [];
    try {
      for (const st of steps) {
        if (st.kind === 'retag') {
          const cur = readTags(st.from);
          const d = diffPatch(cur, st.patch!);
          if (!Object.keys(d).length) continue;
          const before: TagPatch = {};
          for (const k of Object.keys(d) as (keyof TagSet)[]) (before as Record<string, unknown>)[k] = cur[k];
          this.journal(opId, seq++, { action: 'retag', library_id: st.libraryId, from_path: st.from, to_path: null, before: JSON.stringify(before), after: JSON.stringify(d), song_id: st.songId });
          await writeTags(st.from, d);
        } else if (st.kind === 'move') {
          const dest = await moveFile(st.from, st.to!);
          this.journal(opId, seq++, { action: 'move', library_id: st.libraryId, from_path: st.from, to_path: dest, before: null, after: null, song_id: st.songId });
          finalPath.set(st.songId, dest);
          if (st.replacementOf) replacement.set(st.replacementOf, st.songId);
          // Lyrics files travel with their song.
          const lrc = sidecar(st.from);
          if (lrc) {
            const lrcDest = await moveFile(lrc, sidecarPath(dest));
            this.journal(opId, seq++, { action: 'move', library_id: st.libraryId, from_path: lrc, to_path: lrcDest, before: null, after: null, song_id: null });
          }
        } else {
          const dest = await trashFile(st.from, root, opId);
          this.journal(opId, seq++, { action: 'trash', library_id: st.libraryId, from_path: st.from, to_path: dest, before: null, after: null, song_id: st.songId });
          if (st.replacementOf) replacement.set(st.songId, st.replacementOf);
          const lrc = sidecar(st.from);
          if (lrc) {
            const lrcDest = await trashFile(lrc, root, opId);
            this.journal(opId, seq++, { action: 'trash', library_id: st.libraryId, from_path: lrc, to_path: lrcDest, before: null, after: null, song_id: null });
          }
        }
      }
      for (const d of new Set(plan.internal.sourceDirs)) await pruneEmpty(d, root);
    } catch (err) {
      errors.push((err as Error).message);
      this.ctx.log.error({ err, opId }, 'merge failed part-way; undoing what was done');
      await this.revertFiles(opId).catch((e) => errors.push(`Undo also failed: ${(e as Error).message}`));
      await this.scanAndWait();
      this.finishOp(opId, 'failed', { errors });
      return;
    }
    await this.scanAndWait();
    const carried = await this.applyCarry(carries, libraryId, finalPath, replacement).catch((err) => {
      this.ctx.log.warn({ err }, 'could not move stars and playlist entries after a merge');
      return null;
    });
    await this.native.deleteMissing(changing).catch(() => {});
    await this.native.refreshAlbumMetadata(plan.internal.targetAlbumId).catch(() => {});
    this.finishOp(opId, 'done', { files: seq, carried, warnings: plan.warnings });
    void this.ctx.library.sync().catch(() => {});
  }

  /* ------------------------------------------------------------ stars, ratings, playlists */

  /** Before ids change: what each Tidepool person had starred, rated or in their playlists. */
  private async collectCarry(songIds: string[]): Promise<Carry[]> {
    if (!songIds.length) return [];
    const wanted = new Set(songIds);
    const out: Carry[] = [];
    for (const u of this.ctx.users.all()) {
      const creds = this.ctx.users.creds(u);
      if (!creds) continue;
      const c: Carry = { userId: u.id, starred: [], ratings: {}, playlists: [] };
      try {
        for (const id of songIds) {
          const r = await this.ctx.navidrome.call<{ song?: { starred?: string; userRating?: number } }>(creds, 'getSong', { id }).catch(() => null);
          if (r?.song?.starred) c.starred.push(id);
          if (r?.song?.userRating) c.ratings[id] = r.song.userRating;
        }
        const pls = await this.ctx.navidrome.playlists(creds);
        for (const p of pls) {
          if (p.owner && p.owner.toLowerCase() !== u.username.toLowerCase()) continue;
          const full = await this.ctx.navidrome.playlist(creds, p.id);
          const ids = (full?.entry ?? []).map((e) => e.id);
          if (ids.some((id) => wanted.has(id))) c.playlists.push({ id: p.id, name: p.name, songIds: ids });
        }
      } catch (err) {
        this.ctx.log.debug({ err, user: u.username }, 'skipping stars/playlists for this person');
        continue;
      }
      if (c.starred.length || Object.keys(c.ratings).length || c.playlists.length) out.push(c);
    }
    return out;
  }

  /** After the scan: find each moved song's new id and put stars, ratings and playlist spots back. */
  private async applyCarry(carries: Carry[], libraryId: number, finalPath: Map<string, string>, replacement: Map<string, string>): Promise<{ stars: number; ratings: number; playlists: number }> {
    const result = { stars: 0, ratings: 0, playlists: 0 };
    if (!carries.length) return result;
    const newId = new Map<string, string>();
    for (const [oldId, abs] of finalPath) {
      const rel = this.roots.relative(libraryId, abs);
      const found = (await this.native.songsAtPath(libraryId, rel).catch(() => [])).find((s) => this.relPath(s) === rel && !s.missing);
      if (found) newId.set(oldId, found.id);
    }
    const resolve = (id: string): string | null => {
      let cur = id;
      for (let i = 0; i < 4; i++) {
        if (newId.has(cur)) return newId.get(cur)!;
        const r = replacement.get(cur);
        if (!r) return cur === id ? null : cur;
        cur = r;
      }
      return null;
    };
    for (const c of carries) {
      const u = this.ctx.users.get(c.userId);
      const creds = u && this.ctx.users.creds(u);
      if (!creds) continue;
      const toStar = c.starred.map(resolve).filter((x): x is string => !!x);
      if (toStar.length) {
        await this.ctx.navidrome.call(creds, 'star', { id: toStar }).catch(() => {});
        result.stars += toStar.length;
      }
      for (const [id, rating] of Object.entries(c.ratings)) {
        const n = resolve(id);
        if (!n) continue;
        await this.ctx.navidrome.call(creds, 'setRating', { id: n, rating }).catch(() => {});
        result.ratings++;
      }
      for (const p of c.playlists) {
        const seen = new Set<string>();
        const ids: string[] = [];
        for (const id of p.songIds) {
          const n = resolve(id) ?? id;
          // A duplicate that was removed now points at the copy that stayed; don't list it twice in a row.
          if (seen.has(n) && n !== id) continue;
          seen.add(n);
          ids.push(n);
        }
        await this.ctx.navidrome.savePlaylist(creds, { playlistId: p.id, name: p.name, songIds: ids }).catch(() => {});
        result.playlists++;
      }
    }
    return result;
  }

  /* ------------------------------------------------------------ journal, undo */

  private op(id: string): LibOp | null {
    const r = this.ctx.db.get<OpRow & { files: number; by: string | null }>(
      `SELECT o.*, (SELECT COUNT(*) FROM lib_op_files f WHERE f.op_id = o.id) AS files, u.name AS by
       FROM lib_ops o LEFT JOIN users u ON u.id = o.user_id WHERE o.id = ?`,
      id,
    );
    return r ? this.toOp(r) : null;
  }

  private toOp(r: OpRow & { files: number; by: string | null }): LibOp {
    let error: string | null = null;
    try {
      const d = r.detail ? (JSON.parse(r.detail) as { errors?: string[] }) : null;
      error = d?.errors?.join(' ') || null;
    } catch {
      /* ignore */
    }
    const ageDays = (Date.now() - Date.parse(r.created_at)) / 86_400_000;
    return {
      id: r.id,
      kind: r.kind,
      summary: r.summary,
      status: r.status,
      files: r.files,
      auto: !!r.auto,
      by: r.by,
      createdAt: r.created_at,
      finishedAt: r.finished_at,
      error,
      canUndo: r.status === 'done' && r.kind !== 'undo' && r.files > 0 && ageDays < 30,
    };
  }

  ops(limit = 100): LibOp[] {
    return this.ctx.db
      .all<OpRow & { files: number; by: string | null }>(
        `SELECT o.*, (SELECT COUNT(*) FROM lib_op_files f WHERE f.op_id = o.id) AS files, u.name AS by
         FROM lib_ops o LEFT JOIN users u ON u.id = o.user_id ORDER BY o.created_at DESC LIMIT ?`,
        limit,
      )
      .map((r) => this.toOp(r));
  }

  getOp(id: string): LibOp {
    const o = this.op(id);
    if (!o) throw notFound('No such change.');
    return o;
  }

  /** Put files back exactly as they were before an operation, newest step first. */
  private async revertFiles(opId: string): Promise<{ moved: Map<string, string>; libraryId: number | null }> {
    const rows = this.ctx.db.all<OpFileRow>('SELECT * FROM lib_op_files WHERE op_id = ? ORDER BY seq DESC', opId);
    const moved = new Map<string, string>();
    let libraryId: number | null = null;
    for (const r of rows) {
      libraryId = r.library_id;
      if (r.action === 'retag') {
        if (existsSync(r.from_path)) await writeTags(r.from_path, JSON.parse(r.before ?? '{}') as TagPatch);
      } else if (r.to_path && existsSync(r.to_path)) {
        const back = await moveFile(r.to_path, r.from_path);
        if (r.song_id) moved.set(r.song_id, back);
        const root = this.roots.rootFor(r.library_id);
        if (root) await pruneEmpty(path.dirname(r.to_path), root);
      }
    }
    return { moved, libraryId };
  }

  async undo(user: UserRow | null, opId: string): Promise<LibOp> {
    const o = this.getOp(opId);
    if (!o.canUndo) throw conflict('This change can no longer be undone.');
    const undoOp = this.startOp('undo', `Undid: ${o.summary}`, user, false);
    void this.exclusive(async () => {
      try {
        // Songs that moved get new ids again when they move back: carry stars and playlists along.
        const rows = this.ctx.db.all<OpFileRow>("SELECT * FROM lib_op_files WHERE op_id = ? AND action != 'retag'", opId);
        const libraryId = rows[0]?.library_id ?? null;
        const currentIds: string[] = [];
        if (libraryId !== null) {
          for (const r of rows) {
            if (r.action !== 'move' || !r.to_path) continue;
            const rel = this.roots.relative(libraryId, r.to_path);
            const s = (await this.native.songsAtPath(libraryId, rel).catch(() => [])).find((x) => this.relPath(x) === rel);
            if (s) currentIds.push(s.id);
          }
        }
        const carries = await this.collectCarry(currentIds).catch(() => []);
        const { moved } = await this.revertFiles(opId);
        await this.scanAndWait();
        if (libraryId !== null && carries.length) {
          const finalPath = new Map<string, string>();
          // Map the merged ids to the restored paths.
          for (const r of rows) {
            if (r.action !== 'move' || !r.to_path) continue;
            const idx = rows.indexOf(r);
            const cur = currentIds[idx];
            const back = moved.get(r.song_id ?? '');
            if (cur && back) finalPath.set(cur, back);
          }
          await this.applyCarry(carries, libraryId, finalPath, new Map()).catch(() => {});
          await this.native.deleteMissing(currentIds).catch(() => {});
        }
        this.ctx.db.run("UPDATE lib_ops SET status = 'undone', undone_at = ? WHERE id = ?", nowIso(), opId);
        this.finishOp(undoOp.id, 'done', {});
        void this.ctx.library.sync().catch(() => {});
      } catch (err) {
        this.finishOp(undoOp.id, 'failed', { errors: [(err as Error).message] });
      }
    });
    return undoOp;
  }

  /** Empty the trash of changes older than 30 days. */
  async purgeTrash(): Promise<number> {
    const old = this.ctx.db.all<{ id: string }>("SELECT id FROM lib_ops WHERE created_at < datetime('now', '-30 days') AND status IN ('done', 'failed')");
    let n = 0;
    const { rm } = await import('node:fs/promises');
    for (const o of old) {
      for (const root of Object.values(this.rootMap())) {
        const dir = path.join(root, TRASH_DIR, o.id);
        if (existsSync(dir)) {
          await rm(dir, { recursive: true, force: true }).catch(() => {});
          n++;
        }
      }
    }
    return n;
  }

  /* ------------------------------------------------------------ genres */

  private rules(): GenreRule[] {
    return this.ctx.db.all<{ from_name: string; to_name: string }>('SELECT from_name, to_name FROM genre_rules ORDER BY from_name').map((r) => ({ from: r.from_name, to: r.to_name }));
  }

  setRule(from: string, to: string | null): GenreRule[] {
    const f = from.trim();
    if (!f) throw badRequest('Which genre?');
    if (to === null) this.ctx.db.run('DELETE FROM genre_rules WHERE from_name = ?', f);
    else this.ctx.db.run('INSERT INTO genre_rules (from_name, to_name, created_at) VALUES (?, ?, ?) ON CONFLICT(from_name) DO UPDATE SET to_name = excluded.to_name', f, to.trim(), nowIso());
    return this.rules();
  }

  /** Apply the saved rules to a list of genres. */
  mapGenres(list: string[]): string[] {
    const rules = new Map(this.rules().map((r) => [genreKey(r.from), r.to]));
    const out: string[] = [];
    for (const g of splitGenres(list)) {
      const to = rules.get(genreKey(g));
      if (to === undefined) out.push(g);
      else if (to) out.push(...splitGenres([to]));
    }
    return dedupeGenres(out);
  }

  async genreOverview(): Promise<GenreOverview> {
    const [genres, albums] = await Promise.all([this.native.genres(), this.native.albums()]);
    const rows = genres
      .map((g) => ({ id: g.id, name: g.name, albums: g.albumCount ?? 0, songs: g.songCount ?? 0 }))
      .filter((g) => g.songs > 0 || g.albums > 0);
    const clusters = new Map<string, typeof rows>();
    for (const g of rows) {
      const k = genreKey(g.name);
      const list = clusters.get(k);
      if (list) list.push(g);
      else clusters.set(k, [g]);
    }
    const suggestions: GenreSuggestion[] = [];
    for (const list of clusters.values()) {
      if (list.length < 2) continue;
      list.sort((a, b) => b.songs - a.songs);
      suggestions.push({ names: list.map((g) => g.name), to: tidyGenre(list[0]!.name), songs: list.reduce((n, g) => n + g.songs, 0) });
    }
    // Lower-case-only spellings get a tidy suggestion too ("indie rock" → "Indie Rock").
    for (const g of rows) {
      const tidy = tidyGenre(g.name);
      if (tidy !== g.name && !suggestions.some((s) => s.names.includes(g.name))) suggestions.push({ names: [g.name], to: tidy, songs: g.songs });
    }
    suggestions.sort((a, b) => b.songs - a.songs);
    return {
      genres: rows.sort((a, b) => b.songs - a.songs),
      suggestions,
      rules: this.rules(),
      albumsWithoutGenre: albums.filter((a) => !a.missing && !(a.genre || a.genres?.length)).length,
    };
  }

  /** Rename, merge or remove genres everywhere. `to` = '' removes them. */
  async changeGenres(user: UserRow | null, from: string[], to: string, remember: boolean, opts: { auto?: boolean } = {}): Promise<LibOp> {
    await this.requireReady();
    const names = [...new Set(from.map((f) => f.trim()).filter(Boolean))];
    if (!names.length) throw badRequest('Pick at least one genre.');
    const target = to.trim();
    if (target && names.length === 1 && names[0] === target) throw badRequest('That is already the name.');
    const all = await this.native.genres();
    const keys = new Set(names.map(genreKey));
    const exact = new Set(names.map((n) => n.toLowerCase()));
    const ids = all.filter((g) => exact.has(g.name.toLowerCase()) || keys.has(genreKey(g.name))).map((g) => g.id);
    const songs = new Map<string, NnSong>();
    for (const id of ids) for (const s of await this.native.genreSongs(id)) songs.set(s.id, s);
    if (remember) for (const n of names) if (n !== target) this.setRule(n, target);
    const summary = target ? `Changed genre ${names.map((n) => `“${n}”`).join(', ')} to “${target}” on ${songs.size} songs` : `Removed genre ${names.map((n) => `“${n}”`).join(', ')} from ${songs.size} songs`;
    const op = this.startOp('genre', summary, user, !!opts.auto);
    const replace = (list: string[]) => {
      const out: string[] = [];
      let hit = false;
      for (const g of splitGenres(list)) {
        if (exact.has(g.toLowerCase()) || keys.has(genreKey(g))) {
          hit = true;
          if (target) out.push(target);
        } else out.push(g);
      }
      return hit ? dedupeGenres(out) : null;
    };
    void this.exclusive(() => this.retagSongs(op.id, [...songs.values()], (cur) => {
      const next = replace(cur.genres);
      return next ? { genres: next } : null;
    }));
    return op;
  }

  /** Set the genres of whole albums. */
  async setAlbumGenres(user: UserRow | null, albumIds: string[], genres: string[], opts: { auto?: boolean; summary?: string } = {}): Promise<LibOp> {
    await this.requireReady();
    const clean = dedupeGenres(genres.map(tidyGenre).filter(Boolean));
    const songs: NnSong[] = [];
    const names: string[] = [];
    for (const id of albumIds) {
      const a = await this.native.album(id);
      names.push(a.name);
      songs.push(...(await this.native.albumSongs(id)).filter((s) => !s.missing));
    }
    const summary = opts.summary ?? `Set genre ${clean.length ? clean.map((g) => `“${g}”`).join(', ') : '(none)'} on ${albumIds.length === 1 ? `“${names[0]}”` : `${albumIds.length} albums`}`;
    const op = this.startOp('genre', summary, user, !!opts.auto);
    void this.exclusive(() => this.retagSongs(op.id, songs, () => ({ genres: clean })));
    return op;
  }

  /** Apply the saved genre rules to an album's files (after a download lands). */
  async applyRulesToAlbum(albumId: string): Promise<void> {
    if (!this.rules().length || !this.ctx.settings.get('autoGenreRules')) return;
    const st = await this.status();
    if (!st.ready) return;
    const songs = (await this.native.albumSongs(albumId)).filter((s) => !s.missing);
    const changes = songs.filter((s) => {
      const cur = splitGenres(s.genres?.map((g) => g.name) ?? (s.genre ? [s.genre] : []));
      return JSON.stringify(this.mapGenres(cur)) !== JSON.stringify(dedupeGenres(cur));
    });
    if (!changes.length) return;
    const op = this.startOp('genre', `Applied your genre rules to “${songs[0]?.album ?? 'an album'}”`, null, true);
    await this.exclusive(() => this.retagSongs(op.id, changes, (cur) => ({ genres: this.mapGenres(cur.genres) })));
  }

  /* ------------------------------------------------------------ duplicate songs */

  /**
   * Songs that are in one library more than once: same title and main artist, lengths within
   * `seconds`. With `ignoreAlbum` false, only copies on albums of the same name count.
   */
  async findDuplicateSongs(opts: { seconds?: number; ignoreAlbum?: boolean } = {}): Promise<DupSongGroup[]> {
    await this.requireReady();
    const tolerance = Math.max(0, Math.min(30, opts.seconds ?? 3));
    const songs = (await this.native.allSongs()).filter((s) => !s.missing);
    const albumSize = new Map<string, number>();
    for (const s of songs) albumSize.set(s.albumId, (albumSize.get(s.albumId) ?? 0) + 1);
    const buckets = new Map<string, NnSong[]>();
    for (const s of songs) {
      const title = normText(s.title);
      if (!title) continue;
      const key = `${s.libraryId}|${normArtist(s.artist)}|${title}${opts.ignoreAlbum === false ? `|${normText(s.album)}` : ''}`;
      const list = buckets.get(key);
      if (list) list.push(s);
      else buckets.set(key, [s]);
    }
    const out: DupSongGroup[] = [];
    for (const [key, list] of buckets) {
      if (list.length < 2) continue;
      // Split by length: a live version or a remix of the same name isn't a duplicate.
      list.sort((a, b) => a.duration - b.duration);
      const runs: NnSong[][] = [];
      for (const s of list) {
        const run = runs[runs.length - 1];
        if (run && Math.abs(s.duration - run[0]!.duration) <= tolerance) run.push(s);
        else runs.push([s]);
      }
      runs.forEach((run, i) => {
        if (run.length < 2) return;
        const ranked = [...run].sort((a, b) => qualityScore(b) - qualityScore(a) || (albumSize.get(b.albumId) ?? 0) - (albumSize.get(a.albumId) ?? 0) || a.path.localeCompare(b.path));
        const first = ranked[0]!;
        out.push({
          key: `${key}|${i}`,
          libraryId: first.libraryId,
          libraryName: first.libraryName ?? '',
          title: first.title,
          artist: first.artist,
          copies: ranked.map((s) => ({ id: s.id, title: s.title, artist: s.artist, album: s.album, albumId: s.albumId, path: this.relPath(s), quality: fmtQuality(s), duration: s.duration, size: s.size, track: s.trackNumber })),
          keepId: first.id,
        });
      });
    }
    return out.sort((a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title));
  }

  /**
   * Remove extra copies: each goes to its library's trash (undoable for 30 days), and everyone's
   * stars, ratings and playlist spots move to the copy that stays. Never across libraries.
   */
  async removeDuplicateSongs(user: UserRow | null, groups: { keepId: string; removeIds: string[] }[]): Promise<LibOp> {
    await this.requireReady();
    const plan: { song: NnSong; keepId: string }[] = [];
    for (const g of groups) {
      const keep = await this.native.song(g.keepId).catch(() => null);
      if (!keep || keep.missing) throw badRequest('The copy to keep is gone; look for duplicates again.');
      for (const id of new Set(g.removeIds)) {
        if (id === g.keepId) continue;
        const s = await this.native.song(id).catch(() => null);
        if (!s || s.missing) continue;
        if (s.libraryId !== keep.libraryId) throw badRequest('Copies in different libraries are never merged.');
        plan.push({ song: s, keepId: keep.id });
      }
    }
    if (!plan.length) throw badRequest('Nothing to remove.');
    const op = this.startOp('merge', plan.length === 1 ? `Removed a duplicate of “${plan[0]!.song.title}”` : `Removed ${plan.length} duplicate songs`, user, false);
    void this.exclusive(async () => {
      const ids = plan.map((p) => p.song.id);
      const carries = await this.collectCarry(ids).catch(() => [] as Carry[]);
      const replacement = new Map(plan.map((p) => [p.song.id, p.keepId]));
      let seq = 0;
      const errors: string[] = [];
      const byLibrary = new Map<number, string[]>();
      for (const { song } of plan) {
        try {
          const root = this.roots.rootFor(song.libraryId);
          const from = this.abs(song);
          if (!root || !existsSync(from)) continue;
          const dest = await trashFile(from, root, op.id);
          this.journal(op.id, seq++, { action: 'trash', library_id: song.libraryId, from_path: from, to_path: dest, before: null, after: null, song_id: song.id });
          const lrc = sidecar(from);
          if (lrc) {
            const lrcDest = await trashFile(lrc, root, op.id);
            this.journal(op.id, seq++, { action: 'trash', library_id: song.libraryId, from_path: lrc, to_path: lrcDest, before: null, after: null, song_id: null });
          }
          await pruneEmpty(path.dirname(from), root);
          byLibrary.set(song.libraryId, [...(byLibrary.get(song.libraryId) ?? []), song.id]);
        } catch (err) {
          errors.push(`${song.title}: ${(err as Error).message}`);
        }
      }
      if (seq) {
        await this.scanAndWait();
        for (const [libraryId] of byLibrary) await this.applyCarry(carries, libraryId, new Map(), replacement).catch(() => null);
        await this.native.deleteMissing(ids).catch(() => {});
      }
      this.finishOp(op.id, errors.length && !seq ? 'failed' : 'done', { files: seq, errors: errors.slice(0, 20) });
      void this.ctx.library.sync().catch(() => {});
    });
    return op;
  }

  /* ------------------------------------------------------------ Get Info (edit any song's tags) */

  /** Each song's tags as they are in its file. */
  async readSongTags(ids: string[]): Promise<SongTags[]> {
    await this.requireReady();
    const out: SongTags[] = [];
    for (const id of ids) {
      const s = await this.native.song(id).catch(() => null);
      if (!s || s.missing) {
        out.push({ id, path: '', tags: null, error: 'Navidrome has no file for this song.' });
        continue;
      }
      const rel = this.relPath(s);
      try {
        out.push({ id, path: rel, tags: pickEditable(readTags(this.abs(s))), error: null });
      } catch (err) {
        out.push({ id, path: rel, tags: null, error: (err as Error).message });
      }
    }
    return out;
  }

  private async editTargets(edits: TagEdit[]): Promise<{ song: NnSong; patch: TagPatch }[]> {
    const out: { song: NnSong; patch: TagPatch }[] = [];
    const seen = new Set<string>();
    for (const e of edits) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      const song = await this.native.song(e.id).catch(() => null);
      if (song && !song.missing) out.push({ song, patch: cleanPatch(e.patch) });
      else out.push({ song: { id: e.id, missing: true } as NnSong, patch: {} });
    }
    return out;
  }

  /** What an edit would change, before anything is written. */
  async planTagEdit(edits: TagEdit[]): Promise<TagEditPlan> {
    await this.requireReady();
    const plan: TagEditPlan = { songs: [], unchanged: 0, problems: [] };
    for (const { song, patch } of await this.editTargets(edits)) {
      if (song.missing) {
        plan.problems.push(`${song.id}: Navidrome has no file for this song.`);
        continue;
      }
      try {
        const cur = readTags(this.abs(song));
        const d = diffPatch(cur, patch);
        const fields = Object.keys(d) as (keyof EditableTags)[];
        if (!fields.length) {
          plan.unchanged++;
          continue;
        }
        plan.songs.push({
          id: song.id,
          title: cur.title || song.title,
          path: this.relPath(song),
          changes: fields.map((f) => ({ field: f, before: cur[f], after: d[f] })),
        });
      } catch (err) {
        plan.problems.push(`${song.title}: ${(err as Error).message}`);
      }
    }
    return plan;
  }

  /** Write the edit (logged, undoable for 30 days), then have Navidrome rescan. */
  async editTags(user: UserRow | null, edits: TagEdit[], summary?: string): Promise<LibOp> {
    await this.requireReady();
    const targets = (await this.editTargets(edits)).filter((t) => !t.song.missing);
    if (!targets.length) throw badRequest('None of these songs have files Tidepool can reach.');
    const patches = new Map(targets.map((t) => [t.song.id, t.patch]));
    const first = targets[0]!.song;
    const text = summary?.trim().slice(0, 200) || (targets.length === 1 ? `Edited “${first.title}”` : `Edited ${targets.length} songs`);
    const op = this.startOp('retag', text, user, false);
    void this.exclusive(() => this.retagSongs(op.id, targets.map((t) => t.song), (_cur, s) => patches.get(s.id) ?? null));
    return op;
  }

  /** Rewrite tags in place (paths don't change, so Navidrome keeps every id), then rescan. */
  private async retagSongs(opId: string, songs: NnSong[], fn: (cur: TagSet, song: NnSong) => TagPatch | null): Promise<void> {
    let seq = 0;
    const errors: string[] = [];
    for (const s of songs) {
      try {
        const p = this.abs(s);
        if (!existsSync(p)) continue;
        const cur = readTags(p);
        const want = fn(cur, s);
        if (!want) continue;
        const d = diffPatch(cur, want);
        if (!Object.keys(d).length) continue;
        const before: TagPatch = {};
        for (const k of Object.keys(d) as (keyof TagSet)[]) (before as Record<string, unknown>)[k] = cur[k];
        this.journal(opId, seq++, { action: 'retag', library_id: s.libraryId, from_path: p, to_path: null, before: JSON.stringify(before), after: JSON.stringify(d), song_id: s.id });
        await writeTags(p, d);
      } catch (err) {
        errors.push(`${s.title}: ${(err as Error).message}`);
        if (errors.length > 20) break;
      }
    }
    if (seq) await this.scanAndWait();
    this.finishOp(opId, errors.length && !seq ? 'failed' : 'done', { files: seq, errors: errors.slice(0, 20) });
  }

  /** Albums with no genre at all, each with a suggestion. */
  async albumsWithoutGenre(limit = 60): Promise<AlbumGenreRow[]> {
    const albums = (await this.native.albums()).filter((a) => !a.missing);
    const byArtist = new Map<string, Map<string, number>>();
    for (const a of albums) {
      const gs = a.genres?.map((g) => g.name) ?? (a.genre ? [a.genre] : []);
      if (!gs.length) continue;
      const k = normArtist(a.albumArtist);
      const m = byArtist.get(k) ?? new Map<string, number>();
      for (const g of gs) m.set(g, (m.get(g) ?? 0) + 1);
      byArtist.set(k, m);
    }
    const bare = albums.filter((a) => !(a.genre || a.genres?.length)).slice(0, limit);
    const out: AlbumGenreRow[] = [];
    for (const a of bare) {
      let suggested: string[] = [];
      let from: string | null = null;
      const own = byArtist.get(normArtist(a.albumArtist));
      if (own?.size) {
        suggested = dedupeGenres([...own.entries()].sort((x, y) => y[1] - x[1]).map(([g]) => tidyGenre(g))).slice(0, 2);
        from = "the artist's other albums";
      } else {
        const tags = await this.suggestTags(a.albumArtist, a.name);
        if (tags.genres.length) {
          suggested = tags.genres;
          from = tags.from;
        }
      }
      out.push({ id: a.id, name: a.name, artist: a.albumArtist, year: a.maxYear || null, genres: [], coverId: `al-${a.id}`, suggested: this.mapGenres(suggested), suggestedFrom: from });
    }
    return out;
  }

  /** Suggest genres for one album (artist's other albums, then Last.fm, then MusicBrainz). */
  async suggestTags(artist: string, album: string): Promise<{ genres: string[]; from: string | null }> {
    const known = new Set((await this.native.genres().catch(() => [])).map((g) => genreKey(g.name)));
    const pick = (tags: { name: string; count: number }[]) => {
      const usable = tags.filter((t) => t.count > 0 && t.name.length <= 30 && !/\d{4}|seen live|favou?rite|albums? i own|female|male|vocalists?|american|british|usa|uk/i.test(t.name));
      // Prefer genres already in the library so suggestions don't invent new spellings.
      const inLib = usable.filter((t) => known.has(genreKey(t.name)));
      return dedupeGenres((inLib.length ? inLib : usable).slice(0, 2).map((t) => tidyGenre(t.name)));
    };
    if (this.lfm.configured) {
      const a = pick(await this.lfm.topTags(artist, album));
      if (a.length) return { genres: a, from: 'Last.fm' };
      const b = pick(await this.lfm.topTags(artist));
      if (b.length) return { genres: b, from: 'Last.fm (artist)' };
    }
    try {
      const q = `releasegroup:"${album.replace(/"/g, '')}" AND artist:"${artist.replace(/"/g, '')}"`;
      const r = await httpJson<{ 'release-groups'?: { score?: number; tags?: { name: string; count: number }[]; genres?: { name: string; count: number }[] }[] }>(
        `https://musicbrainz.org/ws/2/release-group?fmt=json&limit=3&query=${encodeURIComponent(q)}`,
        { service: 'musicbrainz', timeoutMs: 10_000 },
      );
      const best = (r['release-groups'] ?? []).find((g) => (g.score ?? 0) >= 90);
      const tags = best?.genres?.length ? best.genres : (best?.tags ?? []);
      const g = pick(tags.sort((x, y) => y.count - x.count));
      if (g.length) return { genres: g, from: 'MusicBrainz' };
    } catch {
      /* offline or rate limited */
    }
    return { genres: [], from: null };
  }

  /* ------------------------------------------------------------ after downloads */

  /** Called when a download lands: merge any album it split from, and apply genre rules. */
  async afterDownload(artist: string, album: string): Promise<void> {
    if (!this.native.configured) return;
    const st = await this.status().catch(() => null);
    if (!st?.ready) return;
    const key = `${normArtist(artist)}|${normText(album)}`;
    if (this.ctx.settings.get('autoMergeAlbums')) {
      const groups = (await this.findDuplicates().catch(() => [])).filter((g) => g.confidence === 'same' && g.key.split('|').slice(1, 3).join('|') === key);
      for (const g of groups) {
        await this.merge(null, g.albums.map((a) => a.id), g.targetId, { auto: true }).catch((err) => this.ctx.log.warn({ err }, 'auto-merge failed'));
        await this.busy;
      }
    }
    const albums = (await this.native.albums().catch(() => [])).filter((a) => `${normArtist(a.albumArtist)}|${normText(a.name)}` === key);
    for (const a of albums) {
      await this.applyRulesToAlbum(a.id).catch(() => {});
      await this.lyrics.fillAlbum(a.id).catch(() => {});
    }
  }

  /** Read an album's first file (used by the upgrade check for real bit depth). */
  async albumQuality(albumId: string): Promise<{ score: number; label: string } | null> {
    const songs = await this.native.albumSongs(albumId).catch(() => []);
    if (!songs.length) return null;
    const worst = songs.reduce((w, s) => (qualityScore(s) < qualityScore(w) ? s : w));
    return { score: qualityScore(worst), label: fmtQuality(worst) };
  }

  /** For tests: the journal rows of an operation. */
  journalRows(opId: string): OpFileRow[] {
    return this.ctx.db.all<OpFileRow>('SELECT * FROM lib_op_files WHERE op_id = ? ORDER BY seq', opId);
  }

  async waitIdle(): Promise<void> {
    await this.busy;
  }
}

interface InternalStep {
  kind: 'retag' | 'move' | 'trash';
  songId: string;
  libraryId: number;
  from: string;
  to?: string;
  patch?: TagPatch;
  /** For a trash: the song id that stays instead. For a move: the song id this one replaces. */
  replacementOf: string | null;
}

interface InternalPlan {
  libraryId: number;
  targetAlbumId: string;
  steps: InternalStep[];
  sourceDirs: string[];
}
