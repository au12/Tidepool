// Drawing parts for the Tidepool icon: deepening ocean blues, a fine flowing ridge texture and lume white. Used by icons.mjs.
const f = (n) => +n.toFixed(2);
export const S = 1024, c = 512;
export const LUME = '#eef8f1';
// Backgrounds bleed past the 1024 box so Android's adaptive canvas (which crops a larger area) stays filled.
const BLEED = `x="${-S / 2}" y="${-S / 2}" width="${S * 2}" height="${S * 2}"`;
const hex = (a) => '#' + a.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
// Surface to abyss.
const STOPS = [[0xb8, 0xde, 0xff], [0x6f, 0xa8, 0xff], [0x3a, 0x6c, 0xf0], [0x1c, 0x3f, 0xd8], [0x10, 0x26, 0xa8], [0x08, 0x14, 0x66], [0x05, 0x0a, 0x3a]];
export function depth(t) {
  const x = Math.min(0.9999, Math.max(0, t)) * (STOPS.length - 1), i = Math.floor(x);
  return hex(lerp(STOPS[i], STOPS[i + 1], x - i));
}

/** Full-bleed water: deepening gradient, flowing ridges, a soft light sheen. from/to pick the depth range. */
export function water(id, { from = 0.32, to = 1, ridges = true, base = true, density = 1, angle = -24 } = {}) {
  const stops = [0, 0.25, 0.5, 0.75, 1].map((o) => `<stop offset="${o}" stop-color="${depth(from + (to - from) * o)}"/>`).join('');
  let lines = '';
  if (ridges) {
    const step = 1024 / (34 * density), ext = 1300;
    for (let x = c - ext; x <= c + ext; x += step) {
      const w = step * 1.4;
      const d = `M${f(x)} ${c - ext}C${f(x + w)} ${f(c - ext / 3)} ${f(x - w)} ${f(c + ext / 3)} ${f(x)} ${c + ext}`;
      lines += `<path d="${d}" stroke="#a8c8ff" stroke-opacity=".16" stroke-width="${f(step * 0.16)}"/>`;
      lines += `<path d="${d}" transform="translate(${f(step * 0.34)} 0)" stroke="#030838" stroke-opacity=".24" stroke-width="${f(step * 0.22)}"/>`;
    }
  }
  return `<defs>
    <linearGradient id="${id}g" gradientUnits="userSpaceOnUse" x1="${c - 180}" y1="0" x2="${c + 180}" y2="${S}">${stops}</linearGradient>
    <linearGradient id="${id}s" gradientUnits="userSpaceOnUse" x1="0" y1="${S * 0.15}" x2="${S}" y2="${S * 0.85}"><stop offset=".28" stop-color="#d4e4ff" stop-opacity="0"/><stop offset=".42" stop-color="#d4e4ff" stop-opacity=".12"/><stop offset=".56" stop-color="#d4e4ff" stop-opacity="0"/></linearGradient>
  </defs>
  ${base ? `<rect ${BLEED} fill="url(#${id}g)"/>` : ''}
  <g fill="none" transform="rotate(${angle} ${c} ${c})">${lines}</g>
  <rect ${BLEED} fill="url(#${id}s)"/>`;
}

/** Rounded play triangle in lume white with a soft shadow. */
export function playPath(cx, cy, size) {
  const h = size, w = size * 0.88, x0 = cx - w * 0.42, x1 = cx + w * 0.58;
  return `M${f(x1)} ${cy}L${f(x0)} ${f(cy - h / 2)}L${f(x0)} ${f(cy + h / 2)}Z`;
}
export function play(cx, cy, size, { color = LUME, shadow = true } = {}) {
  const d = playPath(cx, cy, size), r = f(size * 0.16);
  return `${shadow ? `<path d="${d}" transform="translate(${f(size * 0.02)} ${f(size * 0.05)})" fill="#020730" opacity=".35" stroke="#020730" stroke-width="${r}" stroke-linejoin="round"/>` : ''}
  <path d="${d}" fill="${color}" stroke="${color}" stroke-width="${r}" stroke-linejoin="round"/>`;
}

/** Stacked wave bands, surface at top, each band one step deeper. */
export function bands(n = 7, { amp = 46, phase = 0 } = {}) {
  let s = '';
  for (let i = 0; i < n; i++) {
    const y = i === 0 ? -100 : (S / n) * i + S / n * 0.2;
    const a = amp * (1 - i / (n * 1.6)), p = phase + i * 0.9;
    let d = `M${-S / 2} ${S * 1.5}L${-S / 2} ${f(y)}`;
    for (let x = -S / 2; x <= S * 1.5; x += 16) d += `L${x} ${f(y + a * Math.sin((x / S) * Math.PI * 2 * 1.1 + p))}`;
    d += `L${S * 1.5} ${S * 1.5}Z`;
    s += `<path d="${d}" fill="${depth(i / (n - 1))}"/>`;
  }
  return `<rect ${BLEED} fill="${depth(0)}"/>${s}`;
}
