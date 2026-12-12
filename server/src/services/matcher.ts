import type { Album, Track } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { normArtist, normBarcode, normIsrc, normText, similarity } from '../lib/normalize.js';
import { TidalOfficialClient } from '../integrations/tidalOfficial.js';
import type { ExternalTrack } from '../integrations/playlists.js';

const VERSION_WORDS = /\b(live|remix|acoustic|instrumental|demo|karaoke|sped up|slowed|cover)\b/i;

function durationScore(a?: number | null, b?: number | null): number {
  if (!a || !b) return 0.5;
  const d = Math.abs(a - b);
  return d <= 2 ? 1 : d <= 5 ? 0.75 : d <= 10 ? 0.35 : 0;
}

function versionPenalty(a: string, b: string): number {
  return VERSION_WORDS.test(a) !== VERSION_WORDS.test(b) ? 0.6 : 1;
}

export const MATCHED = 0.85;
export const REVIEW = 0.6;

/** Finds the Tidal equivalent of an outside track or record, with a confidence score. */
export class Matcher {
  private official: TidalOfficialClient;

  constructor(private ctx: Ctx) {
    this.official = new TidalOfficialClient(ctx.cfg.tidalOpenApiUrl, ctx.cfg.tidalAuthUrl, () => ({
      id: ctx.settings.get('tidalClientId'),
      secret: ctx.settings.get('tidalClientSecret'),
    }));
  }

  scoreTrack(ext: ExternalTrack, t: Track): number {
    const fullTitle = t.version ? `${t.title} (${t.version})` : t.title;
    const ts = Math.max(similarity(normText(fullTitle), normText(ext.title)), similarity(normText(t.title), normText(ext.title)));
    const as = ext.artists.length
      ? Math.max(0, ...ext.artists.flatMap((ea) => t.artists.map((ta) => similarity(normArtist(ta.name), normArtist(ea)))))
      : 0.5;
    const ds = durationScore(ext.duration, t.duration);
    let score = ts * 0.55 + as * 0.35 + ds * 0.1;
    score *= versionPenalty(fullTitle, ext.title);
    if (!ext.artists.length) score = Math.min(score, 0.75);
    return Math.round(score * 1000) / 1000;
  }

  async matchTrack(ext: ExternalTrack): Promise<{ match: Track | null; confidence: number }> {
    const tidal = this.ctx.tidal;
    const isrc = normIsrc(ext.isrc);
    if (isrc) {
      let found: Track[] = [];
      if (this.official.configured) {
        const country = (await this.ctx.tidarr.info()).country;
        const ids = await this.official.trackIdsByIsrc(isrc, country);
        for (const id of ids.slice(0, 3)) {
          try {
            found.push(await tidal.track(id));
          } catch {
            /* gone */
          }
        }
      }
      if (!found.length) found = await tidal.tracksByIsrc(isrc);
      const best = found.map((t) => ({ t, s: this.scoreTrack(ext, t) })).sort((a, b) => b.s - a.s)[0];
      if (best && best.s >= 0.5) return { match: best.t, confidence: Math.max(best.s, 0.97) };
    }
    const artist = ext.artists[0] ?? '';
    const queries = [`${artist} ${ext.title}`.trim(), ext.title];
    let best: { t: Track; s: number } | null = null;
    for (const q of queries) {
      try {
        const r = await tidal.search(q, 15);
        for (const t of r.tracks) {
          const s = this.scoreTrack(ext, t);
          if (!best || s > best.s || (s === best.s && (t.popularity ?? 0) > (best.t.popularity ?? 0))) best = { t, s };
        }
      } catch {
        /* keep going */
      }
      if (best && best.s >= MATCHED) break;
    }
    return best ? { match: best.t, confidence: best.s } : { match: null, confidence: 0 };
  }

  scoreAlbum(r: { artist: string; title: string; year: number | null; trackCount: number | null }, a: Album): number {
    const ts = similarity(normText(a.title), normText(r.title));
    const as = Math.max(0, ...a.artists.map((x) => similarity(normArtist(x.name), normArtist(r.artist))));
    const tc = r.trackCount && a.numberOfTracks ? (Math.abs(r.trackCount - a.numberOfTracks) <= 1 ? 1 : Math.abs(r.trackCount - a.numberOfTracks) <= 4 ? 0.6 : 0.2) : 0.5;
    const yr = r.year && a.releaseDate ? (Math.abs(r.year - Number(a.releaseDate.slice(0, 4))) <= 1 ? 1 : 0.4) : 0.5;
    return Math.round((ts * 0.5 + as * 0.35 + tc * 0.1 + yr * 0.05) * 1000) / 1000;
  }

  async matchAlbum(r: { artist: string; title: string; year: number | null; trackCount: number | null; barcode: string | null }): Promise<{ match: Album | null; confidence: number }> {
    const tidal = this.ctx.tidal;
    const barcode = normBarcode(r.barcode);
    if (barcode.length >= 8) {
      let found: Album[] = [];
      if (this.official.configured) {
        const country = (await this.ctx.tidarr.info()).country;
        for (const variant of [barcode, barcode.padStart(12, '0'), barcode.padStart(13, '0')]) {
          const ids = await this.official.albumIdsByBarcode(variant, country);
          for (const id of ids.slice(0, 2)) {
            try {
              found.push((await tidal.album(id)).album);
            } catch {
              /* gone */
            }
          }
          if (found.length) break;
        }
      }
      if (!found.length) found = await tidal.albumsByUpc(barcode);
      const best = found.map((a) => ({ a, s: this.scoreAlbum(r, a) })).sort((x, y) => y.s - x.s)[0];
      if (best && best.s >= 0.45) return { match: best.a, confidence: Math.max(best.s, 0.97) };
    }
    let best: { a: Album; s: number } | null = null;
    for (const q of [`${r.artist} ${r.title}`, r.title]) {
      try {
        const res = await tidal.search(q, 15);
        for (const a of res.albums) {
          const s = this.scoreAlbum(r, a);
          if (!best || s > best.s) best = { a, s };
        }
      } catch {
        /* keep going */
      }
      if (best && best.s >= MATCHED) break;
    }
    return best ? { match: best.a, confidence: best.s } : { match: null, confidence: 0 };
  }
}
