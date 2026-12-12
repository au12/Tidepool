// Procedural cover art as PNG (no dependencies). Deterministic per id.
import zlib from 'node:zlib';

const PALETTES = [
  ['#0f2027', '#2c5364', '#ffb88c', '#de6262'],
  ['#1a1a2e', '#16213e', '#e94560', '#f5c518'],
  ['#0b132b', '#1c2541', '#5bc0be', '#ffd6a5'],
  ['#2d0b3a', '#5f0f40', '#fb8b24', '#e36414'],
  ['#03045e', '#0077b6', '#90e0ef', '#ffd166'],
  ['#1b4332', '#2d6a4f', '#95d5b2', '#ffe8d6'],
  ['#3d0c11', '#8e1c2a', '#ffcad4', '#ff9f1c'],
  ['#10002b', '#3c096c', '#c77dff', '#80ffdb'],
  ['#14213d', '#264653', '#e9c46a', '#f4a261'],
  ['#222831', '#393e46', '#00adb5', '#ffd369'],
  ['#2b2d42', '#8d99ae', '#ef233c', '#edf2f4'],
  ['#0a2342', '#2ca58d', '#84bc9c', '#fffdf7'],
  ['#331832', '#d81e5b', '#f0544f', '#fdf0d5'],
  ['#001219', '#005f73', '#94d2bd', '#ee9b00'],
];

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePng(w, h, rgb) {
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    rgb.copy(raw, y * stride + 1, y * w * 3, (y + 1) * w * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 4 })), chunk('IEND', Buffer.alloc(0))]);
}

const cache = new Map();

export function coverPng(key, size) {
  const s = Math.max(40, Math.min(1280, size));
  const ck = `${key}:${s}`;
  if (cache.has(ck)) return cache.get(ck);
  const seed = hashStr(key);
  const r = rng(seed);
  const pal = PALETTES[seed % PALETTES.length].map(hex);
  const style = Math.floor(r() * 4);
  const buf = Buffer.alloc(s * s * 3);
  const ang = r() * Math.PI * 2;
  const ax = Math.cos(ang);
  const ay = Math.sin(ang);
  const orbs = Array.from({ length: 2 + Math.floor(r() * 3) }, (_, i) => ({
    x: r() * s,
    y: r() * s,
    rad: s * (0.25 + r() * 0.5),
    c: pal[2 + (i % 2)],
    k: 0.55 + r() * 0.45,
  }));
  const sunR = s * (0.22 + r() * 0.12);
  const sunX = s * (0.3 + r() * 0.4);
  const sunY = s * (0.32 + r() * 0.2);
  const horizon = s * (0.6 + r() * 0.15);
  const waves = 3 + Math.floor(r() * 5);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const t = Math.min(1, Math.max(0, ((x / s - 0.5) * ax + (y / s - 0.5) * ay) + 0.5));
      let R = pal[0][0] + (pal[1][0] - pal[0][0]) * t;
      let G = pal[0][1] + (pal[1][1] - pal[0][1]) * t;
      let B = pal[0][2] + (pal[1][2] - pal[0][2]) * t;
      if (style === 0 || style === 3) {
        for (const o of orbs) {
          const d = Math.hypot(x - o.x, y - o.y) / o.rad;
          if (d < 1) {
            const f = (1 - d) * (1 - d) * o.k;
            R += (o.c[0] - R) * f;
            G += (o.c[1] - G) * f;
            B += (o.c[2] - B) * f;
          }
        }
      }
      if (style === 1) {
        const d = Math.hypot(x - sunX, y - sunY);
        if (d < sunR && y < horizon) {
          const stripe = y > sunY && Math.floor((y - sunY) / (s * 0.035)) % 2 === 1;
          if (!stripe) {
            R = pal[3][0];
            G = pal[3][1];
            B = pal[3][2];
          }
        } else if (d < sunR * 1.6) {
          const f = (1 - (d - sunR) / (sunR * 0.6)) * 0.35;
          R += (pal[3][0] - R) * f;
          G += (pal[3][1] - G) * f;
          B += (pal[3][2] - B) * f;
        }
        if (y >= horizon) {
          const f = 0.55 + 0.25 * Math.sin((y - horizon) / (s * 0.02));
          R = R * f + pal[2][0] * (1 - f) * 0.4;
          G = G * f + pal[2][1] * (1 - f) * 0.4;
          B = B * f + pal[2][2] * (1 - f) * 0.4;
        }
      }
      if (style === 2) {
        const yy = y / s;
        for (let w = 0; w < waves; w++) {
          const base = (w + 1) / (waves + 1);
          const wy = base + 0.06 * Math.sin((x / s) * Math.PI * (2 + w) + w);
          if (Math.abs(yy - wy) < 0.012 + w * 0.002) {
            const c = pal[2 + (w % 2)];
            R = c[0];
            G = c[1];
            B = c[2];
          }
        }
      }
      if (style === 3) {
        const cell = s / 12;
        const cx = (Math.floor(x / cell) + 0.5) * cell;
        const cy = (Math.floor(y / cell) + 0.5) * cell;
        if (Math.hypot(x - cx, y - cy) < cell * 0.12) {
          R += (255 - R) * 0.35;
          G += (255 - G) * 0.35;
          B += (255 - B) * 0.35;
        }
      }
      const n = (Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453) % 1;
      const grain = (n - 0.5) * 10;
      const i = (y * s + x) * 3;
      buf[i] = Math.max(0, Math.min(255, R + grain));
      buf[i + 1] = Math.max(0, Math.min(255, G + grain));
      buf[i + 2] = Math.max(0, Math.min(255, B + grain));
    }
  }
  const png = encodePng(s, s, buf);
  cache.set(ck, png);
  return png;
}
