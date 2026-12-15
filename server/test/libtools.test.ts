import { describe, expect, it, beforeAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { initSecretKey } from '../src/lib/crypto.js';
import { Db } from '../src/db/index.js';
import { Settings } from '../src/db/settings.js';
import { Audit } from '../src/security/audit.js';
import { LibraryToolsService, cleanPatch, dedupeGenres, genreKey, splitGenres, tidyGenre } from '../src/services/libtools/service.js';
import { qualityScore, readTags } from '../src/services/libtools/files.js';
import type { Ctx } from '../src/context.js';
// @ts-expect-error plain JS dev helpers
import { makeMedia } from '../../dev/scripts/make-media.mjs';
// @ts-expect-error plain JS dev helpers
import { createMediaLibrary } from '../../dev/mock/media.mjs';

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe('genre helpers', () => {
  it('folds spelling variants together', () => {
    expect(genreKey('Hip Hop')).toBe(genreKey('hip-hop'));
    expect(genreKey('HipHop')).toBe(genreKey('Hip-Hop'));
    expect(genreKey('R&B')).toBe(genreKey('RnB'));
    expect(genreKey('Rock')).not.toBe(genreKey('Pop'));
  });
  it('splits, dedupes and tidies', () => {
    expect(splitGenres(['Rock; Pop', 'Jazz/Blues'])).toEqual(['Rock', 'Pop', 'Jazz', 'Blues']);
    expect(dedupeGenres(['Hip-Hop', 'hip hop', 'Rap'])).toEqual(['Hip-Hop', 'Rap']);
    expect(tidyGenre('indie rock')).toBe('Indie Rock');
    expect(tidyGenre('R&B')).toBe('R&B');
  });
  it('ranks lossless above lossy', () => {
    expect(qualityScore({ suffix: 'flac', bitDepth: 16, sampleRate: 44100, bitRate: 900 })).toBeGreaterThan(qualityScore({ suffix: 'm4a', bitRate: 320, sampleRate: 44100 }));
    expect(qualityScore({ suffix: 'flac', bitDepth: 24, sampleRate: 96000 })).toBeGreaterThan(qualityScore({ suffix: 'flac', bitDepth: 16, sampleRate: 44100 }));
  });
});

describe.skipIf(!hasFfmpeg)('library tools on real files', () => {
  let root: string;
  let lt: LibraryToolsService;
  let media: { handle: (m: string, p: string, q: URLSearchParams) => [number, unknown] | null };

  beforeAll(() => {
    initSecretKey(mkdtempSync(path.join(tmpdir(), 'tp-key-')));
  });

  beforeEach(() => {
    root = makeMedia(mkdtempSync(path.join(tmpdir(), 'tp-media-')));
    media = createMediaLibrary(root);
    const db = new Db(path.join(mkdtempSync(path.join(tmpdir(), 'tp-db-')), 'db.sqlite'));
    const settings = new Settings(db);
    settings.set({ navidromeUrl: 'http://mock', navidromeServiceUser: 'admin', navidromeServicePassword: 'x' });
    const noop = () => {};
    const ctx = {
      cfg: { mediaDir: root, lastfmApiUrl: 'http://lastfm.invalid' },
      db,
      settings,
      audit: new Audit(db),
      log: { info: noop, warn: noop, error: noop, debug: noop },
      sse: { toAdmins: noop },
      users: { all: () => [], serviceCreds: () => null, creds: () => null, get: () => undefined },
      navidrome: {},
      library: { sync: async () => {} },
    } as unknown as Ctx;
    lt = new LibraryToolsService(ctx);
    // Route the native client straight into the fake Navidrome built on the same files.
    const call = (method: string, p: string, query: Record<string, unknown> = {}) => {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) if (v !== undefined) (Array.isArray(v) ? v : [v]).forEach((x) => q.append(k, String(x)));
      const r = media.handle(method, p, q);
      if (!r || r[0] >= 400) throw new Error(`${p} ${r?.[0]}`);
      return r[1];
    };
    const n = lt.native as unknown as Record<string, unknown>;
    n.libraries = async () => call('GET', '/api/library');
    n.albums = async () => call('GET', '/api/album', { missing: 'false' });
    n.album = async (id: string) => call('GET', `/api/album/${id}`);
    n.albumSongs = async (id: string) => call('GET', '/api/song', { album_id: id });
    n.allSongsSample = async (lib: number) => call('GET', '/api/song', { library_id: lib, _start: 0, _end: 6 });
    n.songsAtPath = async (lib: number, p: string) => call('GET', '/api/song', { library_id: lib, path: p });
    n.song = async (id: string) => call('GET', `/api/song/${id}`);
    n.allSongs = async () => call('GET', '/api/song', { missing: 'false' });
    n.genres = async () => call('GET', '/api/genre');
    n.genreSongs = async (id: string) => call('GET', '/api/song', { genre_id: id, missing: 'false' });
    n.deleteMissing = async () => {};
    n.refreshAlbumMetadata = async () => {};
    Object.defineProperty(lt.native, 'configured', { get: () => true });
  });

  it('links each Navidrome library to its folder automatically', async () => {
    const st = await lt.status();
    expect(st.ready).toBe(true);
    expect(st.folders.map((f) => path.basename(f.folder ?? ''))).toEqual(['Music', 'Music-Allison']);
  });

  it('finds the split album, but not the copy in another library', async () => {
    await lt.status();
    const groups = await lt.findDuplicates();
    expect(groups).toHaveLength(1);
    expect(groups[0]!.name).toBe('Big Album');
    expect(groups[0]!.confidence).toBe('same');
    expect(groups[0]!.albums.map((a) => a.songCount)).toEqual([5, 2]);
  });

  it('previews, merges and undoes', async () => {
    await lt.status();
    const [g] = await lt.findDuplicates();
    const plan = await lt.planMerge(g!.albums.map((a) => a.id), g!.targetId);
    const kinds = plan.actions.map((a) => `${a.title}:${a.kind}`).sort();
    // The lossy copy of Track 3 is dropped (the album already has it in FLAC); Track 6 joins.
    expect(kinds).toEqual(['Track 3:remove-duplicate', 'Track 6:move']);

    const op = await lt.merge(null, g!.albums.map((a) => a.id), g!.targetId);
    await lt.waitIdle();
    expect(lt.getOp(op.id).status).toBe('done');
    const albumDir = path.join(root, 'Music/Mara Quinn/Big Album');
    expect(readdirSync(albumDir).filter((f) => !f.startsWith('.')).sort()).toEqual([
      '01 - Track 1.flac', '02 - Track 2.flac', '03 - Track 3.flac', '04 - Track 4.flac', '05 - Track 5.flac', '06 - Track 6.flac',
    ]);
    const six = readTags(path.join(albumDir, '06 - Track 6.flac'));
    expect(six.albumArtists).toEqual(['Mara Quinn']);
    expect(six.genres).toEqual(['Hip-Hop']);
    expect(existsSync(path.join(root, 'Music/Mara Quinn feat. Elio Marsh'))).toBe(false);
    expect(await lt.findDuplicates()).toHaveLength(0);
    // Allison's copy is untouched.
    expect(existsSync(path.join(root, 'Music-Allison/Mara Quinn/Big Album/01 - Track 1.flac'))).toBe(true);

    const undo = await lt.undo(null, op.id);
    await lt.waitIdle();
    expect(lt.getOp(undo.id).status).toBe('done');
    expect(lt.getOp(op.id).status).toBe('undone');
    expect(existsSync(path.join(root, 'Music/Mara Quinn feat. Elio Marsh/Big Album/03 - Track 3.m4a'))).toBe(true);
    expect(readTags(path.join(root, 'Music/Mara Quinn feat. Elio Marsh/Big Album/06 - Track 6.flac')).albumArtists).toEqual(['Mara Quinn feat. Elio Marsh']);
    expect(existsSync(path.join(albumDir, '06 - Track 6.flac'))).toBe(false);
    expect(await lt.findDuplicates()).toHaveLength(1);
  });

  it('reads, previews, edits and undoes song tags (Get Info)', async () => {
    await lt.status();
    const album = (await lt.native.albums()).find((a) => a.name === 'Quiet Songs')!;
    const songs = await lt.native.albumSongs(album.id);
    const ids = songs.map((s) => s.id);
    const read = await lt.readSongTags(ids);
    expect(read.every((r) => r.tags && !r.error)).toBe(true);
    const drift = read.find((r) => r.tags!.title === 'Drift')!;
    expect(drift.path).toBe('The Low Tides/Quiet Songs/01 - Drift.flac');

    // One song gets a new title; every song gets a composer and year (one already has the year).
    const edits = ids.map((id) => ({ id, patch: { composers: [' Ada Lark ', 'ada lark', ''], year: read.find((r) => r.id === id)!.tags!.year, ...(id === drift.id ? { title: 'Drift (2026 Mix)' } : {}) } }));
    const plan = await lt.planTagEdit([...edits, { id: 'nope', patch: { title: 'x' } }]);
    expect(plan.songs).toHaveLength(ids.length);
    expect(plan.problems).toHaveLength(1);
    const d = plan.songs.find((x) => x.id === drift.id)!;
    expect(d.changes.map((c) => c.field).sort()).toEqual(['composers', 'title']);
    expect(d.changes.find((c) => c.field === 'composers')!.after).toEqual(['Ada Lark']);

    const op = await lt.editTags(null, edits);
    await lt.waitIdle();
    expect(lt.getOp(op.id).status).toBe('done');
    const file = path.join(root, 'Music/The Low Tides/Quiet Songs/01 - Drift.flac');
    expect(readTags(file).title).toBe('Drift (2026 Mix)');
    expect(readTags(file).composers).toEqual(['Ada Lark']);
    expect((await lt.planTagEdit(edits)).songs).toHaveLength(0);

    await lt.undo(null, op.id);
    await lt.waitIdle();
    expect(readTags(file).title).toBe('Drift');
    expect(readTags(file).composers).toEqual([]);
  });

  it('finds songs that are in a library twice, and removes the extra copy with undo', async () => {
    await lt.status();
    const groups = await lt.findDuplicateSongs();
    const g = groups.find((x) => x.title === 'Track 3')!;
    expect(g).toBeTruthy();
    expect(g.copies).toHaveLength(2);
    expect(g.copies[0]!.path.endsWith('.flac')).toBe(true);
    expect(g.keepId).toBe(g.copies[0]!.id);
    // Allison's copies are their own library and never mix with these.
    expect(groups.every((x) => x.copies.length === new Set(x.copies.map((c) => c.path)).size)).toBe(true);

    const op = await lt.removeDuplicateSongs(null, [{ keepId: g.keepId, removeIds: [g.copies[1]!.id] }]);
    await lt.waitIdle();
    expect(lt.getOp(op.id).status).toBe('done');
    const gone = path.join(root, 'Music', g.copies[1]!.path);
    expect(existsSync(gone)).toBe(false);
    expect(existsSync(path.join(root, 'Music', g.copies[0]!.path))).toBe(true);
    expect((await lt.findDuplicateSongs()).some((x) => x.title === 'Track 3')).toBe(false);

    await lt.undo(null, op.id);
    await lt.waitIdle();
    expect(existsSync(gone)).toBe(true);
  });

  it('cleans edits', () => {
    expect(cleanPatch({ title: '  Hi ', genres: ['Rock', ' rock', ''], year: 1999.6, bpm: -3 })).toEqual({ title: 'Hi', genres: ['Rock'], year: 2000, bpm: 0 });
  });

  it('suggests and applies genre clean-ups, and remembers them', async () => {
    await lt.status();
    const ov = await lt.genreOverview();
    const names = ov.suggestions.map((s) => [...s.names].sort().join(' + '));
    expect(names.some((n) => n.includes('indie rock'))).toBe(true);
    expect(names).toContain('R&B + RnB');
    expect(ov.albumsWithoutGenre).toBe(1);

    const op = await lt.changeGenres(null, ['indie rock', 'Indie Rock'], 'Indie Rock', true);
    await lt.waitIdle();
    expect(lt.getOp(op.id).status).toBe('done');
    expect(readTags(path.join(root, 'Music/The Low Tides/Quiet Songs/01 - Drift.flac')).genres).toEqual(['Indie Rock']);
    expect(lt.mapGenres(['indie rock', 'Pop'])).toEqual(['Indie Rock', 'Pop']);

    const missing = await lt.albumsWithoutGenre();
    expect(missing.map((a) => a.name)).toEqual(['Night Bus']);
    expect(missing[0]!.suggested).toEqual(['Indie Rock']);
    const set = await lt.setAlbumGenres(null, [missing[0]!.id], ['indie rock']);
    await lt.waitIdle();
    expect(lt.getOp(set.id).status).toBe('done');
    expect(readTags(path.join(root, 'Music/The Low Tides/Night Bus/01 - Night Bus.flac')).genres).toEqual(['Indie Rock']);

    await lt.undo(null, op.id);
    await lt.waitIdle();
    expect(readTags(path.join(root, 'Music/The Low Tides/Quiet Songs/01 - Drift.flac')).genres).toEqual(['indie rock']);
  });
});
