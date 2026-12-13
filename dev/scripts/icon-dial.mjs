// Drawing parts for the Tidepool icon: a dive-watch dial (deep blue wave-ridged dial, indigo bezel
// with a graduated light-blue quarter, lume markers, arrowhead hands). Used by icons.mjs.

const f = (n) => +n.toFixed(2);
export const P = (cx, cy, r, a) => [f(cx + r * Math.sin((a * Math.PI) / 180)), f(cy - r * Math.cos((a * Math.PI) / 180))];

export const C = {
  lume: '#ecf8ef',
  frame: '#aeb8c6',
  bezel0: '#262a8f',
  bezel1: '#3a40b8',
  segLight: [0xb4, 0xdc, 0xff],
  segDark: [0x3a, 0x6c, 0xe6],
  case0: '#5a606b',
  case1: '#1d2026',
  dialHi: '#3d6dff',
  dialMid: '#1c3fd8',
  dialLo: '#0a1a86',
};

const mix = (a, b, t) => '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');

/** Annular sector, angles clockwise from 12 o'clock. */
export function sector(cx, cy, r0, r1, a0, a1) {
  const large = a1 - a0 > 180 ? 1 : 0;
  const [x0, y0] = P(cx, cy, r1, a0), [x1, y1] = P(cx, cy, r1, a1);
  const [x2, y2] = P(cx, cy, r0, a1), [x3, y3] = P(cx, cy, r0, a0);
  return `M${x0} ${y0}A${r1} ${r1} 0 ${large} 1 ${x1} ${y1}L${x2} ${y2}A${r0} ${r0} 0 ${large} 0 ${x3} ${y3}Z`;
}

/** Wave-ridged dial texture clipped to a circle (or to whatever clip id is passed). */
export function dial(id, cx, cy, r, { stripes = true, clip, density = 1 } = {}) {
  const clipEl = clip ?? `<clipPath id="${id}c"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath>`;
  let lines = '';
  if (stripes) {
    const step = Math.max(6, r / (15 * density));
    const ext = r * 1.7;
    for (let x = cx - ext, i = 0; x <= cx + ext; x += step, i++) {
      const w = step * 0.9;
      const d = `M${f(x)} ${f(cy - ext)}C${f(x + w)} ${f(cy - ext / 3)} ${f(x - w)} ${f(cy + ext / 3)} ${f(x)} ${f(cy + ext)}`;
      lines += `<path d="${d}" stroke="#7fa0ff" stroke-opacity=".38" stroke-width="${f(step * 0.18)}"/>`;
      lines += `<path d="${d}" transform="translate(${f(step * 0.32)} 0)" stroke="#050c5c" stroke-opacity=".45" stroke-width="${f(step * 0.22)}"/>`;
    }
  }
  return `<defs>${clipEl}
    <linearGradient id="${id}g" x1=".1" y1=".05" x2=".85" y2="1">
      <stop offset="0" stop-color="${C.dialMid}"/><stop offset=".38" stop-color="${C.dialHi}"/>
      <stop offset=".62" stop-color="${C.dialMid}"/><stop offset="1" stop-color="${C.dialLo}"/>
    </linearGradient>
    <linearGradient id="${id}s" x1="0" y1=".2" x2="1" y2=".8"><stop offset=".3" stop-color="#bcd0ff" stop-opacity="0"/><stop offset=".45" stop-color="#bcd0ff" stop-opacity=".22"/><stop offset=".6" stop-color="#bcd0ff" stop-opacity="0"/></linearGradient>
    <radialGradient id="${id}v" cx=".5" cy=".5" r=".5"><stop offset=".7" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000418" stop-opacity=".45"/></radialGradient>
  </defs>
  <g clip-path="url(#${id}c)">
    <rect x="${cx - r * 1.5}" y="${cy - r * 1.5}" width="${r * 3}" height="${r * 3}" fill="url(#${id}g)"/>
    <g fill="none" transform="rotate(-24 ${cx} ${cy})">${lines}</g>
    <rect x="${cx - r * 1.5}" y="${cy - r * 1.5}" width="${r * 3}" height="${r * 3}" fill="url(#${id}s)"/>
    <rect x="${cx - r * 1.5}" y="${cy - r * 1.5}" width="${r * 3}" height="${r * 3}" fill="url(#${id}v)"/>
  </g>`;
}

/** Bezel ring: indigo with a graduated light-blue first quarter and a lume pip at 12. */
export function bezel(cx, cy, r0, r1, { ticks = true, segments = 15 } = {}) {
  const w = r1 - r0;
  let s = `<circle cx="${cx}" cy="${cy}" r="${f((r0 + r1) / 2)}" fill="none" stroke="url(#bz)" stroke-width="${f(w)}"/>`;
  const seg = 90 / segments;
  s += `<path d="${sector(cx, cy, r0, r1, 2.2, 90)}" fill="#f2f6ff"/>`;
  for (let i = 0; i < segments; i++) {
    const t = i / (segments - 1);
    s += `<path d="${sector(cx, cy, r0, r1, 2.2 + i * seg + 0.55, 2.2 + (i + 1) * seg - 0.55)}" fill="${mix(C.segLight, C.segDark, t)}"/>`;
  }
  if (ticks) {
    for (let m = 15; m < 60; m++) {
      if (m % 5) {
        if (w < 60) continue;
        const [x0, y0] = P(cx, cy, r1 - w * 0.2, m * 6), [x1, y1] = P(cx, cy, r1 - w * 0.42, m * 6);
        s += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="#e7ecf8" stroke-width="${f(w * 0.045)}" stroke-linecap="round"/>`;
      } else if (m % 10 === 5) {
        const [x0, y0] = P(cx, cy, r1 - w * 0.16, m * 6), [x1, y1] = P(cx, cy, r0 + w * 0.16, m * 6);
        s += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="#eef2fb" stroke-width="${f(w * 0.075)}" stroke-linecap="round"/>`;
      } else {
        const [x, y] = P(cx, cy, (r0 + r1) / 2, m * 6);
        s += `<circle cx="${x}" cy="${y}" r="${f(w * 0.11)}" fill="#eef2fb"/>`;
      }
    }
  }
  const [px, py] = P(cx, cy, (r0 + r1) / 2, 0);
  s += `<circle cx="${px}" cy="${py}" r="${f(w * 0.2)}" fill="${C.lume}" stroke="${C.frame}" stroke-width="${f(w * 0.05)}"/>`;
  return `<defs><linearGradient id="bz" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.bezel1}"/><stop offset="1" stop-color="${C.bezel0}"/></linearGradient></defs>${s}`;
}

/** Steel case ring. */
export function caseRing(cx, cy, r0, r1) {
  return `<defs><linearGradient id="cs" x1=".2" y1="0" x2=".8" y2="1"><stop offset="0" stop-color="${C.case0}"/><stop offset=".5" stop-color="#2e323a"/><stop offset="1" stop-color="${C.case1}"/></linearGradient></defs>
  <circle cx="${cx}" cy="${cy}" r="${f((r0 + r1) / 2)}" fill="none" stroke="url(#cs)" stroke-width="${f(r1 - r0)}"/>
  <circle cx="${cx}" cy="${cy}" r="${f(r1 - 1)}" fill="none" stroke="#000" stroke-opacity=".35" stroke-width="2"/>`;
}

/** Lume hour markers: wedges at 3/6/9, a split wedge at 12, batons elsewhere. */
export function markers(cx, cy, rOut, rIn, width, { simple = false } = {}) {
  let s = '';
  const sw = f(width * 0.12);
  for (let h = 0; h < 12; h++) {
    const a = h * 30;
    if (h % 3 === 0 && !simple) {
      const len = (rOut - rIn) * 1.15, ow = width * 1.9, iw = width * 1.05;
      const d = `M${-ow / 2} ${-rOut}L${ow / 2} ${-rOut}L${iw / 2} ${-rOut + len}L${-iw / 2} ${-rOut + len}Z`;
      s += `<path d="${d}" transform="translate(${cx} ${cy}) rotate(${a})" fill="${C.lume}" stroke="${C.frame}" stroke-width="${sw}" stroke-linejoin="round"/>`;
      if (h === 0) s += `<line x1="0" y1="${-rOut}" x2="0" y2="${-rOut + len}" transform="translate(${cx} ${cy})" stroke="#1d2a6e" stroke-width="${f(width * 0.22)}"/>`;
    } else {
      const d = `M${-width / 2} ${-rOut}h${width}v${rOut - rIn}h${-width}Z`;
      s += `<path d="${d}" transform="translate(${cx} ${cy}) rotate(${a})" fill="${C.lume}" stroke="${C.frame}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    }
  }
  return s;
}

/** Arrowhead hour hand, sword minute hand, thin seconds hand. Angles in degrees from 12. */
export function hands(cx, cy, L, { hour = 300, minute = 60, second = 192, seconds = true } = {}) {
  const sw = f(L * 0.012);
  const hl = L * 0.64, aw = L * 0.17, ah = L * 0.3;
  const hourD = `M${-L * 0.025} ${L * 0.08}L${-L * 0.025} ${-hl + ah * 0.8}L${-aw} ${-hl + ah}L0 ${-hl}L${aw} ${-hl + ah}L${L * 0.025} ${-hl + ah * 0.8}L${L * 0.025} ${L * 0.08}Z`;
  const ml = L * 0.92, mw = L * 0.075;
  const minD = `M${-mw * 0.35} ${L * 0.1}L${-mw / 2} ${-L * 0.12}L${-mw * 0.55} ${-ml * 0.88}L0 ${-ml}L${mw * 0.55} ${-ml * 0.88}L${mw / 2} ${-L * 0.12}L${mw * 0.35} ${L * 0.1}Z`;
  const minLume = `M${-mw * 0.3} ${-L * 0.16}L${-mw * 0.36} ${-ml * 0.87}L0 ${-ml * 0.955}L${mw * 0.36} ${-ml * 0.87}L${mw * 0.3} ${-L * 0.16}Z`;
  const sl = L * 0.98;
  const secD = `M${-L * 0.007} ${L * 0.22}L${-L * 0.007} ${-sl * 0.8}L${-L * 0.03} ${-sl * 0.8}L0 ${-sl * 0.9}L${L * 0.03} ${-sl * 0.8}L${L * 0.007} ${-sl * 0.8}L${L * 0.007} ${L * 0.22}Z`;
  const shadow = (d, a) => `<path d="${d}" transform="translate(${cx + L * 0.02} ${cy + L * 0.03}) rotate(${a})" fill="#000218" opacity=".35"/>`;
  return `
  ${shadow(minD, minute)}${shadow(hourD, hour)}
  <path d="${hourD}" transform="translate(${cx} ${cy}) rotate(${hour})" fill="${C.lume}" stroke="${C.frame}" stroke-width="${sw}" stroke-linejoin="round"/>
  <path d="${minD}" transform="translate(${cx} ${cy}) rotate(${minute})" fill="#cfd6e0" stroke="#8f99a8" stroke-width="${sw}" stroke-linejoin="round"/>
  <path d="${minLume}" transform="translate(${cx} ${cy}) rotate(${minute})" fill="${C.lume}"/>
  ${seconds ? `<path d="${secD}" transform="translate(${cx} ${cy}) rotate(${second})" fill="#e3e8f0" stroke="#8f99a8" stroke-width="${f(sw * 0.5)}"/>` : ''}
  <circle cx="${cx}" cy="${cy}" r="${f(L * 0.045)}" fill="#cfd6e0" stroke="#8f99a8" stroke-width="${sw}"/>
  <circle cx="${cx}" cy="${cy}" r="${f(L * 0.015)}" fill="#6b7482"/>`;
}

/** A play triangle styled like the arrowhead hand: lume with a notched tail. */
export function playArrowPath(cx, cy, size) {
  const h = size, w = size * 0.92;
  const x0 = cx - w * 0.4, x1 = cx + w * 0.6;
  return `M${f(x1)} ${cy}L${f(x0)} ${f(cy - h / 2)}L${f(x0 + w * 0.2)} ${cy}L${f(x0)} ${f(cy + h / 2)}Z`;
}

export function playArrow(cx, cy, size) {
  const d = playArrowPath(cx, cy, size);
  return `<path d="${d}" transform="translate(${f(size * 0.03)} ${f(size * 0.05)})" fill="#000218" opacity=".35"/>
  <path d="${d}" fill="${C.lume}" stroke="${C.frame}" stroke-width="${f(size * 0.035)}" stroke-linejoin="round"/>`;
}
