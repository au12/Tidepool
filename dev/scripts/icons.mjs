// Renders every Tidepool icon (web, PWA, Unraid, iOS, Android) from one SVG design.
//   node dev/scripts/icons.mjs        (needs rsvg-convert and ImageMagick's `convert`)
// The design is a dive-watch dial; VARIANT picks the layout (A full watch, B bezel + play arrow, C edge-to-edge dial).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dial, bezel, caseRing, markers, hands, playArrow, playArrowPath } from './icon-dial.mjs';

const VARIANT = 'B';
const BG_COLOR = '#10184A'; // Android adaptive-icon background, matches the icon's backdrop

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const S = 1024, c = 512;

/** Full-bleed backdrop for each layout. */
const backdrops = {
  A: `<defs><radialGradient id="bg" cx=".5" cy=".3" r=".85"><stop offset="0" stop-color="#1f3060"/><stop offset=".6" stop-color="#111b3c"/><stop offset="1" stop-color="#090f24"/></radialGradient></defs><rect width="${S}" height="${S}" fill="url(#bg)"/>`,
  B: `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#17205a"/><stop offset="1" stop-color="#080d2a"/></linearGradient></defs><rect width="${S}" height="${S}" fill="url(#bg)"/>`,
  C: dial('bgd', c, c, 600, { clip: `<clipPath id="bgdc"><rect width="${S}" height="${S}"/></clipPath>`, density: 1.25 }),
};

/** The mark itself, centred in a 1024 box. `detail: false` drops fine texture for tiny sizes. */
const faces = {
  A: (detail) => `
    ${caseRing(c, c, 412, 444)}
    ${bezel(c, c, 318, 414, { ticks: detail })}
    <circle cx="${c}" cy="${c}" r="309" fill="none" stroke="#0c1660" stroke-width="20"/>
    ${dial('d', c, c, 300, { stripes: detail })}
    ${markers(c, c, 282, 222, 30, { simple: !detail })}
    ${hands(c, c, 285, { hour: 305, minute: 60, second: 200, seconds: detail })}`,
  B: (detail) => `
    ${bezel(c, c, 352, 452, { ticks: detail })}
    <circle cx="${c}" cy="${c}" r="352" fill="none" stroke="#0c1660" stroke-width="10"/>
    ${dial('d', c, c, 348, { stripes: detail })}
    ${markers(c, c, 325, 270, detail ? 30 : 40, { simple: true })}
    ${playArrow(c, c, detail ? 300 : 360)}`,
  C: (detail) => `
    ${detail ? '' : `<circle cx="${c}" cy="${c}" r="500" fill="#1c3fd8"/>`}
    ${markers(c, c, 440, 360, 46, { simple: !detail })}
    ${hands(c, c, 420, { hour: 305, minute: 60, seconds: false })}`,
};

const svg = (body, size = S) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${S} ${S}">${body}</svg>\n`;
const scaled = (body, k) => `<g transform="translate(${c - c * k} ${c - c * k}) scale(${k})">${body}</g>`;
const rounded = (body, rx) => `<defs><clipPath id="round"><rect width="${S}" height="${S}" rx="${rx}"/></clipPath></defs><g clip-path="url(#round)">${body}</g>`;

const bg = backdrops[VARIANT], face = faces[VARIANT];
const full = bg + face(true);
// C's dial is the backdrop, so its "face" alone would be lost on the Android background colour.
const fg = VARIANT === 'C' ? full : face(true);

const files = {
  'assets/icon.svg': svg(full),
  'assets/icon-rounded.svg': svg(rounded(full, 228)),
  // PWA maskable: keep the mark inside the 80% safe circle.
  'assets/icon-maskable.svg': svg(bg + scaled(fg, VARIANT === 'C' ? 0.8 : 0.86)),
  // Android adaptive foreground: 108dp canvas, mark inside the 66dp safe circle.
  'assets/icon-android-foreground.svg': svg(scaled(fg, VARIANT === 'C' ? 0.62 : 0.69)),
  'assets/icon-android-legacy.svg': svg(rounded(full, 190)),
  'web/public/favicon.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}">${scaled(face(false), 1.12)}</svg>\n`,
  // Monochrome notification badge: the lume play arrow.
  'assets/badge.svg': svg(`<path d="${playArrowPath(c, c, 760)}" fill="#fff" stroke="#fff" stroke-width="40" stroke-linejoin="round"/>`, 96),
};
mkdirSync(path.join(root, 'web/public/icons'), { recursive: true });
for (const [rel, body] of Object.entries(files)) writeFileSync(path.join(root, rel), body);

const abs = (p) => path.join(root, p);
const render = (src, out, size) => execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', abs(out), abs(src)]);
/** App stores want opaque PNGs. */
const flat = (out) => execFileSync('convert', [abs(out), '-background', BG_COLOR, '-alpha', 'remove', '-alpha', 'off', abs(out)]);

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

const res = 'apps/android/app/src/main/res';
for (const [dpi, k] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  render('assets/icon-android-foreground.svg', `${res}/mipmap-${dpi}/ic_launcher_foreground.png`, 108 * k);
  render('assets/icon-android-legacy.svg', `${res}/mipmap-${dpi}/ic_launcher.png`, 48 * k);
}
writeFileSync(
  abs(`${res}/values/colors.xml`),
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="icon_background">${BG_COLOR}</color>\n    <color name="pool">#06222B</color>\n</resources>\n`,
);
console.log(`icons written (variant ${VARIANT})`);
