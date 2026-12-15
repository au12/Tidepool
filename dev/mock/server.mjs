// Tidepool dev mock: tidarr (+ its Tidal proxy), Navidrome, the Tidal image CDN, an audio
// CDN, song.link, Spotify embeds, Discogs and ListenBrainz — all on one port.
//   node dev/mock/server.mjs        (PORT=9400 by default)
import { createMediaLibrary } from './media.mjs';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalog, uuidFrom } from './catalog.mjs';
import { coverPng } from './art.mjs';
import { startRenderer } from './renderer.mjs';

const PORT = Number(process.env.PORT || 9400);
const BASE = `http://localhost:${PORT}`;
const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(here, '../data/mock');
mkdirSync(dataDir, { recursive: true });

const C = buildCatalog();
const artistById = new Map(C.artists.map((a) => [a.id, a]));
const albumById = new Map(C.albums.map((a) => [a.id, a]));
const trackById = new Map(C.tracks.map((t) => [t.id, t]));
const playlistById = new Map(C.playlists.map((p) => [p.uuid, p]));
const md5 = (s) => createHash('md5').update(s).digest('hex');

/* ------------------------------------------------------------------ audio */
const AUDIO = [];
function ensureAudio() {
  const chords = [
    [220, 277.18, 329.63],
    [196, 246.94, 293.66],
    [174.61, 220, 261.63],
    [246.94, 311.13, 369.99],
    [164.81, 207.65, 246.94],
    [233.08, 293.66, 349.23],
  ];
  chords.forEach((c, i) => {
    const file = path.join(dataDir, `loop${i}.m4a`);
    if (!existsSync(file)) {
      const pulse = 1.5 + i * 0.25;
      const expr = `0.22*sin(2*PI*${c[0]}*t)*(0.75+0.25*sin(2*PI*${pulse}*t))+0.16*sin(2*PI*${c[1]}*t)+0.13*sin(2*PI*${c[2]}*t)+0.08*sin(2*PI*${c[0] * 2}*t)*(lt(mod(t\\,1)\\,0.5))`;
      try {
        execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `aevalsrc=${expr}:s=44100:d=40`, '-af', 'afade=t=in:d=1,afade=t=out:st=38:d=2', '-c:a', 'aac', '-b:a', '128k', file]);
      } catch (e) {
        console.warn('ffmpeg unavailable; previews will 404', e.message);
      }
    }
    AUDIO.push(file);
  });
}
ensureAudio();

/* ------------------------------------------------------------------ Tidal shapes */
const artistRef = (id) => {
  const a = artistById.get(id);
  return { id: a.id, name: a.name, type: 'MAIN', picture: a.picture };
};
function tTrack(t) {
  const al = albumById.get(t.albumId);
  return {
    id: t.id,
    title: t.title,
    version: t.version,
    duration: t.duration,
    replayGain: -8,
    peak: 0.99,
    allowStreaming: true,
    streamReady: true,
    trackNumber: t.trackNumber,
    volumeNumber: 1,
    popularity: t.popularity,
    url: t.url,
    isrc: t.isrc,
    explicit: t.explicit,
    audioQuality: al.audioQuality,
    audioModes: ['STEREO'],
    mediaMetadata: al.mediaMetadata,
    artist: artistRef(t.artistIds[0]),
    artists: t.artistIds.map(artistRef),
    album: { id: al.id, title: al.title, cover: al.cover, vibrantColor: al.vibrantColor },
    mixes: t.mixes,
  };
}
function tAlbum(a) {
  const { trackIds, artistId, ...rest } = a;
  return { ...rest, artist: artistRef(artistId), artists: [artistRef(artistId)], streamReady: true, allowStreaming: true };
}
function tArtist(a) {
  return { id: a.id, name: a.name, picture: a.picture, popularity: a.popularity, url: a.url, mixes: a.mixes, artistTypes: ['ARTIST'] };
}
function tPlaylist(p) {
  const { trackIds, genre, ...rest } = p;
  return { ...rest, numberOfVideos: 0, promotedArtists: [] };
}
const paged = (items, q) => {
  const limit = Math.min(Number(q.get('limit') || 50), 100);
  const offset = Number(q.get('offset') || 0);
  return { limit, offset, totalNumberOfItems: items.length, items: items.slice(offset, offset + limit) };
};
const wrapItems = (tracks) => tracks.map((t) => ({ item: tTrack(t), type: 'track' }));
const mixImage = (key) => ({
  SMALL: { width: 320, height: 320, url: `${BASE}/resources/images/${uuidFrom(hashNum(key)).replace(/-/g, '/')}/320x320.jpg` },
  MEDIUM: { width: 640, height: 640, url: `${BASE}/resources/images/${uuidFrom(hashNum(key)).replace(/-/g, '/')}/640x640.jpg` },
  LARGE: { width: 1280, height: 1280, url: `${BASE}/resources/images/${uuidFrom(hashNum(key)).replace(/-/g, '/')}/1280x1280.jpg` },
});
function hashNum(s) {
  let h = 7;
  for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}
function similarArtists(a) {
  return C.artists.filter((x) => x.id !== a.id && x.genre === a.genre).concat(C.artists.filter((x) => x.genre !== a.genre).slice(0, 3));
}
function mixTracks(mixId) {
  const m = /^0([ab])([0-9a-f]+)mix$/.exec(mixId);
  if (!m) return [];
  const id = parseInt(m[2], 16);
  const seedArtist = m[1] === 'a' ? artistById.get(id) : artistById.get(trackById.get(id)?.artistIds[0]);
  if (!seedArtist) return [];
  const pool = C.tracks.filter((t) => {
    const g = artistById.get(t.artistIds[0]).genre;
    return g === seedArtist.genre || (t.popularity > 75 && t.id % 3 === 0);
  });
  return pool.sort((x, y) => ((x.id * 2654435761) % 1000) - ((y.id * 2654435761) % 1000)).slice(0, 40);
}

function search(qs) {
  const q = (qs.get('query') || '').toLowerCase().trim();
  const words = q.split(/\s+/).filter(Boolean);
  const hit = (s) => words.every((w) => s.toLowerCase().includes(w));
  const tracks = C.tracks.filter((t) => hit(`${t.title} ${artistById.get(t.artistIds[0]).name} ${t.isrc}`)).sort((a, b) => b.popularity - a.popularity);
  const albums = C.albums.filter((a) => hit(`${a.title} ${artistById.get(a.artistId).name} ${a.upc}`)).sort((a, b) => b.popularity - a.popularity);
  const artists = C.artists.filter((a) => hit(a.name)).sort((a, b) => b.popularity - a.popularity);
  const playlists = C.playlists.filter((p) => hit(`${p.title} ${p.description}`));
  const limit = Math.min(Number(qs.get('limit') || 20), 50);
  const topHits = [];
  if (artists[0] && artists[0].name.toLowerCase().includes(q)) topHits.push({ type: 'ARTISTS', value: tArtist(artists[0]) });
  else if (tracks[0]) topHits.push({ type: 'TRACKS', value: tTrack(tracks[0]) });
  return {
    topHits,
    artists: { limit, offset: 0, totalNumberOfItems: artists.length, items: artists.slice(0, limit).map(tArtist) },
    albums: { limit, offset: 0, totalNumberOfItems: albums.length, items: albums.slice(0, limit).map(tAlbum) },
    tracks: { limit, offset: 0, totalNumberOfItems: tracks.length, items: tracks.slice(0, limit).map(tTrack) },
    playlists: { limit, offset: 0, totalNumberOfItems: playlists.length, items: playlists.slice(0, limit).map(tPlaylist) },
  };
}

function pageFor(name) {
  if (name === 'explore') {
    const recent = [...C.albums].sort((a, b) => b.releaseDate.localeCompare(a.releaseDate)).slice(0, 14);
    const trending = [...C.tracks].sort((a, b) => b.popularity - a.popularity).slice(0, 20);
    return {
      title: 'Explore',
      rows: [
        { modules: [{ type: 'PAGE_LINKS_CLOUD', title: 'Genres', pagedList: { items: Object.entries(C.genres).map(([k, v]) => ({ title: v, apiPath: `pages/genre_${k}`, imageId: uuidFrom(hashNum(k)) })) } }] },
        { modules: [{ type: 'PLAYLIST_LIST', title: 'Editors’ picks', pagedList: { items: C.playlists.map(tPlaylist), totalNumberOfItems: C.playlists.length } }] },
        { modules: [{ type: 'ALBUM_LIST', title: 'New albums', pagedList: { items: recent.map(tAlbum), totalNumberOfItems: recent.length } }] },
        { modules: [{ type: 'TRACK_LIST', title: 'Trending right now', pagedList: { items: trending.map(tTrack), totalNumberOfItems: trending.length } }] },
      ],
    };
  }
  const g = /^genre_(\w+)$/.exec(name)?.[1];
  if (g && C.genres[g]) {
    const arts = C.artists.filter((a) => a.genre === g);
    const albs = C.albums.filter((a) => artistById.get(a.artistId).genre === g);
    const trks = C.tracks.filter((t) => artistById.get(t.artistIds[0]).genre === g).sort((a, b) => b.popularity - a.popularity).slice(0, 20);
    return {
      title: C.genres[g],
      rows: [
        { modules: [{ type: 'PLAYLIST_LIST', title: `${C.genres[g]} playlists`, pagedList: { items: C.playlists.filter((p) => p.genre === g || !p.genre).map(tPlaylist) } }] },
        { modules: [{ type: 'TRACK_LIST', title: 'Popular tracks', pagedList: { items: trks.map(tTrack) } }] },
        { modules: [{ type: 'ALBUM_LIST', title: 'Albums', pagedList: { items: albs.map(tAlbum) } }] },
        { modules: [{ type: 'ARTIST_LIST', title: 'Artists', pagedList: { items: arts.map(tArtist) } }] },
      ],
    };
  }
  return null;
}

function tidalProxy(p, qs, res) {
  let m;
  if (p === '/v2/search') return json(res, search(qs));
  if ((m = /^\/v1\/tracks\/(\d+)\/playbackinfo$/.exec(p))) {
    const t = trackById.get(Number(m[1]));
    if (!t) return json(res, { status: 404 }, 404);
    const manifest = Buffer.from(JSON.stringify({ mimeType: 'audio/mp4', codecs: 'mp4a.40.2', encryptionType: 'NONE', urls: [`${BASE}/cdn/audio/${t.id}.m4a?token=mock`] })).toString('base64');
    return json(res, { trackId: t.id, audioQuality: qs.get('audioquality'), manifestMimeType: 'application/vnd.tidal.bts', manifest });
  }
  if ((m = /^\/v1\/tracks\/(\d+)$/.exec(p))) {
    const t = trackById.get(Number(m[1]));
    return t ? json(res, tTrack(t)) : json(res, { status: 404, userMessage: 'Not found' }, 404);
  }
  if (p === '/v1/tracks' && qs.get('isrc')) return json(res, paged(C.tracks.filter((t) => t.isrc === qs.get('isrc')).map(tTrack), qs));
  if (p === '/v1/albums' && qs.get('upc')) return json(res, paged(C.albums.filter((a) => a.upc.replace(/^0+/, '') === qs.get('upc').replace(/^0+/, '')).map(tAlbum), qs));
  if ((m = /^\/v1\/albums\/(\d+)$/.exec(p))) {
    const a = albumById.get(Number(m[1]));
    return a ? json(res, tAlbum(a)) : json(res, { status: 404 }, 404);
  }
  if ((m = /^\/v1\/albums\/(\d+)\/items$/.exec(p))) {
    const a = albumById.get(Number(m[1]));
    return a ? json(res, paged(wrapItems(a.trackIds.map((id) => trackById.get(id))), qs)) : json(res, { status: 404 }, 404);
  }
  if ((m = /^\/v1\/albums\/(\d+)\/review$/.exec(p))) {
    const a = albumById.get(Number(m[1]));
    if (!a || a.id % 3) return json(res, { status: 404 }, 404);
    return json(res, { text: `On “${a.title}”, [wimpLink artistId="${a.artistId}"]${artistById.get(a.artistId).name}[/wimpLink] trades polish for warmth — the kind of record that sounds like a room with the windows open.` });
  }
  if ((m = /^\/v1\/artists\/(\d+)$/.exec(p))) {
    const a = artistById.get(Number(m[1]));
    return a ? json(res, tArtist(a)) : json(res, { status: 404 }, 404);
  }
  if ((m = /^\/v1\/artists\/(\d+)\/bio$/.exec(p))) {
    const a = artistById.get(Number(m[1]));
    return a ? json(res, { text: `${a.name} make ${C.genres[a.genre].toLowerCase()} music that feels like a postcard from somewhere you haven’t been yet. (This artist is fictional — Tidepool’s demo catalog.)` }) : json(res, {}, 404);
  }
  if ((m = /^\/v1\/artists\/(\d+)\/toptracks$/.exec(p))) {
    const id = Number(m[1]);
    return json(res, paged(C.tracks.filter((t) => t.artistIds.includes(id)).sort((a, b) => b.popularity - a.popularity).map(tTrack), qs));
  }
  if ((m = /^\/v1\/artists\/(\d+)\/albums$/.exec(p))) {
    const id = Number(m[1]);
    const f = qs.get('filter');
    let list = C.albums.filter((a) => a.artistId === id);
    if (f === 'EPSANDSINGLES') list = list.filter((a) => a.type !== 'ALBUM');
    else if (f === 'COMPILATIONS') list = [];
    else list = list.filter((a) => a.type === 'ALBUM');
    return json(res, paged(list.sort((a, b) => b.releaseDate.localeCompare(a.releaseDate)).map(tAlbum), qs));
  }
  if ((m = /^\/v1\/artists\/(\d+)\/similar$/.exec(p))) {
    const a = artistById.get(Number(m[1]));
    return a ? json(res, paged(similarArtists(a).map(tArtist), qs)) : json(res, {}, 404);
  }
  if ((m = /^\/v1\/(?:artists|tracks)\/(\d+)\/radio$/.exec(p))) return json(res, paged([], qs));
  if ((m = /^\/v1\/playlists\/([\w-]+)$/.exec(p))) {
    const pl = playlistById.get(m[1]);
    return pl ? json(res, tPlaylist(pl)) : json(res, { status: 404 }, 404);
  }
  if ((m = /^\/v1\/playlists\/([\w-]+)\/items$/.exec(p))) {
    const pl = playlistById.get(m[1]);
    return pl ? json(res, paged(wrapItems(pl.trackIds.map((id) => trackById.get(id))), qs)) : json(res, { status: 404 }, 404);
  }
  if (p === '/v1/pages/mix') {
    const mixId = qs.get('mixId') || '';
    const tracks = mixTracks(mixId);
    if (!tracks.length) return json(res, { status: 404 }, 404);
    const m2 = /^0([ab])([0-9a-f]+)mix$/.exec(mixId);
    const seed = m2[1] === 'a' ? artistById.get(parseInt(m2[2], 16))?.name : trackById.get(parseInt(m2[2], 16))?.title;
    return json(res, {
      title: `${seed} Mix`,
      rows: [
        { modules: [{ type: 'MIX_HEADER', mix: { id: mixId, title: `${seed} Mix`, subTitle: 'A mix inspired by what you love', images: mixImage(mixId), mixType: 'TRACK_MIX' } }] },
        { modules: [{ type: 'TRACK_LIST', title: '', pagedList: { items: tracks.map(tTrack), totalNumberOfItems: tracks.length } }] },
      ],
    });
  }
  if ((m = /^\/v1\/mixes\/([\w-]+)\/items$/.exec(p))) return json(res, paged(wrapItems(mixTracks(m[1])), qs));
  if ((m = /^\/v1\/pages\/([\w-]+)$/.exec(p))) {
    const pg = pageFor(m[1]);
    return pg ? json(res, pg) : json(res, { status: 404 }, 404);
  }
  return json(res, { status: 404, userMessage: `mock: no route for ${p}` }, 404);
}

/* ------------------------------------------------------------------ Navidrome library */
// Two Navidrome libraries, like a household that keeps one person's downloads apart:
// 1 "Music Library" (everyone) and 2 "Second Library" (only adam). tidarr2 saves into library 2.
const LIBRARIES = { 1: 'Music Library', 2: 'Second Library' };
const USERS = {
  adam: { id: 'u-adam', name: 'Adam', password: 'tidepool', isAdmin: true, libs: [1, 2] },
  sarah: { id: 'u-sarah', name: 'Sarah', password: 'tidepool', isAdmin: false, libs: [1] },
};
const MOCK_GENRES = ['Indie', 'Electronic', 'Folk', 'Jazz', 'Hip-Hop', 'Ambient'];
const library = new Map(); // "<lib>:<tidal track id>" -> nd song
function ndSong(t, lib = 1) {
  const al = albumById.get(t.albumId);
  const ar = artistById.get(t.artistIds[0]);
  return {
    id: `nd${t.id.toString(36)}${lib === 1 ? '' : `l${lib}`}`,
    title: t.version ? `${t.title} (${t.version})` : t.title,
    artist: t.artistIds.map((id) => artistById.get(id).name).join(' feat. '),
    artistId: `nda${ar.id.toString(36)}`,
    album: al.version ? `${al.title} (${al.version})` : al.title,
    albumId: `ndb${al.id.toString(36)}`,
    coverArt: `ndb${al.id.toString(36)}`,
    suffix: 'm4a',
    contentType: 'audio/mp4',
    bitRate: 256,
    albumArtists: [{ id: `nda${ar.id.toString(36)}`, name: ar.name }],
    displayAlbumArtist: ar.name,
    duration: t.duration,
    track: t.trackNumber,
    discNumber: 1,
    year: Number(al.releaseDate.slice(0, 4)),
    isrc: [t.isrc],
    playCount: 0,
    genre: MOCK_GENRES[al.id % MOCK_GENRES.length],
    replayGain: { trackGain: -6.5, albumGain: -7.1, trackPeak: 0.98, albumPeak: 0.99 },
    created: new Date(Date.now() - (al.id % 40) * 86400000).toISOString(),
    _tidal: t.id,
    _lib: lib,
  };
}
function addToLibrary(trackIds, lib = 1) {
  for (const id of trackIds) {
    const t = trackById.get(id);
    if (t && !library.has(`${lib}:${id}`)) library.set(`${lib}:${id}`, ndSong(t, lib));
  }
}
// Seed: ~35% of albums fully, a few partially
C.albums.forEach((a, i) => {
  if (i % 3 === 0) addToLibrary(a.trackIds);
  else if (i % 11 === 5) addToLibrary(a.trackIds.slice(0, Math.ceil(a.trackIds.length / 2)));
});
const playlistsNd = new Map();
// A couple of hand-made playlists, so "Add to a playlist" has somewhere to add to.
{
  const seed = [...library.values()].map((s) => s.id);
  const mk = (id, name, owner, ids) => playlistsNd.set(id, { id, name, owner, songCount: ids.length, entry: [...ids] });
  mk('ndp-seed-1', 'Road trip', 'sarah', seed.filter((_, i) => i % 7 === 0).slice(0, 12));
  mk('ndp-seed-2', 'Sunday morning', 'sarah', seed.filter((_, i) => i % 11 === 3).slice(0, 6));
  mk('ndp-seed-3', 'Workout', 'adam', seed.filter((_, i) => i % 5 === 1).slice(0, 10));
}
const plays = { sarah: new Map(), adam: new Map() };
[...library.values()].forEach((s, i) => {
  if (i % 4 === 0) plays.sarah.set(s.albumId, (plays.sarah.get(s.albumId) ?? 0) + 3 + (i % 7));
  if (i % 5 === 0) plays.adam.set(s.albumId, (plays.adam.get(s.albumId) ?? 0) + 2 + (i % 5));
});
const starred = { sarah: [...library.values()].filter((_, i) => i % 9 === 0).slice(0, 8).map((s) => s.id), adam: [] };
const ratings = { sarah: new Map(), adam: new Map() };
const playQueues = {};

function ndAuth(params) {
  const u = USERS[params.get('u')];
  if (!u) return null;
  const t = params.get('t');
  const s = params.get('s');
  if (t && s && md5(u.password + s) === t) return params.get('u');
  if (params.get('p') === u.password) return params.get('u');
  return null;
}
function ndOk(res, body) {
  json(res, { 'subsonic-response': { status: 'ok', version: '1.16.1', type: 'navidrome', serverVersion: '0.65.0 (mock)', openSubsonic: true, ...body } });
}
function ndFail(res, code, message) {
  json(res, { 'subsonic-response': { status: 'failed', version: '1.16.1', error: { code, message } } });
}
function albumsFrom(songs) {
  const map = new Map();
  for (const s of songs) {
    const a = map.get(s.albumId) ?? { id: s.albumId, name: s.album, artist: s.displayAlbumArtist, artistId: s.artistId, coverArt: s.coverArt, songCount: 0, duration: 0, year: s.year, genre: s.genre, created: s.created };
    a.songCount++;
    a.duration += s.duration;
    map.set(s.albumId, a);
  }
  return [...map.values()];
}
const strip = ({ _tidal, _lib, ...s }) => s;
const nowPlaying = new Map();
const bookmarks = {};
const radios = new Map([['rs1', { id: 'rs1', name: 'Mock FM', streamUrl: 'http://127.0.0.1:9400/radio/mock.mp3', homePageUrl: 'https://example.com' }]]);

/* A small version of Navidrome's smart playlist rules, enough to try the editor against. */
function evaluateSmart(rules, user, songs) {
  const stars = new Set(starred[user] ?? []);
  const rate = ratings[user] ?? new Map();
  const value = (s, f) => {
    switch (f) {
      case 'title': return s.title;
      case 'artist': case 'albumartist': return s.artist;
      case 'album': return s.album;
      case 'genre': return s.genre;
      case 'year': return s.year;
      case 'duration': return s.duration;
      case 'tracknumber': return s.track;
      case 'loved': return stars.has(s.id);
      case 'rating': return rate.get(s.id) ?? 0;
      case 'playcount': return (s.id.charCodeAt(s.id.length - 1) % 7);
      case 'dateadded': return s.created;
      case 'lastplayed': return (s.id.charCodeAt(s.id.length - 1) % 7) ? new Date(Date.now() - (s.id.charCodeAt(2) % 60) * 86400000).toISOString() : null;
      case 'filetype': return s.suffix;
      case 'bitrate': return s.bitRate;
      default: return null;
    }
  };
  const days = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 86400000 : Infinity);
  const test = (node, s) => {
    const [op, body] = Object.entries(node)[0];
    if (op === 'all') return body.every((c) => test(c, s));
    if (op === 'any') return body.some((c) => test(c, s));
    const [f, want] = Object.entries(body)[0];
    if (op === 'inPlaylist' || op === 'notInPlaylist') {
      const pl = playlistsNd.get(want.id);
      const inIt = !!pl && pl.entry.includes(s.id);
      return op === 'inPlaylist' ? inIt : !inIt;
    }
    const v = value(s, f);
    const str = String(v ?? '').toLowerCase();
    const w = typeof want === 'string' ? want.toLowerCase() : want;
    switch (op) {
      case 'is': return typeof v === 'boolean' ? v === !!want : str === String(w).toLowerCase();
      case 'isNot': return typeof v === 'boolean' ? v !== !!want : str !== String(w).toLowerCase();
      case 'contains': return str.includes(w);
      case 'notContains': return !str.includes(w);
      case 'startsWith': return str.startsWith(w);
      case 'endsWith': return str.endsWith(w);
      case 'gt': return Number(v) > Number(want);
      case 'lt': return Number(v) < Number(want);
      case 'inTheRange': return Number(v) >= Number(want[0]) && Number(v) <= Number(want[1]);
      case 'inTheLast': return days(v) <= Number(want);
      case 'notInTheLast': return days(v) > Number(want);
      case 'before': return v && Date.parse(v) < Date.parse(want);
      case 'after': return v && Date.parse(v) > Date.parse(want);
      default: return false;
    }
  };
  let out = songs.filter((s) => test(rules.all ? { all: rules.all } : { any: rules.any ?? [] }, s));
  const keys = (rules.sort || 'title').split(',').map((k) => ({ desc: k.startsWith('-'), f: k.replace(/^[+-]/, '') }));
  if (rules.order === 'desc') keys.forEach((k) => (k.desc = !k.desc));
  if (keys[0]?.f === 'random') out = out.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  else out.sort((a, b) => { for (const k of keys) { const x = value(a, k.f) ?? ''; const y = value(b, k.f) ?? ''; if (x < y) return k.desc ? 1 : -1; if (x > y) return k.desc ? -1 : 1; } return 0; });
  const limit = rules.limit || (rules.limitPercent ? Math.max(1, Math.floor((out.length * rules.limitPercent) / 100)) : 0);
  return limit ? out.slice(0, limit) : out;
}

/* Navidrome's own REST API (JWT "x-nd-authorization"), just the playlist and user parts. */
const ndJwt = new Map([['jwt-mock-adam', 'adam'], ['jwt-mock-sarah', 'sarah']]);
async function navidromeNative(req, res, p) {
  const auth = String(req.headers['x-nd-authorization'] || '').replace(/^Bearer /, '');
  const who = ndJwt.get(auth);
  if (!who) return json(res, { error: 'Not authenticated' }, 401);
  res.setHeader('x-nd-authorization', `Bearer ${auth}`);
  const native = (pl) => ({ id: pl.id, name: pl.name, comment: pl.comment ?? '', public: !!pl.public, ownerId: USERS[pl.owner]?.id, ownerName: pl.owner, songCount: pl.entry.length, duration: 0, rules: pl.rules ?? null, evaluatedAt: null });
  // Artists, with Navidrome 0.61+ picture upload (kept in memory; served by getCoverArt ar-<id>).
  if (p === '/navidrome/api/artist' && req.method === 'GET') return json(res, mockNdArtists());
  const am = /^\/navidrome\/api\/artist\/([^/]+)(\/image)?$/.exec(p);
  if (am) {
    const id = decodeURIComponent(am[1]);
    const a = mockNdArtists().find((x) => x.id === id);
    if (!a) return json(res, { error: 'not found' }, 404);
    if (!am[2] && req.method === 'GET') return json(res, a);
    if (am[2] && req.method === 'POST') {
      if (process.env.MOCK_ND_OLD === '1') return json(res, { error: 'not found' }, 404);
      const raw = await readBodyBuffer(req);
      const type = /multipart\/form-data; boundary=(.+)$/.exec(String(req.headers['content-type'] || ''));
      if (!type || !raw.includes('name="image"')) return json(res, { error: 'missing image file' }, 400);
      const start = raw.indexOf('\r\n\r\n') + 4;
      const end = raw.lastIndexOf(`\r\n--${type[1]}`);
      artistUploads.set(id, raw.subarray(start, end));
      return json(res, { status: 'ok' });
    }
  }
  if (p === '/navidrome/api/user' && req.method === 'GET') return json(res, Object.entries(USERS).map(([userName, u]) => ({ id: u.id, userName, name: u.name, isAdmin: u.isAdmin })));
  if (p === '/navidrome/api/playlist' && req.method === 'GET') return json(res, [...playlistsNd.values()].filter((pl) => USERS[who].isAdmin || pl.owner === who || pl.public).map(native));
  if (p === '/navidrome/api/playlist' && req.method === 'POST') {
    const b = JSON.parse(await readBody(req));
    const id = `ndp-${Math.random().toString(36).slice(2, 10)}`;
    playlistsNd.set(id, { id, name: b.name, comment: b.comment, public: !!b.public, owner: who, entry: [], rules: b.rules ?? null });
    return json(res, { id });
  }
  const m = /^\/navidrome\/api\/playlist\/([^/]+)$/.exec(p);
  if (m) {
    const pl = playlistsNd.get(decodeURIComponent(m[1]));
    if (!pl) return json(res, { error: 'not found' }, 404);
    if (!USERS[who].isAdmin && pl.owner !== who) return json(res, { error: 'not authorized' }, 403);
    if (req.method === 'GET') return json(res, native(pl));
    if (req.method === 'DELETE') {
      playlistsNd.delete(pl.id);
      return json(res, {});
    }
    if (req.method === 'PUT') {
      const b = JSON.parse(await readBody(req));
      if (b.ownerId) {
        if (!USERS[who].isAdmin) return json(res, { error: 'not authorized' }, 403);
        pl.owner = Object.entries(USERS).find(([, u]) => u.id === b.ownerId)?.[0] ?? pl.owner;
      }
      for (const k of ['name', 'comment', 'public', 'rules']) if (b[k] !== undefined) pl[k] = b[k];
      return json(res, {});
    }
  }
  return json(res, { error: 'mock: not found' }, 404);
}

const artistUploads = new Map(); // nd artist id -> image bytes
function mockNdArtists() {
  const map = new Map();
  for (const s of library.values()) {
    const a = map.get(s.artistId) ?? { id: s.artistId, name: s.displayAlbumArtist, albumCount: 0, songCount: 0, missing: false, _al: new Set() };
    a._al.add(s.albumId);
    a.albumCount = a._al.size;
    a.songCount++;
    map.set(s.artistId, a);
  }
  return [...map.values()].map(({ _al, ...a }) =>
    artistUploads.has(a.id) ? { ...a, uploadedImage: `${a.id}.jpg`, imageHash: createHash('md5').update(artistUploads.get(a.id)).digest('hex') } : { ...a, imageAbsent: true },
  );
}

function navidromeRest(method, params, res, req) {
  const user = ndAuth(params);
  if (method === 'ping' && !params.get('u')) return ndOk(res, {});
  if (!user) return ndFail(res, 40, 'Wrong username or password');
  const libs = USERS[user]?.libs ?? [1];
  const folder = params.get('musicFolderId') ? Number(params.get('musicFolderId')) : null;
  const songs = [...library.values()].filter((s) => libs.includes(s._lib) && (folder === null || s._lib === folder));
  switch (method) {
    case 'ping':
      return ndOk(res, {});
    case 'getMusicFolders':
      return ndOk(res, { musicFolders: { musicFolder: libs.map((id) => ({ id, name: LIBRARIES[id] })) } });
    case 'getUser':
      return ndOk(res, { user: { username: params.get('username'), adminRole: USERS[params.get('username')]?.isAdmin ?? false } });
    case 'search3': {
      const q = (params.get('query') || '').replace(/"/g, '').toLowerCase().trim();
      const words = q.split(/\s+/).filter(Boolean);
      const matches = q ? songs.filter((s) => words.every((w) => `${s.title} ${s.artist} ${s.album}`.toLowerCase().includes(w))) : songs;
      const off = Number(params.get('songOffset') || 0);
      const cnt = Number(params.get('songCount') ?? 20);
      return ndOk(res, { searchResult3: { song: matches.slice(off, off + cnt).map(({ _tidal, _lib, ...s }) => s), album: albumsFrom(matches).slice(0, Number(params.get('albumCount') ?? 20)), artist: [] } });
    }
    case 'getAlbumList2': {
      const type = params.get('type');
      const counts = plays[user] ?? new Map();
      const stars = new Set(starred[user] ?? []);
      let albums = albumsFrom(songs).map((a) => ({ ...a, playCount: counts.get(a.id) ?? 0, starred: stars.has(a.id) ? new Date().toISOString() : undefined, userRating: ratings[user]?.get(a.id) }));
      if (type === 'frequent') albums = albums.filter((a) => a.playCount).sort((a, b) => b.playCount - a.playCount);
      else if (type === 'recent') albums = albums.filter((a) => a.playCount).slice(0, 12);
      else if (type === 'newest') albums.sort((a, b) => b.created.localeCompare(a.created));
      else if (type === 'alphabeticalByName') albums.sort((a, b) => a.name.localeCompare(b.name));
      else if (type === 'alphabeticalByArtist') albums.sort((a, b) => a.artist.localeCompare(b.artist));
      else if (type === 'byYear') albums.sort((a, b) => b.year - a.year);
      else if (type === 'byGenre') albums = albums.filter((a) => a.genre === params.get('genre'));
      else if (type === 'starred') albums = albums.filter((a) => a.starred);
      else if (type === 'highest') albums = albums.filter((a) => a.userRating).sort((a, b) => b.userRating - a.userRating);
      else if (type === 'random') albums.sort(() => Math.random() - 0.5);
      const off = Number(params.get('offset') || 0);
      return ndOk(res, { albumList2: { album: albums.slice(off, off + Number(params.get('size') || 20)) } });
    }
    case 'getGenres': {
      const genres = MOCK_GENRES.map((g) => ({ value: g, songCount: songs.filter((s) => s.genre === g).length, albumCount: albumsFrom(songs.filter((s) => s.genre === g)).length })).filter((g) => g.songCount);
      return ndOk(res, { genres: { genre: genres } });
    }
    case 'getSongsByGenre':
      return ndOk(res, { songsByGenre: { song: songs.filter((s) => s.genre === params.get('genre')).slice(0, Number(params.get('count') || 10)).map(strip) } });
    case 'setRating': {
      (ratings[user] ??= new Map()).set(params.get('id'), Number(params.get('rating')));
      return ndOk(res, {});
    }
    case 'deletePlaylist':
      playlistsNd.delete(params.get('id'));
      return ndOk(res, {});
    case 'getPlayQueue': {
      const q = playQueues[user];
      if (!q) return ndOk(res, {});
      return ndOk(res, { playQueue: { current: q.current, position: q.position, entry: q.ids.map((id) => songs.find((s) => s.id === id)).filter(Boolean).map(strip) } });
    }
    case 'savePlayQueue':
      playQueues[user] = { ids: params.getAll('id'), current: params.get('current'), position: Number(params.get('position') || 0) };
      return ndOk(res, {});
    case 'getStarred2': {
      const ids = new Set(starred[user] ?? []);
      const now = new Date().toISOString();
      const artists = new Map();
      for (const s of songs) if (ids.has(s.artistId)) artists.set(s.artistId, { id: s.artistId, name: s.displayAlbumArtist, starred: now });
      return ndOk(res, {
        starred2: {
          song: songs.filter((s) => ids.has(s.id)).map(({ _tidal, _lib, ...s }) => ({ ...s, starred: now })),
          album: albumsFrom(songs).filter((a) => ids.has(a.id)).map((a) => ({ ...a, starred: now })),
          artist: [...artists.values()],
        },
      });
    }
    case 'startScan':
      return ndOk(res, { scanStatus: { scanning: false, count: library.size } });
    case 'getScanStatus':
      return ndOk(res, { scanStatus: { scanning: false, count: library.size } });
    case 'getPlaylists':
      return ndOk(res, {
        playlists: {
          playlist: [...playlistsNd.values()]
            .filter((p) => p.owner === user || p.public)
            .map(({ entry, rules, ...p }) => ({ ...p, ...(rules ? { readonly: true, validUntil: new Date(Date.now() + 5000).toISOString() } : {}), songCount: entry.length, coverArt: songs.find((x) => x.id === entry[0])?.coverArt })),
        },
      });
    case 'getPlaylist': {
      const p = playlistsNd.get(params.get('id'));
      if (!p) return ndFail(res, 70, 'Not found');
      if (p.rules && p.owner === user) p.entry = evaluateSmart(p.rules, user, songs).map((x) => x.id);
      const { rules, ...rest } = p;
      const extra = rules ? { readonly: true, validUntil: new Date(Date.now() + 5000).toISOString() } : {};
      return ndOk(res, { playlist: { ...rest, ...extra, songCount: p.entry.length, entry: p.entry.map((id) => songs.find((s) => s.id === id)).filter(Boolean) } });
    }
    case 'createPlaylist': {
      const id = params.get('playlistId') || `ndp${playlistsNd.size + 1}`;
      const existing = playlistsNd.get(id);
      const entry = params.getAll('songId');
      const p = { id, name: params.get('name') || existing?.name || 'Playlist', owner: user, songCount: entry.length, entry, changed: new Date().toISOString() };
      playlistsNd.set(id, p);
      return ndOk(res, { playlist: { ...p, entry: [] } });
    }
    case 'updatePlaylist': {
      const p = playlistsNd.get(params.get('playlistId'));
      if (!p) return ndFail(res, 70, 'Not found');
      const drop = new Set(params.getAll('songIndexToRemove').map(Number));
      if (drop.size) p.entry = p.entry.filter((_, i) => !drop.has(i));
      for (const sid of params.getAll('songIdToAdd')) p.entry.push(sid);
      if (params.get('name')) p.name = params.get('name');
      if (params.has('comment')) p.comment = params.get('comment');
      if (params.has('public')) p.public = params.get('public') === 'true';
      p.songCount = p.entry.length;
      p.changed = new Date().toISOString();
      return ndOk(res, {});
    }
    case 'getAlbum': {
      const tracks = songs.filter((s) => s.albumId === params.get('id')).sort((a, b) => a.track - b.track);
      if (!tracks.length) return ndFail(res, 70, 'Album not found');
      return ndOk(res, { album: { ...albumsFrom(tracks)[0], song: tracks.map(strip) } });
    }
    case 'getSong': {
      const s = songs.find((x) => x.id === params.get('id'));
      return s ? ndOk(res, { song: strip(s) }) : ndFail(res, 70, 'Song not found');
    }
    case 'getArtists': {
      const map = new Map();
      for (const s of songs) {
        const a = map.get(s.artistId) ?? { id: s.artistId, name: s.displayAlbumArtist, albumCount: 0, _albums: new Set() };
        a._albums.add(s.albumId);
        a.albumCount = a._albums.size;
        map.set(s.artistId, a);
      }
      const all = [...map.values()].map(({ _albums, ...a }) => a).sort((a, b) => a.name.localeCompare(b.name));
      const index = [];
      for (const a of all) {
        const k = a.name[0].toUpperCase();
        let i = index.find((x) => x.name === k);
        if (!i) index.push((i = { name: k, artist: [] }));
        i.artist.push(a);
      }
      return ndOk(res, { artists: { ignoredArticles: 'The', index } });
    }
    case 'getArtist': {
      const id = params.get('id');
      const own = songs.filter((s) => s.artistId === id);
      if (!own.length) return ndFail(res, 70, 'Artist not found');
      const album = albumsFrom(own);
      return ndOk(res, { artist: { id, name: own[0].displayAlbumArtist, albumCount: album.length, album } });
    }
    case 'getArtistInfo2':
      return ndOk(res, { artistInfo2: { biography: 'A mock artist.', similarArtist: [] } });
    case 'getRandomSongs': {
      const n = Number(params.get('size') || 10);
      return ndOk(res, { randomSongs: { song: [...songs].sort(() => Math.random() - 0.5).slice(0, n).map(strip) } });
    }
    case 'getTopSongs': {
      const name = (params.get('artist') || '').toLowerCase();
      return ndOk(res, { topSongs: { song: songs.filter((s) => s.displayAlbumArtist.toLowerCase() === name).slice(0, Number(params.get('count') || 10)).map(strip) } });
    }
    case 'getSimilarSongs2':
      return ndOk(res, { similarSongs2: { song: [...songs].sort(() => Math.random() - 0.5).slice(0, Number(params.get('count') || 20)).map(strip) } });
    case 'star':
    case 'unstar': {
      const list = (starred[user] ??= []);
      for (const id of [...params.getAll('id'), ...params.getAll('albumId'), ...params.getAll('artistId')]) {
        const at = list.indexOf(id);
        if (method === 'star' && at < 0) list.push(id);
        if (method === 'unstar' && at >= 0) list.splice(at, 1);
      }
      return ndOk(res, {});
    }
    case 'scrobble': {
      const id = params.get('id');
      if (params.get('submission') === 'false' && id) nowPlaying.set(user, { id, at: Date.now(), player: params.get('c') || 'Tidepool' });
      return ndOk(res, {});
    }
    case 'getNowPlaying': {
      const entry = [];
      for (const [u, np] of nowPlaying) {
        const song = library.get(np.id);
        if (!song || Date.now() - np.at > 30 * 60_000) continue;
        entry.push({ ...strip(song), username: u, minutesAgo: Math.floor((Date.now() - np.at) / 60_000), playerId: 1, playerName: np.player });
      }
      return ndOk(res, { nowPlaying: { entry } });
    }
    case 'getSimilarSongs':
      return ndOk(res, { similarSongs: { song: [...songs].sort(() => Math.random() - 0.5).slice(0, Number(params.get('count') || 20)).map(strip) } });
    case 'getBookmarks':
      return ndOk(res, { bookmarks: { bookmark: [...(bookmarks[user] ?? new Map()).values()].map((b) => ({ ...b, entry: strip(library.get(b.id) ?? {}) })) } });
    case 'createBookmark': {
      (bookmarks[user] ??= new Map()).set(params.get('id'), { id: params.get('id'), position: Number(params.get('position') || 0), comment: params.get('comment') || '', username: user, created: new Date().toISOString(), changed: new Date().toISOString() });
      return ndOk(res, {});
    }
    case 'deleteBookmark':
      bookmarks[user]?.delete(params.get('id'));
      return ndOk(res, {});
    case 'getInternetRadioStations':
      return ndOk(res, { internetRadioStations: { internetRadioStation: [...radios.values()] } });
    case 'createInternetRadioStation': {
      const id = `rs${radios.size + 1}`;
      radios.set(id, { id, name: params.get('name'), streamUrl: params.get('streamUrl'), homePageUrl: params.get('homepageUrl') || undefined });
      return ndOk(res, {});
    }
    case 'updateInternetRadioStation': {
      const r = radios.get(params.get('id'));
      if (r) Object.assign(r, { name: params.get('name'), streamUrl: params.get('streamUrl'), homePageUrl: params.get('homepageUrl') || undefined });
      return ndOk(res, {});
    }
    case 'deleteInternetRadioStation':
      radios.delete(params.get('id'));
      return ndOk(res, {});
    case 'getLyricsBySongId': {
      const words = ['Salt on the window, light on the bay', 'We left the harbor at the end of the day', 'Hold the line, hold the line', 'The tide comes in on time', 'Lanterns on the water, one by one', 'Counting all the ferries till the night is done', 'Hold the line, hold the line', 'The tide comes in on time'];
      return ndOk(res, { lyricsList: { structuredLyrics: [{ synced: true, lang: 'eng', line: words.map((value, i) => ({ start: 4000 + i * 6000, value })) }] } });
    }
    case 'stream':
    case 'download': {
      const s = songs.find((x) => x.id === params.get('id'));
      if (!s) return ndFail(res, 70, 'Song not found');
      return serveAudio(req, res, s._tidal);
    }
    case 'getCoverArt': {
      const id = String(params.get('id') || 'x');
      const up = artistUploads.get(id.replace(/^ar-/, ''));
      if (up) {
        res.writeHead(200, { 'content-type': up[0] === 0x89 ? 'image/png' : 'image/jpeg', 'content-length': up.length });
        return res.end(up);
      }
      const seed = createHash('md5').update(id).digest('hex').slice(0, 20).replace(/(.{4})(?=.)/g, '$1/');
      const png = coverPng(seed, Math.min(Number(params.get('size') || 300), 640));
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': png.length });
      return res.end(png);
    }
    default:
      return ndOk(res, {});
  }
}

/* ------------------------------------------------------------------ tidarr queues */
// Two fake tidarrs, like a household with separate music folders: /tidarr (key mock-tidarr-key)
// and /tidarr2 (key mock-tidarr2-key), which saves into the mock's second Navidrome library.
const TIDARRS = {
  tidarr: { key: 'mock-tidarr-key', lib: 1, queue: [], sseClients: new Set(), working: false },
  tidarr2: { key: 'mock-tidarr2-key', lib: 2, queue: [], sseClients: new Set(), working: false },
};
const snapshot = (t) => JSON.stringify({ items: t.queue, isPaused: false, batchCount: 0, batchResumeAt: null });
const broadcast = (t) => {
  const s = snapshot(t);
  for (const c of t.sseClients) c.write(`data: ${s}\n\n`);
};
function tracksForItem(item) {
  const id = item.id;
  if (item.type === 'track') return [Number(id)];
  if (item.type === 'album') return albumById.get(Number(id))?.trackIds ?? [];
  if (item.type === 'playlist') return playlistById.get(id)?.trackIds ?? [];
  if (item.type === 'artist') return C.albums.filter((a) => a.artistId === Number(id)).flatMap((a) => a.trackIds);
  if (item.type === 'mix') return mixTracks(id).map((t) => t.id);
  return [];
}
async function work(t) {
  if (t.working) return;
  t.working = true;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const broadcastT = () => broadcast(t);
  try {
    for (;;) {
      const item = t.queue.find((q) => q.status === 'queue_download');
      if (!item) break;
      const ids = tracksForItem(item);
      await sleep(800);
      item.status = 'download';
      item.progress = { current: 0, total: Math.max(ids.length, 1) };
      broadcastT();
      for (let i = 0; i < item.progress.total; i++) {
        await sleep(item.progress.total > 20 ? 250 : 650);
        item.progress = { current: i + 1, total: item.progress.total };
        broadcastT();
      }
      item.status = 'processing';
      broadcastT();
      await sleep(1200);
      addToLibrary(ids, t.lib);
      item.status = 'finished';
      item.loading = false;
      broadcastT();
    }
  } finally {
    t.working = false;
  }
}

/* ------------------------------------------------------------------ Discogs */
const discogsReleases = C.albums.filter((a, i) => a.type === 'ALBUM' && i % 2 === 0).slice(0, 24).map((a, i) => ({
  id: 9000000 + a.id,
  title: a.title,
  artist: artistById.get(a.artistId).name + (i % 7 === 3 ? ' (2)' : ''),
  year: Number(a.releaseDate.slice(0, 4)),
  upc: i % 5 === 4 ? null : a.upc,
  tracks: a.numberOfTracks,
  format: i % 3 === 0 ? 'Vinyl' : 'CD',
}));
discogsReleases.push({ id: 9999001, title: 'Basement Tapes Vol. 2', artist: 'The Unfindables', year: 1994, upc: null, tracks: 9, format: 'Cassette' });

/* ------------------------------------------------------------------ http plumbing */
function json(res, body, status = 200) {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(s) });
  res.end(s);
}
function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => resolve(b));
  });
}
function readBodyBuffer(req) {
  return new Promise((resolve) => {
    const parts = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => resolve(Buffer.concat(parts)));
  });
}
function serveAudio(req, res, trackId) {
  const file = AUDIO[Number(trackId) % AUDIO.length];
  if (!file || !existsSync(file)) return json(res, {}, 404);
  const size = statSync(file).size;
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  const data = readFileSync(file);
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Number(range[2]) : size - 1;
    res.writeHead(206, { 'content-type': 'audio/mp4', 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    return res.end(data.subarray(start, end + 1));
  }
  res.writeHead(200, { 'content-type': 'audio/mp4', 'accept-ranges': 'bytes', 'content-length': size });
  res.end(data);
}

const media = createMediaLibrary(process.env.MOCK_MEDIA_DIR || '');

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, BASE);
  const p = u.pathname;
  const qs = u.searchParams;
  try {
    // ---------- tidarr
    const tm = /^\/(tidarr2?)(\/.*)$/.exec(p);
    if (tm) {
      const t = TIDARRS[tm[1]];
      const prefix = `/${tm[1]}`;
      const sub = tm[2];
      const { queue, sseClients } = t;
      const key = req.headers['x-api-key'] || qs.get('apikey');
      if (sub !== '/api/is-auth-active' && key !== t.key) return json(res, { error: true, message: 'Invalid API key' }, 403);
      if (sub.startsWith('/proxy/tidal/')) return tidalProxy(sub.slice('/proxy/tidal'.length), qs, res);
      if (sub === '/api/settings') return json(res, { noToken: false, parameters: { TIDARR_VERSION: `1.2.6 (mock ${tm[1]})` }, tiddl_config: { auth: { country_code: 'US', user_id: '1', token: 'MOCK-TOKEN-MUST-NOT-LEAK' }, download: { track_quality: 'max' } } });
      if (sub === '/api/queue/list') return json(res, { total: queue.length, offset: 0, limit: null, queue: [...queue].reverse() });
      if (sub === '/api/save' && req.method === 'POST') {
        const body = JSON.parse(await readBody(req));
        const item = { ...body.item, quality: body.item.quality || 'max' };
        const i = queue.findIndex((q) => q.id === item.id);
        if (i >= 0) queue.splice(i, 1);
        queue.push(item);
        broadcast(t);
        void work(t);
        res.writeHead(201).end();
        return;
      }
      if (sub === '/api/remove' && req.method === 'DELETE') {
        const body = JSON.parse(await readBody(req));
        const i = queue.findIndex((q) => q.id === body.id);
        if (i >= 0) queue.splice(i, 1);
        broadcast(t);
        res.writeHead(204).end();
        return;
      }
      if (sub === '/api/stream-processing') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        res.write(`data: ${snapshot(t)}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }
      const sign = /^\/api\/stream\/sign\/(\d+)$/.exec(sub);
      if (sign) return json(res, { url: `${prefix}/api/stream/play/${sign[1]}?exp=9999999999&sig=mock` });
      const play = /^\/api\/stream\/play\/(\d+)$/.exec(sub);
      if (play) return serveAudio(req, res, play[1]);
      return json(res, { error: 'mock tidarr: unknown route' }, 404);
    }
    // ---------- Navidrome
    if (p === '/navidrome/auth/login' && req.method === 'POST') {
      const { username, password } = JSON.parse(await readBody(req));
      const usr = USERS[username];
      if (!usr || usr.password !== password) return json(res, { error: 'Invalid username or password' }, 401);
      const salt = Math.random().toString(16).slice(2, 8);
      return json(res, { id: usr.id, name: usr.name, username, isAdmin: usr.isAdmin, token: `jwt-mock-${username}`, subsonicSalt: salt, subsonicToken: md5(usr.password + salt) });
    }
    if (p.startsWith('/navidrome/api/')) {
      const r = media.handle(req.method, p.slice('/navidrome'.length), qs);
      if (r) {
        if (r[1] === null) return res.writeHead(r[0]).end();
        return json(res, r[1], r[0]);
      }
      return navidromeNative(req, res, p);
    }
    if (p.startsWith('/navidrome/rest/')) {
      const method = p.slice('/navidrome/rest/'.length).replace(/\.view$/, '');
      const params = new URLSearchParams(qs);
      if (req.method === 'POST') for (const [k, v] of new URLSearchParams(await readBody(req))) params.append(k, v);
      return navidromeRest(method, params, res, req);
    }
    // ---------- an internet radio station (plays a mock song, with ICY metadata headers)
    if (p === '/radio/mock.mp3') {
      res.setHeader('icy-name', 'Mock FM');
      return serveAudio(req, res, '1');
    }
    // ---------- Tidal image CDN
    const img = /^\/resources\/images\/((?:[0-9a-f]+\/){4}[0-9a-f]+)\/(\d+)x\d+\.jpg$/.exec(p);
    if (img) {
      const png = coverPng(img[1], Number(img[2]));
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': png.length, 'cache-control': 'public, max-age=86400' });
      return res.end(png);
    }
    // ---------- audio CDN
    const aud = /^\/cdn\/audio\/(\d+)\.m4a$/.exec(p);
    if (aud) return serveAudio(req, res, aud[1]);
    // ---------- song.link
    if (p === '/songlink/links') {
      const target = qs.get('url') || '';
      const t = C.tracks[hashNum(target) % C.tracks.length];
      return json(res, {
        entityUniqueId: 'SPOTIFY_SONG::x',
        linksByPlatform: { tidal: { url: `https://listen.tidal.com/track/${t.id}`, entityUniqueId: `TIDAL_SONG::${t.id}` } },
        entitiesByUniqueId: { 'SPOTIFY_SONG::x': { title: t.title, artistName: artistById.get(t.artistIds[0]).name } },
      });
    }
    // ---------- Spotify embed
    const sp = /^\/spotify\/embed\/playlist\/(\w+)$/.exec(p);
    if (sp) {
      const pool = C.tracks.filter((t, i) => i % 5 === hashNum(sp[1]) % 5).slice(0, 22);
      const entity = {
        type: 'playlist',
        name: 'Road Trip Singalongs',
        uri: `spotify:playlist:${sp[1]}`,
        coverArt: { sources: [{ url: 'https://i.scdn.co/image/mock', width: 640 }] },
        trackList: [
          ...pool.map((t) => ({ title: t.title, subtitle: t.artistIds.map((id) => artistById.get(id).name).join(', '), duration: t.duration * 1000 + 700, isPlayable: true })),
          { title: 'A Song That Isn’t On Tidal', subtitle: 'Nobody You Know', duration: 201000 },
        ],
      };
      const html = `<!doctype html><html><head><title>Spotify Embed</title></head><body><div id="root"></div><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity } } } } })}</script></body></html>`;
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(html);
    }
    // ---------- Discogs
    if (p.startsWith('/discogs/')) {
      if (!/^Discogs token=\w+/.test(req.headers.authorization || '')) return json(res, { message: 'You must authenticate' }, 401);
      if (p === '/discogs/oauth/identity') return json(res, { id: 1, username: 'adam_on_vinyl' });
      if (/^\/discogs\/users\/[^/]+\/collection\/folders\/0\/releases$/.test(p)) {
        const page = Number(qs.get('page') || 1);
        const per = Number(qs.get('per_page') || 50);
        const slice = discogsReleases.slice((page - 1) * per, page * per);
        return json(res, {
          pagination: { page, pages: Math.ceil(discogsReleases.length / per), items: discogsReleases.length },
          releases: slice.map((r) => ({
            id: r.id,
            date_added: new Date().toISOString(),
            basic_information: { id: r.id, title: r.title, year: r.year, cover_image: `${BASE}/resources/images/${uuidFrom(r.id).replace(/-/g, '/')}/640x640.jpg`, artists: [{ name: r.artist }], formats: [{ name: r.format, descriptions: ['Album'] }] },
          })),
        });
      }
      const rel = /^\/discogs\/releases\/(\d+)$/.exec(p);
      if (rel) {
        const r = discogsReleases.find((x) => x.id === Number(rel[1]));
        if (!r) return json(res, {}, 404);
        return json(res, { identifiers: r.upc ? [{ type: 'Barcode', value: r.upc.replace(/(\d{1})(\d{5})(\d{5})(\d)/, '$1 $2 $3 $4') }] : [], tracklist: Array.from({ length: r.tracks }, () => ({ type_: 'track' })) });
      }
      return json(res, {}, 404);
    }
    // ---------- ListenBrainz
    const lb = /^\/listenbrainz\/1\/stats\/user\/[^/]+\/artists$/.exec(p);
    if (lb) return json(res, { payload: { artists: C.artists.filter((a) => a.genre === 'folk' || a.genre === 'indie').slice(0, 6).map((a, i) => ({ artist_name: a.name, listen_count: 120 - i * 15 })) } });
    if (p.startsWith('/listenbrainz/')) return json(res, { payload: { mbids: [] } });
    json(res, { error: 'mock: not found', path: p }, 404);
  } catch (err) {
    console.error(err);
    json(res, { error: String(err) }, 500);
  }
});

// A fake Denon receiver (UPnP renderer) for casting: add it in Admin → Speakers as localhost:9410.
if (process.env.MOCK_RENDERER !== '0') startRenderer({ port: Number(process.env.MOCK_RENDERER_PORT || 9410), name: 'Living Room' });

server.listen(PORT, () => {
  console.log(`🧪 Tidepool mock on ${BASE}  (artists ${C.artists.length}, albums ${C.albums.length}, tracks ${C.tracks.length}, in library ${library.size})`);
  console.log('   Navidrome users: adam / tidepool (admin), sarah / tidepool');
});
