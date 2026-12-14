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

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = path.resolve(process.argv[2] || 'dev/data/media');
  makeMedia(dir);
  console.log(`Test library written to ${dir}. Start the mock with MOCK_MEDIA_DIR=${dir} and Tidepool with MEDIA_DIR=${dir}.`);
}
