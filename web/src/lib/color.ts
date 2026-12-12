/** Tidal gives most albums a "vibrantColor"; when it's missing we sample the cover. */

const FALLBACK = '#2c6e7a';

function clampHex(hex: string | null | undefined): string | null {
  if (!hex) return null;
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  return m ? `#${m[1]!.toLowerCase()}` : null;
}

function rgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function toHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

/** Keep art colors in a band that reads well against Deep Pool (not muddy, not neon). */
export function tame(hex: string | null | undefined): string {
  const h = clampHex(hex);
  if (!h) return FALLBACK;
  let [r, g, b] = rgb(h);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (max - min < 18) return FALLBACK; // greys look dead as a wash
  if (lum < 60) {
    const k = 60 / Math.max(lum, 1);
    r *= k;
    g *= k;
    b *= k;
  }
  if (lum > 200) {
    const k = 200 / lum;
    r *= k;
    g *= k;
    b *= k;
  }
  return toHex([r, g, b]);
}

const cache = new Map<string, string>();

/** Average the vivid pixels of a (same-origin) image. */
export function sampleImage(src: string): Promise<string> {
  const hit = cache.get(src);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 24;
        c.height = 24;
        const g = c.getContext('2d', { willReadFrequently: true });
        if (!g) return resolve(FALLBACK);
        g.drawImage(img, 0, 0, 24, 24);
        const d = g.getImageData(0, 0, 24, 24).data;
        let r = 0;
        let gr = 0;
        let b = 0;
        let w = 0;
        for (let i = 0; i < d.length; i += 4) {
          const R = d[i]!;
          const G = d[i + 1]!;
          const B = d[i + 2]!;
          const sat = Math.max(R, G, B) - Math.min(R, G, B);
          const weight = 1 + sat / 32;
          r += R * weight;
          gr += G * weight;
          b += B * weight;
          w += weight;
        }
        const out = tame(toHex([r / w, gr / w, b / w]));
        cache.set(src, out);
        resolve(out);
      } catch {
        resolve(FALLBACK);
      }
    };
    img.onerror = () => resolve(FALLBACK);
    img.src = src;
  });
}
