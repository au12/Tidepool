import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { readdir, rm, rmdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type {
  GenreIdeas,
  MbMatches,
  MbPlan,
  MbRelease,
  MbTrack,
  AlbumGenreRow,
  AlbumIdentity,
  LibOpFile,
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
import { normArtist, normText, similarity } from '../../lib/normalize.js';
import { NavidromeNative, type NnAlbum, type NnSong } from '../../integrations/ndnative.js';
import { LastFmClient } from '../../integrations/scrobbles.js';
import { httpJson } from '../../lib/http.js';
import type { UserRow } from '../../security/sessions.js';
import { CompletionService } from './completion.js';
import { LyricsFiller } from './lyrics.js';
import { MusicBrainzClient } from './musicbrainz.js';
import { EXTRA_FIELDS, MediaRoots, beforeOf, diffPatch, emptyPatch, isSystemPath, moveFile, pruneEmpty, qualityScore, rawKeyField, readRaw, readTags, trashFile, writeTags, type RawFields, type TagPatch, type TagSet, TRASH_DIR } from './files.js';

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
  batch_id?: string | null;
  undoes?: string | null;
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
  readonly mb = new MusicBrainzClient();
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
      trashDays: this.ctx.settings.get('libTrashDays'),
    };
    if (!this.native.configured) return { ...base, message: 'Set the Navidrome service account (a Navidrome admin) in Admin, Settings first.' };
    let libs;
    try {
      libs = await this.native.libraries();
    } catch (err) {
      return { ...base, message: (err as Error).message };
    }
    const map = this.rootMap();
    const candidates = await this.roots.candidates();
    let changed = false;
    const folders: LibFolder[] = [];
    const unmapped = libs.filter((l) => !map[String(l.id)] || !existsSync(map[String(l.id)]!));
    let found = new Map<number, string>();
    if (candidates.length && unmapped.length) {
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
      const writable = folder ? await this.roots.writable(folder) : null;
      folders.push({ libraryId: l.id, name: l.name, navidromePath: l.path, folder, detected, songs: l.totalSongs ?? 0, writable });
    }
    if (changed) this.ctx.settings.set({ libraryFolders: JSON.stringify(map) });
    const ready = folders.length > 0 && folders.every((f) => f.folder && f.writable);
    let message: string | null = null;
    if (!mounted && !candidates.length) message = 'Tidepool can’t see your music files yet. Add each library’s music folder to the Tidepool container (for example host /mnt/user/Media/Music → container /adam-music), then pick it below.';
    else if (folders.some((f) => f.folder && !f.writable)) message = `Tidepool can read ${folders.filter((f) => f.folder && !f.writable).map((f) => f.folder).join(', ')} but can’t write there. Make the container path Read/Write, and check the folder belongs to the user Tidepool runs as (PUID/PGID).`;
    else if (!ready) message = 'Pick the folder for each library below.';
    return { ...base, mounted: mounted || candidates.length > 0, ready, message, folders, candidates };
  }

  /** How many of a library's songs Tidepool finds in a folder (to check a path before saving it). */
  async checkFolder(libraryId: number, folder: string): Promise<{ folder: string; exists: boolean; writable: boolean; found: number; checked: number; examples: string[] }> {
    const abs = path.resolve(folder.trim());
    if (!path.isAbsolute(folder.trim()) || isSystemPath(abs)) throw badRequest('Pick a music folder inside the container, like /adam-music.');
    const exists = existsSync(abs);
    const samples = (await this.native.allSongsSample(libraryId).catch(() => [])).map((s) => this.relPath(s));
    const found = exists ? await this.roots.hits(samples, abs) : 0;
    return { folder: abs, exists, writable: exists ? await this.roots.writable(abs) : false, found, checked: samples.length, examples: samples.slice(0, 3) };
  }

  async setFolder(libraryId: number, folder: string | null): Promise<LibToolsStatus> {
    const map = this.rootMap();
    if (folder) {
      const check = await this.checkFolder(libraryId, folder);
      if (!check.exists) throw badRequest(`${check.folder} doesn’t exist inside the Tidepool container. Add it as a path in the container settings first.`);
      if (check.checked > 0 && check.found === 0) throw badRequest(`None of this library’s songs are in ${check.folder} (looked for ${check.examples[0] ?? 'its songs'}). Check that it’s the same folder Navidrome reads.`);
      const taken = Object.entries(map).find(([id, f]) => id !== String(libraryId) && path.resolve(f) === check.folder);
      if (taken) throw badRequest('That folder is already linked to another library.');
      map[String(libraryId)] = check.folder;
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
      songCount: songs?.length ?? a.songCount,
      year: a.maxYear || null,
      quality: best ? fmtQuality(best) : '',
      folder,
      coverId: `al-${a.id}`,
      identity: songs?.length ? this.identity(songs) : null,
    };
  }

  /** The tags that decide album grouping, from the first readable file of an album. */
  private identity(songs: NnSong[]): AlbumIdentity | null {
    for (const s of songs.slice(0, 3)) {
      try {
        const p = this.abs(s);
        if (!existsSync(p)) continue;
        const t = readTags(p);
        return { albumArtist: t.albumArtists.join(', '), mbAlbumId: t.mbAlbumId, releaseDate: effectiveReleaseDate(t, p), originalDate: t.originalDate, albumVersion: t.albumVersion };
      } catch {
        /* try the next song */
      }
    }
    return null;
  }

  /** Albums Navidrome lists more than once in the same library, with the reason for each split. */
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
      const withSongs = await Promise.all(list.map(async (a) => ({ a, songs: (await this.native.albumSongs(a.id).catch(() => [] as NnSong[])).filter((s) => !s.missing) })));
      const cards = withSongs.map((x) => this.albumCard(x.a, x.songs.length ? x.songs : undefined));
      const target = pickTarget(cards);
      const names = new Set(list.map((a) => a.name.trim().toLowerCase()));
      const sorted = [target, ...cards.filter((c) => c !== target).sort((x, y) => y.songCount - x.songCount)];
      const include = sorted.filter((c) => c.name.trim().toLowerCase() === target.name.trim().toLowerCase()).map((c) => c.id);
      out.push({
        key: gkey,
        libraryId: list[0]!.libraryId,
        libraryName: libName.get(list[0]!.libraryId) ?? '',
        name: target.name,
        artist: target.artist,
        confidence: names.size === 1 ? 'same' : 'edition',
        albums: sorted,
        targetId: target.id,
        reasons: splitReasons(sorted),
        include,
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
        out.push({ key: gkey, libraryId: a.libraryId, libraryName: libName.get(a.libraryId) ?? '', name: a.name, artist: a.albumArtist, confidence: 'same', albums: [this.albumCard(a, songs)], targetId: a.id, reasons: ['Some songs are on this album twice.'], include: [a.id] });
      }
    } catch (err) {
      this.ctx.log.debug({ err }, 'could not check albums for duplicate songs');
    }
    return out.sort((a, b) => (a.confidence === b.confidence ? a.artist.localeCompare(b.artist) || a.name.localeCompare(b.name) : a.confidence === 'same' ? -1 : 1));
  }

  /** Other albums by the same album artist in the same library, likely matches first (album page: Merge with…). */
  async mergeCandidates(albumId: string): Promise<DupAlbum[]> {
    const album = await this.native.album(albumId);
    const artist = normArtist(album.albumArtist);
    const name = normText(album.name);
    const all = (await this.native.albums()).filter((a) => !a.missing && a.id !== album.id && a.libraryId === album.libraryId && normArtist(a.albumArtist) === artist);
    const scored = all.map((a) => ({ a, s: normText(a.name) === name ? 2 : similarity(normText(a.name), name) }));
    scored.sort((x, y) => y.s - x.s || x.a.name.localeCompare(y.a.name));
    return Promise.all(
      scored.map(async ({ a }, i) => {
        // Read tags only for the likely matches; the rest just need a card.
        const songs = i < 8 ? (await this.native.albumSongs(a.id).catch(() => [] as NnSong[])).filter((s) => !s.missing) : undefined;
        return this.albumCard(a, songs?.length ? songs : undefined);
      }),
    );
  }

  dismiss(key: string, dismissed: boolean): void {
    if (dismissed) this.ctx.db.run('INSERT OR IGNORE INTO lib_dismissed (key, created_at) VALUES (?, ?)', key, nowIso());
    else this.ctx.db.run('DELETE FROM lib_dismissed WHERE key = ?', key);
  }

  /**
   * The album-wide tags every merged song takes on, read from the album to keep: everything
   * Navidrome uses to group songs into one album (name, album artist, MusicBrainz release, version,
   * dates), plus genre, label and counts, so the result is one consistent album.
   */
  private albumPatch(t: TagSet, targetPath: string, songPath: string): TagPatch {
    const patch: TagPatch = {
      album: t.album,
      albumArtists: t.albumArtists,
      genres: t.genres,
      trackCount: t.trackCount,
      discCount: t.discCount,
      mbAlbumId: t.mbAlbumId,
      mbReleaseGroupId: t.mbReleaseGroupId,
      mbAlbumArtistId: t.mbAlbumArtistId,
      mbReleaseType: t.mbReleaseType,
      label: t.label,
      catalogNumber: t.catalogNumber,
      albumVersion: t.albumVersion,
      originalDate: t.originalDate,
      recordingDate: t.recordingDate,
      releaseDate: t.releaseDate,
    };
    // MP4 files have one date atom, read as the release date: carry dates across formats by meaning.
    const targetMp4 = isMp4(targetPath);
    const songMp4 = isMp4(songPath);
    if (targetMp4 && !songMp4) {
      patch.recordingDate = t.releaseDate;
      patch.releaseDate = '';
    } else if (!targetMp4 && songMp4) {
      patch.releaseDate = effectiveReleaseDate(t, targetPath) || t.recordingDate;
      delete patch.recordingDate;
    } else if (songMp4) delete patch.recordingDate;
    return patch;
  }

  private sameSong(a: NnSong, b: NnSong): boolean {
    const ta = normText(a.title);
    const tb = normText(b.title);
    if (!ta || ta !== tb) return false;
    if (a.trackNumber && b.trackNumber && (a.discNumber || 1) === (b.discNumber || 1) && a.trackNumber === b.trackNumber) return true;
    return Math.abs((a.duration || 0) - (b.duration || 0)) <= 3;
  }

  /** Work out, without touching anything, what merging these albums into `targetId` would do. */
  async planMerge(albumIds: string[], targetId?: string, opts: { moveFiles?: boolean } = {}): Promise<MergePlan & { internal: InternalPlan }> {
    const moveFiles = opts.moveFiles !== false;
    const ids = [...new Set(albumIds)];
    if (!ids.length) throw badRequest('Pick an album.');
    const loaded = await Promise.all(ids.map(async (id) => ({ album: await this.native.album(id), songs: (await this.native.albumSongs(id)).filter((s) => !s.missing) })));
    const libs = new Set(loaded.map((l) => l.album.libraryId));
    if (libs.size > 1) throw badRequest("These albums are in different libraries. Tidepool keeps each person's library separate, so it won't merge them.");
    const cards = loaded.map((l) => ({ l, card: this.albumCard(l.album, l.songs.length ? l.songs : undefined) }));
    const target = loaded.find((l) => l.album.id === (targetId ?? '')) ?? cards.find((c) => c.card === pickTarget(cards.map((x) => x.card)))!.l;
    if (!target.songs.length) throw badRequest('The album to keep has no songs Navidrome can find. Run a scan first.');
    const sources = loaded.filter((l) => l !== target);
    const targetFile = target.songs.map((s) => this.abs(s)).find((p) => existsSync(p));
    if (!targetFile) throw conflict(`Tidepool can't find the files of “${target.album.name}”. Check the library folders on the Setup tab.`);
    const targetTags = readTags(targetFile);
    const patchFor = (p: string) => this.albumPatch(targetTags, targetFile, p);
    const root = this.roots.rootFor(target.album.libraryId)!;
    const actions: MergeAction[] = [];
    const steps: InternalStep[] = [];
    const warnings: string[] = [];
    // The merged album lives in one folder named simply after the album ("Random Access Memories",
    // not "Random Access Memories [5RA0e1]"), beside the folder it's in now. Disc folders stay.
    const targetAlbumDir = albumFolderOf(path.dirname(targetFile));
    let albumDir = targetAlbumDir;
    if (moveFiles) {
      const wanted = path.join(path.dirname(targetAlbumDir), folderName(targetTags.album || target.album.name));
      const ours = new Set([targetAlbumDir, ...sources.flatMap((x) => x.songs.map((s) => albumFolderOf(path.dirname(this.abs(s)))))]);
      if (wanted !== targetAlbumDir && path.dirname(wanted).startsWith(root)) {
        if (!existsSync(wanted) || ours.has(wanted)) albumDir = wanted;
        else warnings.push(`A different folder called “${path.basename(wanted)}” already exists, so the album stays in “${path.basename(targetAlbumDir)}”.`);
      }
    }
    const relocate = (p: string) => path.join(albumDir, path.relative(targetAlbumDir, p));
    // Songs go to the folder of the target song on the same disc, else the target's main folder.
    const folderFor = (disc: number) => {
      const s = target.songs.find((x) => (x.discNumber || 1) === (disc || 1)) ?? target.songs[0]!;
      return relocate(path.dirname(this.abs(s)));
    };
    if (albumDir !== targetAlbumDir) {
      // The album to keep moves into the simply-named folder too, with its artwork and lyrics.
      for (const t of target.songs) {
        const p = this.abs(t);
        if (existsSync(p)) steps.push({ kind: 'move', songId: t.id, libraryId: t.libraryId, from: p, to: relocate(p), replacementOf: null });
      }
      for (const dir of new Set(target.songs.map((t) => path.dirname(this.abs(t))).concat(targetAlbumDir))) {
        let entries: string[] = [];
        try {
          entries = readdirSync(dir);
        } catch {
          /* gone */
        }
        for (const e of entries.filter((x) => ARTWORK.test(x))) {
          const to = path.join(relocate(dir), e);
          if (!existsSync(to)) steps.push({ kind: 'move', songId: '', libraryId: target.album.libraryId, from: path.join(dir, e), to, replacementOf: null });
        }
      }
      actions.push({ kind: 'move', songId: '', title: `Folder: “${path.basename(albumDir)}”`, fromAlbum: target.album.name, note: `The album's files move from “${path.relative(root, targetAlbumDir)}” into “${path.relative(root, albumDir)}”.`, from: path.relative(root, targetAlbumDir), to: path.relative(root, albumDir) });
    }
    const claimed = new Set<string>();
    const retagged = new Set<string>();
    const before = new Map<string, TagSet>(); // song path → tags now (for the field summary)
    const readCached = (p: string) => {
      let t = before.get(p);
      if (!t) before.set(p, (t = readTags(p)));
      return t;
    };
    for (const src of sources) {
      for (const s of src.songs) {
        const from = this.abs(s);
        if (!existsSync(from)) {
          warnings.push(`“${s.title}” is listed by Navidrome but its file isn't there; it will be skipped.`);
          continue;
        }
        readCached(from);
        const match = target.songs.find((t) => !claimed.has(t.id) && this.sameSong(s, t));
        if (match) {
          claimed.add(match.id);
          const keepSource = qualityScore(s) > qualityScore(match);
          if (keepSource) {
            const matchPath = this.abs(match);
            const to = moveFiles ? relocate(path.join(path.dirname(matchPath), path.basename(matchPath, path.extname(matchPath)) + path.extname(from))) : from;
            actions.push({ kind: 'replace', songId: s.id, title: s.title, fromAlbum: src.album.name, note: `Better quality (${fmtQuality(s)} instead of ${fmtQuality(match)}): replaces the copy on the album, which goes to the trash.`, from: this.relPath(s), to: path.relative(root, to) });
            dropMove(steps, match.id);
            steps.push({ kind: 'trash', songId: match.id, libraryId: match.libraryId, from: matchPath, replacementOf: null });
            steps.push({ kind: 'retag', songId: s.id, libraryId: s.libraryId, from, patch: { ...patchFor(from), track: match.trackNumber || s.trackNumber, disc: match.discNumber || s.discNumber }, replacementOf: null });
            if (path.resolve(to) !== path.resolve(from)) steps.push({ kind: 'move', songId: s.id, libraryId: s.libraryId, from, to, replacementOf: match.id });
            retagged.add(s.id);
          } else {
            actions.push({ kind: 'remove-duplicate', songId: s.id, title: s.title, fromAlbum: src.album.name, note: `Already on the album${qualityScore(match) > qualityScore(s) ? ` in better quality (${fmtQuality(match)})` : ''}. This copy goes to the trash.`, from: this.relPath(s), to: null });
            steps.push({ kind: 'trash', songId: s.id, libraryId: s.libraryId, from, replacementOf: match.id });
          }
        } else {
          const to = moveFiles ? path.join(folderFor(s.discNumber), path.basename(from)) : from;
          const moving = path.resolve(to) !== path.resolve(from);
          actions.push({ kind: 'move', songId: s.id, title: s.title, fromAlbum: src.album.name, note: moving ? 'Joins the album and moves into its folder.' : 'Joins the album (the file stays where it is).', from: this.relPath(s), to: moving ? path.relative(root, to) : null });
          steps.push({ kind: 'retag', songId: s.id, libraryId: s.libraryId, from, patch: patchFor(from), replacementOf: null });
          if (moving) steps.push({ kind: 'move', songId: s.id, libraryId: s.libraryId, from, to, replacementOf: null });
          retagged.add(s.id);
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
        dropMove(steps, extra.id);
        steps.push({ kind: 'trash', songId: extra.id, libraryId: extra.libraryId, from: p, replacementOf: keep.id });
      }
    }
    if (!sources.length && !actions.length) throw badRequest('This album has no duplicate songs.');
    // The target's own songs get the same album tags, so stragglers inside it stop splitting off too.
    for (const t of target.songs) {
      if (steps.some((x) => x.kind === 'trash' && x.songId === t.id)) continue;
      const p = this.abs(t);
      if (!existsSync(p)) continue;
      const d = diffPatch(readCached(p), patchFor(p));
      if (!emptyPatch(d)) {
        steps.push({ kind: 'retag', songId: t.id, libraryId: t.libraryId, from: p, patch: d, replacementOf: null });
        retagged.add(t.id);
      }
    }
    // What differs today across the songs, and the single value each field gets.
    const fields: MergePlan['fields'] = [];
    const tagsNow = [...before.values()];
    for (const [field, label] of FIELD_LABELS) {
      const to = field === 'albumArtists' || field === 'genres' ? (targetTags[field] as string[]).join(', ') : String(targetTags[field] ?? '');
      const values = [...new Set(tagsNow.map((t) => (Array.isArray(t[field]) ? (t[field] as string[]).join(', ') : String(t[field] ?? ''))))];
      if (values.length > 1 || (values.length === 1 && values[0] !== to)) fields.push({ label, values: values.map((v) => v || '(empty)'), to: to || '(empty)' });
    }
    const card = (l: (typeof loaded)[number]) => ({ ...this.albumCard(l.album, l.songs), songCount: l.songs.length });
    const removed = steps.filter((x) => x.kind === 'trash').length;
    return {
      key: ids.slice().sort().join(','),
      target: card(target),
      sources: sources.map(card),
      tags: { album: targetTags.album, albumArtist: targetTags.albumArtists.join(', '), year: targetTags.year || null, genres: targetTags.genres },
      fields,
      actions,
      warnings,
      moveFiles,
      retagged: retagged.size,
      songsAfter: target.songs.length + sources.reduce((n, s) => n + s.songs.length, 0) - removed,
      internal: { libraryId: target.album.libraryId, targetAlbumId: target.album.id, steps: orderSteps(steps), sourceDirs: [...sources.flatMap((s) => s.songs.map((x) => path.dirname(this.abs(x)))), ...(albumDir !== targetAlbumDir ? target.songs.map((t) => path.dirname(this.abs(t))) : [])] },
    };
  }

  /** Merge albums into one. Runs in the background; returns the journal entry. */
  async merge(user: UserRow | null, albumIds: string[], targetId?: string, opts: { auto?: boolean; moveFiles?: boolean; batchId?: string } = {}): Promise<LibOp> {
    await this.requireReady();
    const plan = await this.planMerge(albumIds, targetId, { moveFiles: opts.moveFiles });
    if (!plan.internal.steps.length) throw badRequest('Nothing to change: these albums already match.');
    const summary = plan.sources.length
      ? plan.sources.every((s) => s.name.toLowerCase() === plan.target.name.toLowerCase())
        ? `Joined ${plan.sources.length + 1} copies of “${plan.target.name}” by ${plan.target.artist} into one album`
        : `Merged ${plan.sources.map((s) => `“${s.name}”`).join(', ')} into “${plan.target.name}” by ${plan.target.artist}`
      : `Removed duplicate songs from “${plan.target.name}” by ${plan.target.artist}`;
    const op = this.startOp('merge', summary, user, !!opts.auto, opts.batchId);
    void this.exclusive(() => this.runMerge(op.id, plan)).catch(() => {});
    return op;
  }

  /** "Fix all": every listed merge, one after another, as one batch that can be undone together. */
  async mergeMany(user: UserRow | null, groups: { albumIds: string[]; targetId?: string }[], opts: { moveFiles?: boolean } = {}): Promise<{ batchId: string; ops: LibOp[]; errors: string[] }> {
    await this.requireReady();
    const batchId = randomUUID();
    const ops: LibOp[] = [];
    const errors: string[] = [];
    for (const g of groups) {
      try {
        ops.push(await this.merge(user, g.albumIds, g.targetId, { moveFiles: opts.moveFiles, batchId }));
      } catch (err) {
        errors.push((err as Error).message);
      }
    }
    return { batchId, ops, errors };
  }

  private startOp(kind: LibOp['kind'], summary: string, user: UserRow | null, auto: boolean, batchId?: string, undoes?: string): LibOp {
    const id = randomUUID();
    this.ctx.db.run(
      'INSERT INTO lib_ops (id, kind, summary, status, user_id, auto, created_at, batch_id, undoes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, kind, summary, 'running', user?.id ?? null, auto ? 1 : 0, nowIso(), batchId ?? null, undoes ?? null,
    );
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

  /** Rewrite one file's tags, journaled first so a crash mid-write can still be undone. Returns false when nothing changed. */
  private async retagJournaled(opId: string, seq: number, libraryId: number, abs: string, want: TagPatch, songId: string | null): Promise<boolean> {
    const cur = readTags(abs);
    const d = diffPatch(cur, want);
    if (emptyPatch(d)) return false;
    const before = beforeOf(abs, cur, d);
    this.journal(opId, seq, { action: 'retag', library_id: libraryId, from_path: abs, to_path: null, before: JSON.stringify(before), after: JSON.stringify(d), song_id: songId });
    await writeTags(abs, d);
    return true;
  }

  /**
   * Remove a folder a merge emptied. Leftover artwork (folder.jpg…) goes to the trash, journaled,
   * so undo brings it back; a folder with anything else in it is left alone.
   */
  private async tidyFolder(opId: string, seqRef: { n: number }, libraryId: number, dir: string, root: string): Promise<void> {
    let cur = dir;
    while (cur.startsWith(root) && cur !== root) {
      let entries: string[];
      try {
        entries = await readdir(cur);
      } catch {
        return;
      }
      const art = entries.filter((e) => ARTWORK.test(e));
      const junk = entries.filter((e) => JUNK.test(e));
      if (entries.length !== art.length + junk.length) return;
      for (const e of art) {
        const from = path.join(cur, e);
        const dest = await trashFile(from, root, opId);
        this.journal(opId, seqRef.n++, { action: 'trash', library_id: libraryId, from_path: from, to_path: dest, before: null, after: null, song_id: null });
      }
      for (const e of junk) await rm(path.join(cur, e), { force: true }).catch(() => {});
      await rmdir(cur).catch(() => {});
      cur = path.dirname(cur);
    }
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
    const seq = { n: 0 };
    const errors: string[] = [];
    try {
      for (const st of steps) {
        if (st.kind === 'retag') {
          if (await this.retagJournaled(opId, seq.n, st.libraryId, st.from, st.patch!, st.songId)) seq.n++;
        } else if (st.kind === 'move') {
          if (path.resolve(st.from) === path.resolve(st.to!)) continue;
          const dest = await moveFile(st.from, st.to!);
          this.journal(opId, seq.n++, { action: 'move', library_id: st.libraryId, from_path: st.from, to_path: dest, before: null, after: null, song_id: st.songId || null });
          if (!st.songId) continue; // artwork
          finalPath.set(st.songId, dest);
          if (st.replacementOf) replacement.set(st.replacementOf, st.songId);
          // Lyrics files travel with their song.
          const lrc = sidecar(st.from);
          if (lrc) {
            const lrcDest = await moveFile(lrc, sidecarPath(dest));
            this.journal(opId, seq.n++, { action: 'move', library_id: st.libraryId, from_path: lrc, to_path: lrcDest, before: null, after: null, song_id: null });
          }
        } else {
          const dest = await trashFile(st.from, root, opId);
          this.journal(opId, seq.n++, { action: 'trash', library_id: st.libraryId, from_path: st.from, to_path: dest, before: null, after: null, song_id: st.songId });
          if (st.replacementOf) replacement.set(st.songId, st.replacementOf);
          const lrc = sidecar(st.from);
          if (lrc) {
            const lrcDest = await trashFile(lrc, root, opId);
            this.journal(opId, seq.n++, { action: 'trash', library_id: st.libraryId, from_path: lrc, to_path: lrcDest, before: null, after: null, song_id: null });
          }
        }
      }
      for (const d of new Set(plan.internal.sourceDirs)) await this.tidyFolder(opId, seq, libraryId, d, root);
    } catch (err) {
      errors.push((err as Error).message);
      this.ctx.log.error({ err, opId }, 'merge failed part-way; undoing what was done');
      await this.revertFiles(opId, null).catch((e) => errors.push(`Undo also failed: ${(e as Error).message}`));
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
    this.finishOp(opId, 'done', { files: seq.n, carried, warnings: plan.warnings });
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
          const full = await this.ctx.navidrome.playlist(creds, p.id).catch((err: unknown) => {
            this.ctx.log.warn({ err, playlist: p.name }, 'could not read a playlist before moving songs');
            return null;
          });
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
    let warnings: string[] = [];
    try {
      const d = r.detail ? (JSON.parse(r.detail) as { errors?: string[]; warnings?: string[] }) : null;
      error = d?.errors?.join(' ') || null;
      warnings = d?.warnings ?? [];
    } catch {
      /* ignore */
    }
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
      // Tag changes are journaled with their old values, and removed files stay in the trash until
      // you empty it, so any finished change can be undone, however old (and an undo redone).
      canUndo: r.status === 'done' && r.files > 0,
      batchId: r.batch_id ?? null,
      undoes: r.undoes ?? null,
      warnings,
    };
  }

  ops(limit = 200): LibOp[] {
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

  /** Every file a change touched, with each tag before and after (History → Details). */
  opFiles(id: string): LibOpFile[] {
    this.getOp(id);
    return this.ctx.db.all<OpFileRow>('SELECT * FROM lib_op_files WHERE op_id = ? ORDER BY seq', id).map((r) => {
      const root = this.roots.rootFor(r.library_id);
      const rel = (p: string | null) => (p && root ? path.relative(root, p) : p);
      const before = parseJsonSafe<Record<string, unknown>>(r.before, {});
      const after = parseJsonSafe<Record<string, unknown>>(r.after, {});
      const changes = Object.keys(after)
        .filter((k) => k !== 'raw')
        .map((k) => ({ field: FIELD_NAMES[k] ?? k, before: k in before ? before[k] : rawSummary(before.raw as RawFields | undefined), after: after[k] }));
      return { action: r.action, path: rel(r.from_path) ?? '', to: r.action === 'retag' ? null : rel(r.to_path), changes };
    });
  }

  /**
   * Put files back exactly as they were before an operation, newest step first. With `intoOp`,
   * each step taken is journaled into that operation, so the undo can itself be undone (redo).
   * A tag that changed again since (by hand, another app, a later fix) is left alone and reported.
   */
  private async revertFiles(opId: string, intoOp: string | null): Promise<{ moved: Map<string, string>; libraryId: number | null; warnings: string[] }> {
    const rows = this.ctx.db.all<OpFileRow>('SELECT * FROM lib_op_files WHERE op_id = ? ORDER BY seq DESC', opId);
    const moved = new Map<string, string>();
    const warnings: string[] = [];
    let libraryId: number | null = null;
    let seq = 0;
    for (const r of rows) {
      libraryId = r.library_id;
      if (r.action === 'retag') {
        if (!existsSync(r.from_path)) {
          warnings.push(`${path.basename(r.from_path)} is gone, so its tags couldn't be put back.`);
          continue;
        }
        const before = parseJsonSafe<TagPatch>(r.before, {});
        const after = parseJsonSafe<TagPatch>(r.after, {});
        const cur = readTags(r.from_path);
        const restore: TagPatch = {};
        const skipped: string[] = [];
        for (const k of Object.keys(after) as (keyof TagSet | 'raw')[]) {
          if (k === 'raw') continue;
          const changedSince = JSON.stringify(cur[k]) !== JSON.stringify(after[k]);
          if (changedSince) {
            skipped.push(FIELD_NAMES[k] ?? k);
            continue;
          }
          if (k in before) (restore as Record<string, unknown>)[k] = before[k as keyof TagPatch];
        }
        if (before.raw) {
          const keep: RawFields = {};
          const skippedExtras = new Set(Object.keys(after).filter((k) => skipped.includes(FIELD_NAMES[k] ?? k)));
          for (const [key, vals] of Object.entries(before.raw)) {
            const field = rawKeyField(key);
            if (field && skippedExtras.has(field)) continue;
            keep[key] = vals;
          }
          if (Object.keys(keep).length) restore.raw = keep;
        }
        if (skipped.length) warnings.push(`${path.basename(r.from_path)}: ${skipped.join(', ')} changed since, so ${skipped.length === 1 ? 'it was' : 'they were'} left as ${skipped.length === 1 ? 'it is' : 'they are'}.`);
        if (emptyPatch(restore)) continue;
        let journaled = -1;
        if (intoOp) {
          const undoBefore = beforeOf(r.from_path, cur, restore);
          // Redo needs the values this undo replaces, every raw spelling included.
          const extras = Object.keys(after).filter((k) => (EXTRA_FIELDS as string[]).includes(k) && !skipped.includes(FIELD_NAMES[k] ?? k));
          if (extras.length) undoBefore.raw = { ...readRaw(r.from_path, extras), ...(undoBefore.raw ?? {}) };
          const undoAfter: TagPatch = { ...restore };
          delete undoAfter.raw;
          journaled = seq++;
          this.journal(intoOp, journaled, { action: 'retag', library_id: r.library_id, from_path: r.from_path, to_path: null, before: JSON.stringify(undoBefore), after: JSON.stringify(undoAfter), song_id: r.song_id });
          await writeTags(r.from_path, restore);
          // Record what the date/version tags read as now, so a redo can check nothing changed since.
          if (extras.length) {
            const now = readTags(r.from_path);
            for (const k of extras) (undoAfter as Record<string, unknown>)[k] = now[k as keyof TagSet];
            this.ctx.db.run('UPDATE lib_op_files SET after = ? WHERE op_id = ? AND seq = ?', JSON.stringify(undoAfter), intoOp, journaled);
          }
          continue;
        }
        await writeTags(r.from_path, restore);
      } else if (r.to_path && existsSync(r.to_path)) {
        if (existsSync(r.from_path)) warnings.push(`Something new is at ${path.basename(r.from_path)}, so the file went back next to it with a number added.`);
        const back = await moveFile(r.to_path, r.from_path);
        if (intoOp) this.journal(intoOp, seq++, { action: 'move', library_id: r.library_id, from_path: r.to_path, to_path: back, before: null, after: null, song_id: r.song_id });
        if (r.song_id) moved.set(r.song_id, back);
        const root = this.roots.rootFor(r.library_id);
        if (root && !path.dirname(r.to_path).includes(TRASH_DIR)) await pruneEmpty(path.dirname(r.to_path), root);
      } else if (r.to_path) {
        warnings.push(`${path.basename(r.to_path)} is no longer there (the trash may have been emptied), so it couldn't be put back.`);
      }
    }
    return { moved, libraryId, warnings };
  }

  async undo(user: UserRow | null, opId: string): Promise<LibOp> {
    const o = this.getOp(opId);
    if (!o.canUndo) throw conflict(o.status === 'undone' ? 'This change is already undone.' : 'This change can’t be undone (it didn’t change any files).');
    const redo = o.kind === 'undo';
    const undoOp = this.startOp('undo', redo ? `Redid: ${o.summary.replace(/^Undid: /, '')}` : `Undid: ${o.summary}`, user, false, undefined, opId);
    void this.exclusive(async () => {
      try {
        // Songs that moved get new ids again when they move back: carry stars and playlists along.
        const rows = this.ctx.db.all<OpFileRow>("SELECT * FROM lib_op_files WHERE op_id = ? AND action != 'retag'", opId);
        const libraryId = rows[0]?.library_id ?? null;
        const current = new Map<number, string>(); // row index → song id now
        if (libraryId !== null) {
          for (const [i, r] of rows.entries()) {
            if (r.action !== 'move' || !r.to_path || !r.song_id) continue;
            const rel = this.roots.relative(libraryId, r.to_path);
            const s = (await this.native.songsAtPath(libraryId, rel).catch(() => [])).find((x) => this.relPath(x) === rel);
            if (s) current.set(i, s.id);
          }
        }
        const currentIds = [...current.values()];
        const carries = await this.collectCarry(currentIds).catch(() => []);
        const { moved, warnings } = await this.revertFiles(opId, undoOp.id);
        await this.scanAndWait();
        if (libraryId !== null && carries.length) {
          const finalPath = new Map<string, string>();
          for (const [i, cur] of current) {
            const back = moved.get(rows[i]!.song_id ?? '');
            if (back) finalPath.set(cur, back);
          }
          await this.applyCarry(carries, libraryId, finalPath, new Map()).catch(() => {});
          await this.native.deleteMissing(currentIds).catch(() => {});
        }
        this.ctx.db.run("UPDATE lib_ops SET status = 'undone', undone_at = ? WHERE id = ?", nowIso(), opId);
        // Redo: the change the undo had undone is in effect again.
        if (redo && o.undoes) this.ctx.db.run("UPDATE lib_ops SET status = 'done', undone_at = NULL WHERE id = ? AND status = 'undone'", o.undoes);
        this.finishOp(undoOp.id, 'done', { warnings });
        void this.ctx.library.sync().catch(() => {});
      } catch (err) {
        this.finishOp(undoOp.id, 'failed', { errors: [(err as Error).message] });
      }
    });
    return undoOp;
  }

  /** Undo every change of one "Fix all", newest first. */
  async undoBatch(user: UserRow | null, batchId: string): Promise<LibOp[]> {
    const ops = this.ops(1000).filter((o) => o.batchId === batchId && o.canUndo && o.kind !== 'undo');
    if (!ops.length) throw conflict('Nothing in that batch can be undone.');
    const out: LibOp[] = [];
    for (const o of ops) out.push(await this.undo(user, o.id));
    return out;
  }

  /** Trash held by changes: how much, and the oldest. */
  async trashInfo(): Promise<{ bytes: number; files: number; keepDays: number }> {
    let bytes = 0;
    let files = 0;
    const walk = async (dir: string) => {
      let entries: import('node:fs').Dirent[] = [];
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (e.name !== '.ndignore') {
          files++;
          bytes += (await stat(p).catch(() => ({ size: 0 }))).size;
        }
      }
    };
    for (const root of Object.values(this.rootMap())) await walk(path.join(root, TRASH_DIR));
    return { bytes, files, keepDays: this.ctx.settings.get('libTrashDays') };
  }

  /**
   * Empty the trash of changes older than the "keep removed files" setting (0 = keep forever,
   * the default). Once a change's trash is gone, its removed files can't come back.
   */
  async purgeTrash(force = false): Promise<number> {
    const days = this.ctx.settings.get('libTrashDays');
    if (!force && !days) return 0;
    const old = force
      ? this.ctx.db.all<{ id: string }>("SELECT id FROM lib_ops WHERE status IN ('done', 'failed', 'undone')")
      : this.ctx.db.all<{ id: string }>(`SELECT id FROM lib_ops WHERE created_at < datetime('now', ?) AND status IN ('done', 'failed', 'undone')`, `-${days} days`);
    let n = 0;
    const { rm: rmrf } = await import('node:fs/promises');
    for (const o of old) {
      for (const root of Object.values(this.rootMap())) {
        const dir = path.join(root, TRASH_DIR, o.id);
        if (existsSync(dir)) {
          await rmrf(dir, { recursive: true, force: true }).catch(() => {});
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
   * Remove extra copies: each goes to its library's trash (undoable until the trash is emptied), and everyone's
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

  /** Write the edit (logged and undoable), then have Navidrome rescan. */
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
        const want = fn(readTags(p), s);
        if (!want) continue;
        if (await this.retagJournaled(opId, seq, s.libraryId, p, want, s.id)) seq++;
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

  /* ------------------------------------------------------------ MusicBrainz */

  private async albumFiles(albumId: string): Promise<{ album: NnAlbum; songs: NnSong[]; files: { song: NnSong; abs: string; tags: TagSet }[] }> {
    const album = await this.native.album(albumId);
    const songs = (await this.native.albumSongs(albumId)).filter((s) => !s.missing);
    const files: { song: NnSong; abs: string; tags: TagSet }[] = [];
    for (const s of songs) {
      const abs = this.abs(s);
      if (!existsSync(abs)) continue;
      try {
        files.push({ song: s, abs, tags: readTags(abs) });
      } catch {
        /* unreadable: listed as a problem by the plan */
      }
    }
    return { album, songs, files };
  }

  /** MusicBrainz releases that could be this album, best first, with the one its files point at marked. */
  async musicbrainzMatches(albumId: string, query?: { artist?: string; album?: string }): Promise<MbMatches> {
    await this.requireReady();
    const { album, files } = await this.albumFiles(albumId);
    const current = files.find((f) => f.tags.mbAlbumId)?.tags.mbAlbumId ?? '';
    const artist = query?.artist?.trim() || album.albumArtist;
    const name = query?.album?.trim() || album.name;
    let hits = await this.mb.searchReleases(artist, name, files.length);
    // A release the files already name comes first even if the search ranks it lower.
    if (current && !hits.some((h) => h.id === current)) {
      const r = await this.mb.release(current).catch(() => null);
      if (r) hits = [r, ...hits];
    }
    return { album: { id: album.id, name: album.name, artist: album.albumArtist, songs: files.length, coverId: `al-${album.id}` }, current, candidates: hits.slice(0, 15) };
  }

  /** Each song of the album matched to a track of the release, by disc and number, then by title. */
  private matchTracks(files: { song: NnSong; tags: TagSet }[], tracks: MbTrack[]): Map<string, MbTrack> {
    const out = new Map<string, MbTrack>();
    const used = new Set<string>();
    const close = (f: { song: NnSong; tags: TagSet }, t: MbTrack) => similarity(normText(f.tags.title || f.song.title), normText(t.title)) >= 0.5 || (t.length > 0 && Math.abs((f.song.duration || 0) - t.length) <= 4);
    for (const f of files) {
      const disc = f.tags.disc || f.song.discNumber || 1;
      const num = f.tags.track || f.song.trackNumber;
      const t = tracks.find((x) => !used.has(x.trackId) && x.disc === disc && x.position === num && close(f, x));
      if (t) {
        out.set(f.song.id, t);
        used.add(t.trackId);
      }
    }
    for (const f of files) {
      if (out.has(f.song.id)) continue;
      let best: MbTrack | null = null;
      let score = 0;
      for (const t of tracks) {
        if (used.has(t.trackId)) continue;
        const sc = similarity(normText(f.tags.title || f.song.title), normText(t.title));
        if (sc > score) {
          score = sc;
          best = t;
        }
      }
      if (best && score >= 0.75) {
        out.set(f.song.id, best);
        used.add(best.trackId);
      }
    }
    return out;
  }

  /** Tags a song gets from a release (album-wide, plus its own track when matched). */
  private releasePatch(r: MbRelease, abs: string, t: MbTrack | undefined, opts: { titles: boolean }): TagPatch {
    const discTracks = t ? r.tracks.filter((x) => x.disc === t.disc).length : 0;
    const patch: TagPatch = {
      album: r.title,
      albumArtists: [r.artist],
      mbAlbumId: r.id,
      mbReleaseGroupId: r.releaseGroupId,
      mbAlbumArtistId: r.artistId,
      mbReleaseType: r.releaseType,
      label: r.label,
      catalogNumber: r.catalogNumber,
      originalDate: r.originalDate,
      discCount: r.discCount,
    };
    // Dates the way MusicBrainz Picard writes them (and Navidrome reads them): the release's date in
    // DATE, the first release in ORIGINALDATE. MP4 has one date atom, which gets the release date.
    if (isMp4(abs)) patch.releaseDate = r.date;
    else {
      patch.recordingDate = r.date;
      patch.releaseDate = '';
    }
    if (t) {
      patch.track = t.position;
      patch.disc = t.disc;
      patch.trackCount = discTracks;
      patch.mbTrackId = t.recordingId;
      patch.mbReleaseTrackId = t.trackId;
      patch.mbArtistId = t.artistId;
      if (opts.titles) patch.title = t.title;
    }
    return patch;
  }

  /** What matching the album to a MusicBrainz release would change, song by song. Writes nothing. */
  async planMusicBrainz(albumId: string, releaseId: string, opts: { titles: boolean }): Promise<MbPlan> {
    await this.requireReady();
    const [{ album, songs, files }, release] = await Promise.all([this.albumFiles(albumId), this.mb.release(releaseId)]);
    const matched = this.matchTracks(files, release.tracks);
    const plan: MbPlan = { release, songs: [], unchanged: 0, unmatched: [], problems: [], album: { id: album.id, name: album.name, artist: album.albumArtist } };
    for (const s of songs) if (!files.some((f) => f.song.id === s.id)) plan.problems.push(`${s.title}: Tidepool can't read this file.`);
    for (const f of files) {
      const t = matched.get(f.song.id);
      if (!t) plan.unmatched.push(f.tags.title || f.song.title);
      const d = diffPatch(f.tags, this.releasePatch(release, f.abs, t, opts));
      const fields = Object.keys(d).filter((k) => k !== 'raw') as (keyof TagSet)[];
      if (!fields.length) {
        plan.unchanged++;
        continue;
      }
      plan.songs.push({ id: f.song.id, title: f.tags.title || f.song.title, path: this.relPath(f.song), track: t ? `${release.discCount > 1 ? `${t.disc}-` : ''}${t.position}. ${t.title}` : null, changes: fields.map((k) => ({ field: FIELD_NAMES[k] ?? k, before: f.tags[k], after: d[k] })) });
    }
    return plan;
  }

  /** Tag the album from a MusicBrainz release (logged, undoable), then have Navidrome rescan. */
  async applyMusicBrainz(user: UserRow | null, albumId: string, releaseId: string, opts: { titles: boolean }): Promise<LibOp> {
    await this.requireReady();
    const [{ album, files }, release] = await Promise.all([this.albumFiles(albumId), this.mb.release(releaseId)]);
    if (!files.length) throw badRequest('Tidepool can’t read any of this album’s files.');
    const matched = this.matchTracks(files, release.tracks);
    const patches = new Map(files.map((f) => [f.song.id, this.releasePatch(release, f.abs, matched.get(f.song.id), opts)]));
    const op = this.startOp('retag', `Tagged “${album.name}” by ${album.albumArtist} from MusicBrainz (${[release.date, release.country, release.format].filter(Boolean).join(', ') || release.title})`, user, false);
    void this.exclusive(() => this.retagSongs(op.id, files.map((f) => f.song), (_cur, s) => patches.get(s.id) ?? null));
    return op;
  }

  /* ------------------------------------------------------------ genres, picked by you */

  /** The albums an artist page covers: albums whose album artist is this artist. */
  private async artistAlbums(artistId: string): Promise<NnAlbum[]> {
    const albums = (await this.native.albums()).filter((a) => !a.missing);
    const own = albums.filter((a) => a.albumArtistId === artistId);
    if (own.length) return own;
    // Older Navidrome: match by name through one of the artist's albums.
    return albums.filter((a) => a.id === artistId);
  }

  /**
   * Genre ideas for an album or an artist, from MusicBrainz votes (and Last.fm tags when a key is
   * set), most votes first. Nothing is written: you pick which to use.
   */
  async genreIdeas(target: { albumId?: string; artistId?: string }): Promise<GenreIdeas> {
    await this.requireReady();
    const known = new Map((await this.native.genres().catch(() => [])).map((g) => [genreKey(g.name), g.name]));
    let albums: NnAlbum[] = [];
    let artistName = '';
    let rgId = '';
    let albumName = '';
    let artistMbid = '';
    if (target.albumId) {
      const { album, files } = await this.albumFiles(target.albumId);
      albums = [album];
      artistName = album.albumArtist;
      albumName = album.name;
      rgId = files.find((f) => f.tags.mbReleaseGroupId)?.tags.mbReleaseGroupId ?? '';
      artistMbid = files.find((f) => f.tags.mbAlbumArtistId)?.tags.mbAlbumArtistId ?? '';
    } else if (target.artistId) {
      albums = await this.artistAlbums(target.artistId);
      artistName = albums[0]?.albumArtist ?? '';
      for (const a of albums.slice(0, 3)) {
        const songs = await this.native.albumSongs(a.id).catch(() => [] as NnSong[]);
        const s = songs.find((x) => !x.missing && existsSync(this.abs(x)));
        if (s) {
          artistMbid = readTags(this.abs(s)).mbAlbumArtistId;
          if (artistMbid) break;
        }
      }
    }
    if (!albums.length) throw notFound('No albums found for that artist in your library.');
    const current = dedupeGenres(albums.flatMap((a) => a.genres?.map((g) => g.name) ?? (a.genre ? [a.genre] : [])));
    const tally = new Map<string, { name: string; votes: number; sources: Set<string> }>();
    const add = (name: string, votes: number, source: string) => {
      const n = tidyGenre(name);
      if (!n || n.length > 40 || votes <= 0) return;
      const k = genreKey(n);
      const cur = tally.get(k) ?? { name: known.get(k) ?? n, votes: 0, sources: new Set<string>() };
      cur.votes += votes;
      cur.sources.add(source);
      tally.set(k, cur);
    };
    const errors: string[] = [];
    try {
      if (target.albumId) {
        if (!rgId) rgId = (await this.mb.findReleaseGroup(artistName, albumName))?.id ?? '';
        for (const g of await this.mb.releaseGroupGenres(rgId)) add(g.name, g.count, 'MusicBrainz (album)');
      }
      const ar = await this.mb.artistGenres(artistName, artistMbid);
      for (const g of ar?.genres ?? []) add(g.name, target.albumId ? Math.max(1, Math.round(g.count / 2)) : g.count, 'MusicBrainz (artist)');
    } catch (err) {
      errors.push(`MusicBrainz didn’t answer (${(err as Error).message}).`);
    }
    if (this.lfm.configured) {
      try {
        const tags = await this.lfm.topTags(artistName, target.albumId ? albumName : undefined);
        for (const t of tags.slice(0, 10)) if (!/\d{4}|seen live|favou?rite|albums? i own|female|male|vocalists?|american|british|french|usa|uk/i.test(t.name)) add(t.name, Math.max(1, Math.round(t.count / 20)), 'Last.fm');
      } catch {
        /* optional */
      }
    }
    const suggestions = [...tally.values()]
      .sort((a, b) => b.votes - a.votes)
      .slice(0, 16)
      .map((t) => ({ name: t.name, votes: t.votes, sources: [...t.sources], inLibrary: known.has(genreKey(t.name)) }));
    return {
      target: target.albumId ? { kind: 'album', id: target.albumId, name: albumName, artist: artistName } : { kind: 'artist', id: target.artistId!, name: artistName, artist: artistName },
      albums: albums.map((a) => ({ id: a.id, name: a.name, genres: a.genres?.map((g) => g.name) ?? (a.genre ? [a.genre] : []), coverId: `al-${a.id}` })),
      current,
      suggestions,
      libraryGenres: [...known.values()].sort((a, b) => a.localeCompare(b)),
      errors,
    };
  }

  /** What setting these genres on these albums would change (a dry run). */
  async planAlbumGenres(albumIds: string[], genres: string[]): Promise<TagEditPlan> {
    await this.requireReady();
    const clean = dedupeGenres(genres.map(tidyGenre).filter(Boolean));
    const edits: TagEdit[] = [];
    for (const id of albumIds) for (const s of (await this.native.albumSongs(id)).filter((x) => !x.missing)) edits.push({ id: s.id, patch: { genres: clean } });
    if (!edits.length) throw badRequest('Those albums have no songs.');
    return this.planTagEdit(edits);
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

/* ------------------------------------------------------------ helpers */

const ARTWORK = /^(cover|folder|front|album|albumart.*)\.(jpe?g|png|webp|gif)$/i;
const JUNK = /^(\.DS_Store|Thumbs\.db|desktop\.ini|\.tidepool-.*)$/i;

/** Field names people read in History and the merge preview. */
const FIELD_NAMES: Record<string, string> = {
  title: 'Title', artists: 'Artist', album: 'Album', albumArtists: 'Album artist', year: 'Year', genres: 'Genre', track: 'Track', trackCount: 'Track count',
  disc: 'Disc', discCount: 'Disc count', composers: 'Composer', comment: 'Comment', bpm: 'BPM', label: 'Label', mbAlbumId: 'MusicBrainz release',
  mbReleaseGroupId: 'MusicBrainz release group', mbAlbumArtistId: 'MusicBrainz album artist', mbReleaseType: 'Release type', recordingDate: 'Date',
  originalDate: 'Original date', releaseDate: 'Release date', albumVersion: 'Album version', mbTrackId: 'MusicBrainz recording', mbReleaseTrackId: 'MusicBrainz track',
  mbArtistId: 'MusicBrainz artist', catalogNumber: 'Catalog number',
};

/** Album-wide fields the merge preview compares, in reading order. */
const FIELD_LABELS: [keyof TagSet, string][] = (
  ['album', 'albumArtists', 'mbAlbumId', 'albumVersion', 'recordingDate', 'releaseDate', 'originalDate', 'genres', 'mbReleaseGroupId', 'mbReleaseType', 'label', 'trackCount', 'discCount'] as (keyof TagSet)[]
).map((k) => [k, FIELD_NAMES[k] ?? k]);

function parseJsonSafe<T>(v: string | null, fallback: T): T {
  if (!v) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}

function rawSummary(raw: RawFields | undefined): string {
  if (!raw) return '';
  return Object.values(raw).find((v) => v.length)?.join(';') ?? '';
}

export function isMp4(p: string): boolean {
  return /\.(m4a|mp4|m4b|aac|alac)$/i.test(p);
}

const yearOf = (d: string) => Number(/^(\d{4})/.exec(d)?.[1] ?? 0);

/**
 * The release date Navidrome works out from a file's tags: Picard writes the release date to DATE
 * and leaves RELEASEDATE empty when it sets ORIGINALDATE, and Navidrome follows that convention.
 */
export function effectiveReleaseDate(t: Pick<TagSet, 'recordingDate' | 'originalDate' | 'releaseDate'>, file = ''): string {
  if (isMp4(file)) return t.releaseDate;
  const rec = yearOf(t.recordingDate);
  const orig = yearOf(t.originalDate);
  if (orig && !yearOf(t.releaseDate) && rec >= orig) return t.recordingDate;
  return t.releaseDate;
}

/** The album to keep by default: most songs, then tagged with a MusicBrainz release, then best quality. */
export function pickTarget(cards: DupAlbum[]): DupAlbum {
  const score = (c: DupAlbum) => c.songCount * 100 + (c.identity?.mbAlbumId ? 10 : 0) + (c.identity?.albumArtist ? 5 : 0) + (/flac|alac|wav/i.test(c.quality) ? 2 : 0);
  return [...cards].sort((a, b) => score(b) - score(a))[0]!;
}

/** Why Navidrome shows these as separate albums, in plain words. */
export function splitReasons(cards: DupAlbum[]): string[] {
  const ids = cards.map((c) => c.identity).filter((x): x is AlbumIdentity => !!x);
  const reasons: string[] = [];
  if (new Set(cards.map((c) => c.name.trim().toLowerCase())).size > 1) reasons.push(`The album names differ: ${[...new Set(cards.map((c) => `“${c.name}”`))].join(', ')}.`);
  if (ids.length < 2) return reasons.length ? reasons : ['Navidrome lists them separately.'];
  const mb = new Set(ids.map((i) => i.mbAlbumId));
  if (mb.size > 1) {
    const tagged = ids.filter((i) => i.mbAlbumId).length;
    reasons.push(tagged === ids.length ? 'Each copy is tagged with a different MusicBrainz release (for example the CD and a later digital release).' : `${tagged} of ${ids.length} copies are tagged with a MusicBrainz release and the others aren’t, so Navidrome can’t match them.`);
  }
  if (new Set(ids.map((i) => i.albumArtist.toLowerCase())).size > 1) {
    const blank = ids.some((i) => !i.albumArtist);
    reasons.push(blank ? 'Some copies have no album artist.' : `The album artist differs: ${[...new Set(ids.map((i) => `“${i.albumArtist}”`))].join(', ')}.`);
  }
  if (new Set(ids.map((i) => i.albumVersion.toLowerCase())).size > 1) reasons.push(`The album version differs: ${[...new Set(ids.map((i) => i.albumVersion || '(none)'))].join(', ')}.`);
  const dates = new Set(ids.map((i) => i.releaseDate));
  if (dates.size > 1) reasons.push(`The release dates differ: ${[...dates].map((d) => d || '(none)').join(', ')}.`);
  if (!reasons.length) reasons.push('Their tags look alike; Navidrome may need a full rescan, or the folders are grouped per folder in its library settings.');
  return reasons;
}

/** "Album/Disc 01" → "Album": disc folders belong to the album folder above them. */
export function albumFolderOf(dir: string): string {
  return /^(disc|disk|cd)[\s._-]*\d+$/i.test(path.basename(dir)) ? path.dirname(dir) : dir;
}

/** A plain folder name for an album: characters Windows, macOS and SMB can't show become “_”, like tidarr does. */
export function folderName(album: string): string {
  const clean = album
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  return (clean || 'Unknown Album').slice(0, 180);
}

function dropMove(steps: InternalStep[], songId: string): void {
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i]!.kind === 'move' && steps[i]!.songId === songId) steps.splice(i, 1);
}

/** Tags are rewritten where files are now, removed copies go to the trash, then files move. */
function orderSteps(steps: InternalStep[]): InternalStep[] {
  const rank = { retag: 0, trash: 1, move: 2 } as const;
  return steps.map((st, i) => ({ st, i })).sort((a, b) => rank[a.st.kind] - rank[b.st.kind] || a.i - b.i).map((x) => x.st);
}

