#!/usr/bin/env node
// Builds a small music library of real (silent-ish) audio files with the tag problems
// library tools fix: an album split in two by a stray single download, a lower-quality
// duplicate, messy genre spellings, and an album with no genre. Needs ffmpeg.
//   node dev/scripts/make-media.mjs [dir]   (default dev/data/media)
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

export function makeMedia(root) {
  rmSync(root, { recursive: true, force: true });
  const song = (lib, rel, tags, codec = 'flac') => {
    const file = path.join(root, lib, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    const meta = Object.entries(tags).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]);
    const enc = codec === 'flac' ? ['-c:a', 'flac', '-sample_fmt', 's16'] : ['-c:a', 'aac', '-b:a', '128k'];
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${200 + rel.length * 7}:duration=${2 + (rel.length % 3)}`, ...enc, ...meta, file]);
  };
  const big = { album: 'Big Album', album_artist: 'Mara Quinn', artist: 'Mara Quinn', date: '2021', genre: 'Hip-Hop' };
  for (let i = 1; i <= 5; i++) song('Music', `Mara Quinn/Big Album/0${i} - Track ${i}.flac`, { ...big, title: `Track ${i}`, track: `${i}/6` });
  // A song fetched before the album: tagged with the featured artist as album artist, so Navidrome splits it off.
  song('Music', 'Mara Quinn feat. Elio Marsh/Big Album/03 - Track 3.m4a', { album: 'Big Album', album_artist: 'Mara Quinn feat. Elio Marsh', artist: 'Mara Quinn feat. Elio Marsh', title: 'Track 3', track: '3', genre: 'hip hop', date: '2021' }, 'm4a');
  song('Music', 'Mara Quinn feat. Elio Marsh/Big Album/06 - Track 6.flac', { album: 'Big Album', album_artist: 'Mara Quinn feat. Elio Marsh', artist: 'Mara Quinn feat. Elio Marsh', title: 'Track 6', track: '6', genre: 'hip hop', date: '2021' });
  // Genre mess.
  const quiet = { album: 'Quiet Songs', album_artist: 'The Low Tides', artist: 'The Low Tides', date: '2019' };
  song('Music', 'The Low Tides/Quiet Songs/01 - Drift.flac', { ...quiet, title: 'Drift', track: '1', genre: 'indie rock' });
  song('Music', 'The Low Tides/Quiet Songs/02 - Shore.flac', { ...quiet, title: 'Shore', track: '2', genre: 'Indie Rock' });
  song('Music', 'The Low Tides/Night Bus/01 - Night Bus.flac', { album: 'Night Bus', album_artist: 'The Low Tides', artist: 'The Low Tides', title: 'Night Bus', track: '1', date: '2022' });
  song('Music', 'Kestrel & Fox/Rhythm/01 - Pulse.flac', { album: 'Rhythm', album_artist: 'Kestrel & Fox', artist: 'Kestrel & Fox', title: 'Pulse', track: '1', genre: 'R&B' });
  song('Music', 'Kestrel & Fox/Rhythm/02 - Beat.flac', { album: 'Rhythm', album_artist: 'Kestrel & Fox', artist: 'Kestrel & Fox', title: 'Beat', track: '2', genre: 'RnB' });
  // Someone else's library with the same album: must never be merged with Music.
  song('Music-Allison', 'Mara Quinn/Big Album/01 - Track 1.flac', { ...big, title: 'Track 1', track: '1' });
  return root;
}

/**
 * Adam's real example (tags copied from his files, audio made up): one album Navidrome shows as
 * three because each copy carries a different MusicBrainz release, release date or none at all,
 * an edition that must stay separate, and a Discovery split between a bare and a tagged copy.
 */
export function addSplitAlbums(root) {
  const song = (rel, tags) => {
    const file = path.join(root, 'Music', rel);
    mkdirSync(path.dirname(file), { recursive: true });
    const meta = Object.entries(tags).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${300 + rel.length * 5}:duration=2`, '-c:a', 'flac', '-sample_fmt', 's16', ...meta, file]);
  };
  const cover = (rel) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x64', '-frames:v', '1', path.join(root, 'Music', rel)]);
  const dp = { artist: 'Daft Punk', album_artist: 'Daft Punk', album: 'Random Access Memories', genre: 'Electronic', MUSICBRAINZ_RELEASEGROUPID: 'aa997ea0-2936-40bd-884d-3af8a0e064dc', MUSICBRAINZ_ALBUMARTISTID: '056e4f3e-d505-4dad-8ec1-d04f521cbb56' };
  const cd = { ...dp, MUSICBRAINZ_ALBUMID: 'f6758afb-ecff-410e-8979-b131cfa3c6d3', DATE: '2013-05-17', ORIGINALDATE: '2013-05-17', TOTALTRACKS: '13' };
  song('Daft Punk/Random Access Memories [32JyYw]/05 - Instant Crush (feat. Julian Casablancas).flac', { ...cd, title: 'Instant Crush (feat. Julian Casablancas)', track: '5' });
  song('Daft Punk/Random Access Memories [32JyYw]/06 - Lose Yourself to Dance (feat. Pharrell Williams).flac', { ...cd, title: 'Lose Yourself to Dance (feat. Pharrell Williams)', track: '6' });
  cover('Daft Punk/Random Access Memories [32JyYw]/folder.jpg');
  const digital = { ...dp, MUSICBRAINZ_ALBUMID: '7d1b2d38-97e8-4fc7-b0fa-f275dcbea77a', DATE: '2023-05-12', ORIGINALDATE: '2013-05-17', TOTALTRACKS: '13' };
  song('Daft Punk/Random Access Memories [5RA0e1]/01 - Give Life Back to Music.flac', { ...digital, title: 'Give Life Back to Music', track: '1' });
  song('Daft Punk/Random Access Memories [5RA0e1]/02 - The Game of Love.flac', { ...digital, title: 'The Game of Love', track: '2' });
  song('Daft Punk/Random Access Memories [5RA0e1]/03 - Giorgio by Moroder.flac', { ...digital, title: 'Giorgio by Moroder', track: '3' });
  cover('Daft Punk/Random Access Memories [5RA0e1]/folder.jpg');
  song('Daft Punk/Random Access Memories [6DeHVX]/08 - Get Lucky (feat. Pharrell Williams and Nile Rodgers).flac', { artist: 'Daft Punk, Pharrell Williams, Nile Rodgers', album_artist: 'Daft Punk', album: 'Random Access Memories', DATE: '2013-05-20', title: 'Get Lucky (feat. Pharrell Williams and Nile Rodgers)', track: '8', TOTALTRACKS: '13', comment: 'https://github.com/afkarxyz/SpotiFLAC' });
  cover('Daft Punk/Random Access Memories [6DeHVX]/folder.jpg');
  song('Daft Punk/Random Access Memories (Drumless Edition)/01 - Give Life Back to Music (Drumless Edition).flac', { ...dp, album: 'Random Access Memories (Drumless Edition)', DATE: '2013-05-20', title: 'Give Life Back to Music (Drumless Edition)', track: '1' });
  song('Daft Punk/Discovery/01 - One More Time.flac', { artist: 'Daft Punk', album: 'Discovery', title: 'One More Time', track: '1', genre: 'House' });
  song('Daft Punk/Discovery [2001]/04 - Harder, Better, Faster, Stronger.flac', { artist: 'Daft Punk', album_artist: 'Daft Punk', album: 'Discovery', title: 'Harder, Better, Faster, Stronger', track: '4', genre: 'House', DATE: '2001-03-12', ORIGINALDATE: '2001-02-26', MUSICBRAINZ_ALBUMID: '098060d4-ba3c-469d-88b0-08642261c7ab' });
  return root;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  // node dev/scripts/make-media.mjs [dir] [--split]   (--split adds the split Daft Punk albums)
  const args = process.argv.slice(2);
  const dir = path.resolve(args.find((a) => !a.startsWith('--')) || 'dev/data/media');
  makeMedia(dir);
  if (args.includes('--split')) addSplitAlbums(dir);
  console.log(`Test library written to ${dir}. Start the mock with MOCK_MEDIA_DIR=${dir} and Tidepool with MEDIA_DIR=${dir}.`);
}
