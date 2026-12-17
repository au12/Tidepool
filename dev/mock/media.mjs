// Navidrome's native API over real audio files, for testing library tools against the mock.
// Each top-level folder of MOCK_MEDIA_DIR is one library (sorted by name: id 1, 2, ...).
// Albums group the way Navidrome's default does (PID.Album): the MusicBrainz release id when the
// files have one, else album artist + album name + album version.
import { createHash } from 'node:crypto';
import { readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { File as TagFile, TagTypes } from 'node-taglib-sharp';

const AUDIO = /\.(flac|m4a|mp3|ogg|opus)$/i;
const h = (s) => createHash('md5').update(s).digest('hex').slice(0, 22);

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (AUDIO.test(e.name)) out.push(p);
  }
  return out;
}

export function createMediaLibrary(root) {
  const missing = new Map(); // id -> song, for files that disappeared since the last scan
  let last = { libraries: [], songs: [], albums: [] };

  function scan() {
    if (!root || !existsSync(root)) return last;
    const libs = readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort()
      .map((name, i) => ({ id: i + 1, name: name === 'Music' ? 'Music Library' : name.replace(/^Music-/, ''), path: `/${name.toLowerCase()}`, dir: path.join(root, name) }));
    const songs = [];
    for (const lib of libs) {
      for (const abs of walk(lib.dir)) {
        let t;
        let props;
        try {
          const f = TagFile.createFromPath(abs);
          const x = f.getTag(TagTypes.Xiph, false);
          t = { title: f.tag.title, album: f.tag.album, albumArtists: f.tag.albumArtists, performers: f.tag.performers, year: f.tag.year, genres: f.tag.genres, track: f.tag.track, disc: f.tag.disc, mbid: f.tag.musicBrainzReleaseId || '', version: x?.getFieldFirstValue('ALBUMVERSION') || '' };
          props = { bitrate: f.properties.audioBitrate, sampleRate: f.properties.audioSampleRate, bitDepth: f.properties.bitsPerSample, duration: f.properties.durationMilliseconds / 1000 };
          f.dispose();
        } catch {
          continue;
        }
        const rel = path.relative(lib.dir, abs);
        const artist = t.performers?.join(', ') || 'Unknown Artist';
        const albumArtist = t.albumArtists?.join(', ') || artist;
        const album = t.album || '[Unknown Album]';
        const albumId = t.mbid ? h(`${lib.id}|mb|${t.mbid}`) : h(`${lib.id}|${albumArtist.toLowerCase()}|${album.toLowerCase()}|${t.version.toLowerCase()}`);
        const genres = (t.genres ?? []).flatMap((g) => g.split(/[;/,]/)).map((g) => g.trim()).filter(Boolean);
        songs.push({
          id: h(`${lib.id}|${rel}|${albumId}|${t.track}|${t.title}`),
          libraryId: lib.id,
          libraryPath: lib.path,
          libraryName: lib.name,
          path: rel,
          title: t.title || path.basename(abs),
          album,
          albumId,
          artist,
          albumArtist,
          trackNumber: t.track || 0,
          discNumber: t.disc || 1,
          year: t.year || 0,
          size: statSync(abs).size,
          suffix: path.extname(abs).slice(1).toLowerCase(),
          duration: props.duration,
          bitRate: props.bitrate,
          sampleRate: props.sampleRate,
          bitDepth: props.bitDepth || undefined,
          genre: genres[0] || '',
          genres: genres.map((g) => ({ id: h(`g|${g}`), name: g })),
          missing: false,
        });
      }
    }
    const seen = new Set(songs.map((s) => s.id));
    for (const s of last.songs) if (!seen.has(s.id)) missing.set(s.id, { ...s, missing: true });
    const albums = new Map();
    for (const s of songs) {
      const a = albums.get(s.albumId) ?? { id: s.albumId, libraryId: s.libraryId, libraryName: s.libraryName, name: s.album, albumArtist: s.albumArtist, songCount: 0, maxYear: 0, genre: '', genres: [], missing: false, createdAt: new Date(0).toISOString() };
      a.songCount++;
      a.maxYear = Math.max(a.maxYear, s.year);
      for (const g of s.genres) if (!a.genres.some((x) => x.id === g.id)) a.genres.push(g);
      a.genre = a.genres[0]?.name ?? '';
      albums.set(s.albumId, a);
    }
    last = { libraries: libs, songs, albums: [...albums.values()] };
    return last;
  }

  function list(rows, qs) {
    let out = rows;
    for (const [k, v] of qs) {
      if (k.startsWith('_')) continue;
      if (k === 'missing') out = out.filter((r) => String(!!r.missing) === v);
      else if (k === 'genre_id') out = out.filter((r) => r.genres?.some((g) => g.id === v));
      else if (k === 'library_id') out = out.filter((r) => String(r.libraryId) === v);
      else if (k === 'album_id') out = out.filter((r) => r.albumId === v);
      else if (k === 'path') out = out.filter((r) => r.path.startsWith(v));
    }
    const start = Number(qs.get('_start') ?? 0);
    const end = Number(qs.get('_end') ?? out.length);
    return out.slice(start, end);
  }

  /** Handle /navidrome/api/*; returns [status, body] or null if not ours. */
  function handle(method, sub, qs) {
    if (!root) return null;
    const lib = scan();
    if (method === 'GET' && sub === '/api/library') return [200, lib.libraries.map(({ dir, ...l }) => ({ ...l, totalSongs: lib.songs.filter((s) => s.libraryId === l.id).length }))];
    if (method === 'GET' && sub === '/api/album') return [200, list(lib.albums, qs)];
    const al = /^\/api\/album\/([^/]+)$/.exec(sub);
    if (method === 'GET' && al) {
      const a = lib.albums.find((x) => x.id === al[1]);
      return a ? [200, a] : [404, { error: 'not found' }];
    }
    if (method === 'GET' && sub === '/api/song') return [200, list(qs.get('missing') === 'true' ? [...missing.values()] : lib.songs, qs)];
    const so = /^\/api\/song\/([^/]+)$/.exec(sub);
    if (method === 'GET' && so) {
      const s = lib.songs.find((x) => x.id === so[1]) ?? missing.get(so[1]);
      return s ? [200, s] : [404, { error: 'not found' }];
    }
    if (method === 'GET' && sub === '/api/genre') {
      const g = new Map();
      for (const s of lib.songs) for (const x of s.genres) {
        const row = g.get(x.id) ?? { id: x.id, name: x.name, songCount: 0, albumCount: 0, albums: new Set() };
        row.songCount++;
        row.albums.add(s.albumId);
        g.set(x.id, row);
      }
      return [200, [...g.values()].map(({ albums, ...r }) => ({ ...r, albumCount: albums.size }))];
    }
    if (method === 'DELETE' && sub === '/api/missing') {
      for (const id of qs.getAll('id')) missing.delete(id);
      return [200, { ids: qs.getAll('id') }];
    }
    if (method === 'POST' && /^\/api\/metadata\//.test(sub)) return [204, null];
    return [404, { error: 'mock native api: unknown route' }];
  }

  return { handle, scan, get root() { return root; } };
}
