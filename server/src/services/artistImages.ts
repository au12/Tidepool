import type { ArtistPicturesStatus } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { normText } from '../lib/normalize.js';
import type { NnArtist } from '../integrations/ndnative.js';

const MISS_TTL = 30 * 24 * 3600_000;
const HINT_TTL = 365 * 24 * 3600_000;
const PER_RUN = 400;
const SIZE = 750;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type ArtistImageStatus = ArtistPicturesStatus;

/**
 * Whether Navidrome still lacks a picture for this artist.
 * Newer Navidrome says so directly (imageHash / imageAbsent). When it is still working an artist
 * out, neither is set and we wait. Older Navidrome has neither on any artist, so the only clue is
 * whether an outside service (Last.fm, Deezer, Spotify) gave it a picture URL.
 */
export function needsPicture(a: NnArtist, newNavidrome: boolean): boolean {
  if (a.missing || a.uploadedImage) return false;
  if (newNavidrome) return a.imageAbsent === true && !a.imageHash;
  const url = a.largeImageUrl || a.mediumImageUrl || a.smallImageUrl || '';
  // Last.fm's "no picture" star counts as nothing.
  return !url || url.includes('2a96cbd8b46e442fc41c2b86b821562f');
}

export interface PhotoCandidate {
  id: string;
  name: string;
  picture: string | null;
}

/**
 * Picks the Tidal artist for a Navidrome artist name: the name has to match exactly (ignoring
 * case, accents and punctuation). When Tidal has several artists by that name, the one sharing the
 * most album titles with the library wins; with no overlap, Tidal's own ranking (most popular first).
 */
export async function pickArtist(name: string, found: PhotoCandidate[], libraryAlbums: string[], tidalAlbums: (id: string) => Promise<string[]>): Promise<PhotoCandidate | null> {
  const key = normText(name);
  if (!key) return null;
  const same = found.filter((c) => normText(c.name) === key);
  if (same.length <= 1) return same[0] ?? null;
  const mine = new Set(libraryAlbums.map(normText).filter(Boolean));
  let best = same[0]!;
  let bestHits = 0;
  for (const c of same.slice(0, 4)) {
    const titles = await tidalAlbums(c.id).catch(() => [] as string[]);
    const hits = titles.filter((t) => mine.has(normText(t))).length;
    if (hits > bestHits) {
      best = c;
      bestHits = hits;
    }
  }
  return best;
}

/**
 * Gives Navidrome artists with no picture their photo from Tidal (through tidarr).
 * The picture is uploaded to Navidrome the same way its own Upload button does it, so it lives in
 * Navidrome's data folder: nothing is added to the music folders, no scan is needed, and every app
 * that shows Navidrome artist art picks it up. Needs Navidrome 0.61+ and the service account.
 * Runs nightly, after downloads, and from Admin. Artists Tidal can't match are retried after 30 days.
 */
export class ArtistImageService {
  private running = false;
  private progress = { done: 0, total: 0, added: 0 };
  private message: string | null = null;

  constructor(private ctx: Ctx) {}

  get status(): ArtistImageStatus {
    return {
      enabled: this.ctx.settings.get('fillArtistImages'),
      running: this.running,
      ...this.progress,
      lastRun: this.ctx.kv.get<string>('ai:last') ?? null,
      message: this.message,
    };
  }

  /** Remember which Tidal artist a download came from, so the match needs no guessing. */
  hint(artists: { id?: string | number | null; name?: string | null }[]): void {
    for (const a of artists) {
      const key = normText(a.name);
      if (key && a.id) this.ctx.kv.set(`ai:hint:${key}`, String(a.id), HINT_TTL);
    }
  }

  /** After a download: wait for Navidrome to look for its own picture first, then fill these artists. */
  afterDownload(artists: { id?: string | number | null; name?: string | null }[]): void {
    this.hint(artists);
    for (const a of artists) if (a.name) this.pending.add(a.name);
    if (!this.pending.size || !this.ctx.settings.get('fillArtistImages') || this.timer) return;
    const later = () => {
      this.timer = setTimeout(() => {
        if (this.running) return later();
        this.timer = null;
        const names = [...this.pending];
        this.pending.clear();
        void this.fill(names).catch((err) => this.ctx.log.debug({ err }, 'artist pictures after download failed'));
      }, 3 * 60_000);
      this.timer.unref();
    };
    later();
  }

  private pending = new Set<string>();
  private timer: NodeJS.Timeout | null = null;

  private async libraryAlbums(artistId: string, name: string): Promise<string[]> {
    const native = this.ctx.libtools.native;
    const key = normText(name);
    this.albumsCache ??= native.albums().catch(() => []);
    const all = await this.albumsCache;
    return all.filter((a) => a.albumArtistId === artistId || normText(a.albumArtist) === key).map((a) => a.name);
  }

  private albumsCache: ReturnType<LibraryToolsNative['albums']> | null = null;

  private async findPhoto(a: NnArtist): Promise<string | null> {
    const key = normText(a.name);
    const hinted = this.ctx.kv.get<string>(`ai:hint:${key}`);
    if (hinted) {
      const pic = await this.ctx.tidal.artistPhoto(hinted).catch(() => null);
      if (pic) return pic;
    }
    const found = await this.ctx.tidal.artistPhotos(a.name, 10);
    const pick = await pickArtist(a.name, found, await this.libraryAlbums(a.id, a.name), async (id) => {
      const [albums, singles] = await Promise.all([this.ctx.tidal.artistAlbums(id, 'ALBUMS', 50), this.ctx.tidal.artistAlbums(id, 'EPSANDSINGLES', 50)]);
      return [...albums, ...singles].map((x) => x.title);
    });
    return pick?.picture ?? null;
  }

  /** Fill pictures for every artist that needs one, or only the named ones. Returns how many were added. */
  async fill(onlyNames?: string[]): Promise<number> {
    if (!this.ctx.settings.get('fillArtistImages') || this.running) return 0;
    const native = this.ctx.libtools.native;
    if (!native.configured) {
      this.message = 'Set the Navidrome service account (a Navidrome admin) in Admin, Settings first.';
      return 0;
    }
    if (!this.ctx.tidarrs.configured) {
      this.message = 'Add a tidarr in Admin, Settings first.';
      return 0;
    }
    this.running = true;
    this.albumsCache = null;
    let added = 0;
    try {
      const artists = await native.artists();
      const newNavidrome = artists.some((a) => a.imageHash !== undefined || a.imageAbsent !== undefined);
      const wanted = onlyNames ? new Set(onlyNames.map(normText)) : null;
      const todo = artists
        .filter((a) => (!wanted || wanted.has(normText(a.name))) && needsPicture(a, newNavidrome))
        .filter((a) => (wanted ? true : !this.ctx.kv.get(`ai:miss:${a.id}`)))
        .slice(0, PER_RUN);
      this.progress = { done: 0, total: todo.length, added: 0 };
      this.message = null;
      for (const a of todo) {
        this.progress.done++;
        try {
          const picture = await this.findPhoto(a);
          if (!picture) {
            this.ctx.kv.set(`ai:miss:${a.id}`, 1, MISS_TTL);
            continue;
          }
          const img = await this.ctx.images.get(picture, SIZE);
          const ok = await native.uploadArtistImage(a.id, img.body, img.type);
          if (!ok) {
            // A 404 can also mean the artist just went away; check before blaming Navidrome.
            const still = await native.artist(a.id).catch(() => null);
            if (!still) continue;
            this.message = 'Navidrome 0.61 or newer is needed to give artists a picture. Update Navidrome, then run this again.';
            break;
          }
          added++;
          this.progress.added++;
          this.ctx.kv.delete(`ai:miss:${a.id}`);
        } catch (err) {
          this.ctx.log.debug({ err, artist: a.name }, 'artist picture failed');
        }
        await sleep(400);
      }
      this.ctx.kv.set('ai:last', new Date().toISOString());
      if (added) this.ctx.log.info({ added }, 'Added artist pictures from Tidal to Navidrome');
    } finally {
      this.running = false;
      this.albumsCache = null;
    }
    return added;
  }
}

type LibraryToolsNative = Ctx['libtools']['native'];
