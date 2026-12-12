// Renders Tidepool's icons from one SVG source.  node dev/scripts/icons.mjs  (needs rsvg-convert)
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const pub = path.join(root, 'web/public');
const icons = path.join(pub, 'icons');
mkdirSync(icons, { recursive: true });
mkdirSync(path.join(root, 'assets'), { recursive: true });

function star(cx, cy, outer, inner, rot = -90) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = ((rot + i * 36) * Math.PI) / 180;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  let d = '';
  for (let i = 0; i < 10; i += 2) {
    const tip = pts[i];
    const ni = pts[(i + 1) % 10];
    const nt = pts[(i + 2) % 10];
    if (i === 0) d += `M ${tip[0].toFixed(2)} ${tip[1].toFixed(2)} `;
    const mid = [(ni[0] + nt[0]) / 2, (ni[1] + nt[1]) / 2];
    d += `Q ${ni[0].toFixed(2)} ${ni[1].toFixed(2)} ${mid[0].toFixed(2)} ${mid[1].toFixed(2)} L ${nt[0].toFixed(2)} ${nt[1].toFixed(2)} `;
  }
  return `${d}Z`;
}

// The pool rim (same organic shape as the in-app mark, 64-unit design scaled up).
const RIM =
  'M32 6.5c9.6 0 15.9 3.1 20.6 8.6 4.3 5 6.4 10.6 5.8 17.6-.6 7.2-3.4 12.6-8.6 16.9-5.1 4.3-10.8 7-18.4 6.7-7.7-.3-13.5-3.2-18.1-8.1C8.8 43.6 6.2 38 6.6 30.9c.4-7.1 3.4-12.3 8.4-16.6 4.8-4.1 10-7.8 17-7.8Z';

/** The mark on its own, in a 64x64 box. */
function mark({ detail = true } = {}) {
  return `
  <defs>
    <linearGradient id="water" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#11505d"/>
      <stop offset="1" stop-color="#072b35"/>
    </linearGradient>
    <linearGradient id="coral" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ff9a86"/>
      <stop offset="1" stop-color="#ff6458"/>
    </linearGradient>
    <filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.4"/></filter>
  </defs>
  <path d="${RIM}" fill="url(#water)" stroke="#86ebd4" stroke-width="4.2" stroke-linejoin="round"/>
  ${detail ? `<path d="M15.5 30c1.5-6.8 6-11.8 13.5-13.6" fill="none" stroke="#86ebd4" stroke-opacity=".45" stroke-width="2.2" stroke-linecap="round"/>
  <path d="M22 46c3.5 2.6 8 3.6 13.5 3" fill="none" stroke="#86ebd4" stroke-opacity=".18" stroke-width="1.6" stroke-linecap="round"/>
  <path d="${star(36.2, 38.4, 15.5, 7.4, -84)}" fill="#03161c" opacity=".45" filter="url(#soft)"/>` : ''}
  <path d="${star(35.2, 36.4, 15.5, 7.4, -84)}" fill="url(#coral)" stroke="#ff7a70" stroke-width="1.6" stroke-linejoin="round"/>
  <path d="M32.6 32.2v8.6l7.1-4.3Z" fill="#0b3a46" stroke="#0b3a46" stroke-width="1.2" stroke-linejoin="round"/>`;
}

function appIcon({ scale, rounded }) {
  const s = 1024;
  const m = (s * scale) / 64;
  const off = (s - 64 * m) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
  <defs>
    <radialGradient id="bg" cx="50%" cy="28%" r="80%">
      <stop offset="0" stop-color="#0f4855"/>
      <stop offset=".55" stop-color="#082a34"/>
      <stop offset="1" stop-color="#041a21"/>
    </radialGradient>
    <clipPath id="clip"><rect width="${s}" height="${s}" rx="${rounded ? 228 : 0}"/></clipPath>
  </defs>
  <g clip-path="url(#clip)">
    <rect width="${s}" height="${s}" fill="url(#bg)"/>
    <g fill="none" stroke="#86ebd4" stroke-linecap="round" opacity=".07" stroke-width="10">
      <path d="M-40 210c160-60 300 40 470-10s290-90 640 20"/>
      <path d="M-60 860c200-70 330 30 520-20s300-70 620 30"/>
    </g>
    <g transform="translate(${off.toFixed(2)} ${off.toFixed(2)}) scale(${m.toFixed(4)})">${mark()}</g>
  </g>
</svg>`;
}

const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${mark({ detail: false })}</svg>`;

const badge = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 64 64">
  <path d="${star(32, 33.5, 25, 11.5, -84)}" fill="#fff"/>
</svg>`;

const files = {
  'assets/icon.svg': appIcon({ scale: 0.74, rounded: false }),
  'assets/icon-rounded.svg': appIcon({ scale: 0.74, rounded: true }),
  'assets/icon-maskable.svg': appIcon({ scale: 0.58, rounded: false }),
  'web/public/favicon.svg': favicon,
  'assets/badge.svg': badge,
};
for (const [rel, svg] of Object.entries(files)) writeFileSync(path.join(root, rel), svg);

const render = (src, out, size) => execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', path.join(root, out), path.join(root, src)]);
render('assets/icon-rounded.svg', 'assets/icon-512.png', 512);
render('assets/icon.svg', 'web/public/icons/icon-512.png', 512);
render('assets/icon.svg', 'web/public/icons/icon-192.png', 192);
render('assets/icon.svg', 'web/public/icons/apple-touch-icon.png', 180);
render('assets/icon-maskable.svg', 'web/public/icons/maskable-512.png', 512);
render('assets/badge.svg', 'web/public/icons/badge-96.png', 96);
console.log('icons written');
