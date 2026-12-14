// Renders every Tidepool icon (web, PWA, Unraid, iOS, Android) from one SVG design.
//   node dev/scripts/icons.mjs        (needs rsvg-convert and ImageMagick's `convert`)
// The look: ocean blues deepening from pale surface to near-black navy, a fine flowing ridge texture,
// and lume-white marks. VARIANT picks the layout: 1 deep water + play, 2 tide layers + play, 3 swell soundwave.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { water, bands, play, playPath, depth, LUME, S, c } from './icon-ocean.mjs';

const VARIANT = '2';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Soundwave bars shaped like a rising swell, graduated pale to cobalt, one lume bar at the crest. */
function swell() {
  const heights = [0.18, 0.3, 0.46, 0.66, 0.86, 1, 0.8, 0.56, 0.36, 0.22];
  const bw = 58, gap = 26, x0 = c - (heights.length * bw + (heights.length - 1) * gap) / 2;
  const bars = (fill) =>
    heights
      .map((h, i) => {
        const H = 560 * h, y = c + 40 - H / 2 - h * 60;
        return `<rect x="${x0 + i * (bw + gap)}" y="${y.toFixed(1)}" width="${bw}" height="${H.toFixed(1)}" rx="${bw / 2}" fill="${fill(i)}"/>`;
      })
      .join('');
  return `<g transform="translate(6 14)" opacity=".35">${bars(() => '#020730')}</g>${bars((i) => (i === 5 ? LUME : depth(0.02 + i * 0.05)))}`;
}

/** Full-bleed background, and the mark that sits on it (centred in the 1024 box). */
const designs = {
  1: { backdrop: (detail) => water('w', { ridges: detail }), mark: (big) => play(c, c, big ? 470 : 400) },
  2: {
    backdrop: (detail) => bands(7) + (detail ? `<g opacity=".5">${water('w', { from: 0.5, to: 0.5, base: false })}</g>` : ''),
    mark: (big) => play(c, c + 10, big ? 450 : 380),
  },
  3: { backdrop: (detail) => water('w', { from: 0.55, to: 1, ridges: detail }), mark: () => swell() },
};
const { backdrop, mark } = designs[VARIANT];

const svg = (body, { size = S, box = `0 0 ${S} ${S}` } = {}) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${box}">${body}</svg>\n`;
const scaled = (body, k) => `<g transform="translate(${c - c * k} ${c - c * k}) scale(${k})">${body}</g>`;
const rounded = (body, rx) => `<defs><clipPath id="round"><rect width="${S}" height="${S}" rx="${rx}"/></clipPath></defs><g clip-path="url(#round)">${body}</g>`;
// Android adaptive icons draw on a 108dp canvas and show roughly the middle 72dp, so widen the view by 1.5x.
const ADAPTIVE_BOX = `${-S / 4} ${-S / 4} ${S * 1.5} ${S * 1.5}`;

const full = backdrop(true) + mark(false);
const files = {
  'assets/icon.svg': svg(full),
  'assets/icon-rounded.svg': svg(rounded(full, 228)),
  // PWA maskable: keep the mark inside the 80% safe circle.
  'assets/icon-maskable.svg': svg(backdrop(true) + scaled(mark(false), 0.86)),
  'assets/icon-android-background.svg': svg(backdrop(true), { box: ADAPTIVE_BOX }),
  'assets/icon-android-foreground.svg': svg(mark(false), { box: ADAPTIVE_BOX }),
  'web/public/favicon.svg': svg(rounded(backdrop(false) + mark(true), 220), { size: 64 }),
  // macOS: the design on Apple's icon grid (an 824 px rounded square inside the 1024 canvas,
  // with a soft drop shadow), since the Mac doesn't mask icons the way iOS does.
  'assets/icon-mac.svg': svg(
    `<defs><filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity=".35"/></filter>` +
      `<clipPath id="mac"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath></defs>` +
      `<rect x="100" y="100" width="824" height="824" rx="185" fill="${depth(1)}" filter="url(#sh)"/>` +
      `<g clip-path="url(#mac)">${scaled(full, 824 / S)}</g>`,
  ),
  // Monochrome notification badge.
  'assets/badge.svg': svg(`<path d="${playPath(c, c, 720)}" fill="#fff" stroke="#fff" stroke-width="110" stroke-linejoin="round"/>`, { size: 96 }),
};
mkdirSync(path.join(root, 'web/public/icons'), { recursive: true });
for (const [rel, body] of Object.entries(files)) writeFileSync(path.join(root, rel), body);

const abs = (p) => path.join(root, p);
const render = (src, out, size) => execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', abs(out), abs(src)]);
/** App stores and home screens want opaque PNGs. */
const flat = (out) => execFileSync('convert', [abs(out), '-background', depth(1), '-alpha', 'remove', '-alpha', 'off', abs(out)]);

render('assets/icon-rounded.svg', 'assets/icon-512.png', 512);
for (const [out, size] of [['web/public/icons/icon-512.png', 512], ['web/public/icons/icon-192.png', 192], ['web/public/icons/apple-touch-icon.png', 180]]) {
  render('assets/icon.svg', out, size);
  flat(out);
}
render('assets/icon-maskable.svg', 'web/public/icons/maskable-512.png', 512);
flat('web/public/icons/maskable-512.png');
render('assets/badge.svg', 'web/public/icons/badge-96.png', 96);

const ios = 'apps/ios/Tidepool/Resources/Assets.xcassets/AppIcon.appiconset/icon-1024.png';
render('assets/icon.svg', ios, 1024);
flat(ios);

// macOS app icon: every size the asset catalog wants (transparent outside the rounded square).
const mac = 'apps/mac/Tidepool/Resources/Assets.xcassets/AppIcon.appiconset';
mkdirSync(abs(mac), { recursive: true });
for (const px of [16, 32, 64, 128, 256, 512, 1024]) render('assets/icon-mac.svg', `${mac}/icon-${px}.png`, px);

const res = 'apps/android/app/src/main/res';
for (const [dpi, k] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  render('assets/icon-android-foreground.svg', `${res}/mipmap-${dpi}/ic_launcher_foreground.png`, 108 * k);
  render('assets/icon-android-background.svg', `${res}/mipmap-${dpi}/ic_launcher_background.png`, 108 * k);
  render('assets/icon-rounded.svg', `${res}/mipmap-${dpi}/ic_launcher.png`, 48 * k);
}
console.log(`icons written (variant ${VARIANT})`);
