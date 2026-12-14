import type { PartialAlbum } from '@tidepool/shared';
import type { Ctx } from '../../context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { normArtist, normText } from '../../lib/normalize.js';
import type { NnAlbum, NnSong } from '../../integrations/ndnative.js';
import type { UserRow } from '../../security/sessions.js';
import { qualityScore } from './files.js';

interface TidalMatch {
  tidalId: string | null;
  total: number;
  at: number;
}

export interface UpgradeAlbum extends PartialAlbum {
  /** What a fresh download would be (from tidarr's quality setting). */
  target: string;
}

const MATCH_TTL = 30 * 24 * 3600_000;
const PER_RUN = 200;

/**
 * Finds albums you only have part of, and albums only in lossy quality, by matching them to
 * Tidal. "Get the rest" and "Upgrade" are ordinary album downloads through the tidarr that
 * feeds that library; when they land, the duplicate merge folds them into the album and keeps
 * the best copy of every song.
 */
export class CompletionService {
  private checking = false;
  private progress = { done: 0, total: 0 };

  constructor(private ctx: Ctx) {}

  get status(): { checking: boolean; done: number; total: number; lastRun: string | null } {
    return { checking: this.checking, ...this.progress, lastRun: this.ctx.kv.get<string>('lt:completion:last') ?? null };
  }

  private match(albumId: string): TidalMatch | undefined {
    return this.ctx.kv.get<TidalMatch>(`lt:tidal:${albumId}`);
  }

  /** Which tidarr downloads into each library. Saved choice, else a guess from names, else the default. */
  tidarrFor(libraryId: number, libraryName: string): string | null {
    let map: Record<string, string> = {};
    try {
      map = JSON.parse(this.ctx.settings.get('libraryTidarrs') || '{}') as Record<string, string>;
    } catch {
      /* empty */
    }
    const saved = map[String(libraryId)];
    const list = this.ctx.tidarrs.list();
    if (saved && list.some((t) => t.id === saved)) return saved;
    const words = new Set(libraryName.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !['music', 'library'].includes(w)));
    const named = list.find((t) => t.name.toLowerCase().split(/[^a-z0-9]+/).some((w) => words.has(w)));
    if (named) return named.id;
    return list.find((t) => t.isDefault)?.id ?? list[0]?.id ?? null;
  }

  setTidarrFor(libraryId: number, instanceId: string | null): void {
    let map: Record<string, string> = {};
    try {
      map = JSON.parse(this.ctx.settings.get('libraryTidarrs') || '{}') as Record<string, string>;
    } catch {
      /* empty */
    }
    if (instanceId) {
      if (!this.ctx.tidarrs.list().some((t) => t.id === instanceId)) throw badRequest('No such tidarr.');
      map[String(libraryId)] = instanceId;
    } else delete map[String(libraryId)];
    this.ctx.settings.set({ libraryTidarrs: JSON.stringify(map) });
  }

  /** Look an album up on Tidal: same title (ignoring edition notes) and same main artist. */
  private async findOnTidal(a: NnAlbum): Promise<TidalMatch> {
    const res = await this.ctx.tidal.search(`${a.albumArtist} ${a.name}`, 10);
    const wantT = normText(a.name);
    const wantA = normArtist(a.albumArtist);
    const cands = res.albums.filter((x) => normText(x.title) === wantT && x.artists.some((ar) => normArtist(ar.name) === wantA));
    // Prefer the edition with at least as many songs as we have, then the smallest such (standard over deluxe).
    cands.sort((x, y) => {
      const xo = x.numberOfTracks >= a.songCount ? 0 : 1;
      const yo = y.numberOfTracks >= a.songCount ? 0 : 1;
      return xo - yo || x.numberOfTracks - y.numberOfTracks;
    });
    const best = cands[0];
    return { tidalId: best?.id ?? null, total: best?.numberOfTracks ?? 0, at: Date.now() };
  }

  /** Match up to PER_RUN albums that haven't been checked in the last 30 days. */
  async check(force = false): Promise<void> {
    if (this.checking) return;
    if (!this.ctx.libtools.native.configured || !this.ctx.tidarrs.configured) return;
    this.checking = true;
    try {
      const albums = (await this.ctx.libtools.native.albums()).filter((a) => !a.missing && !a.compilation);
      const todo = albums.filter((a) => {
        const m = this.match(a.id);
        return force || !m || Date.now() - m.at > MATCH_TTL;
      });
      const batch = todo.slice(0, PER_RUN);
      this.progress = { done: 0, total: batch.length };
      for (const a of batch) {
        try {
          this.ctx.kv.set(`lt:tidal:${a.id}`, await this.findOnTidal(a), MATCH_TTL * 2);
        } catch (err) {
          this.ctx.log.debug({ err, album: a.name }, 'tidal lookup failed');
        }
        this.progress.done++;
      }
      this.ctx.kv.set('lt:completion:last', new Date().toISOString());
    } finally {
      this.checking = false;
    }
  }

  private requested(tidalId: string): boolean {
    return !!this.ctx.db.get("SELECT 1 FROM requests WHERE kind = 'album' AND tidal_id = ? AND status IN ('pending_approval','queued','downloading','processing','importing')", tidalId);
  }

  private tidarrQuality(): string {
    return 'FLAC';
  }

  /** Albums with fewer songs than the Tidal release. */
  async partial(): Promise<PartialAlbum[]> {
    const albums = await this.ctx.libtools.native.albums();
    const out: PartialAlbum[] = [];
    for (const a of albums) {
      if (a.missing) continue;
      const m = this.match(a.id);
      if (!m?.tidalId || m.total <= a.songCount) continue;
      out.push({ albumId: a.id, name: a.name, artist: a.albumArtist, have: a.songCount, total: m.total, tidalId: m.tidalId, coverId: `al-${a.id}`, quality: '', requested: this.requested(m.tidalId) });
    }
    return out.sort((x, y) => y.total - y.have - (x.total - x.have) || x.artist.localeCompare(y.artist));
  }

  /** Albums where any song is lossy (MP3, AAC, Opus...) and Tidal has the album. */
  async lossy(): Promise<UpgradeAlbum[]> {
    const songs = await this.ctx.libtools.native.allSongs();
    const worst = new Map<string, NnSong>();
    for (const s of songs) {
      if (s.missing) continue;
      const w = worst.get(s.albumId);
      if (!w || qualityScore(s) < qualityScore(w)) worst.set(s.albumId, s);
    }
    const out: UpgradeAlbum[] = [];
    for (const [albumId, s] of worst) {
      if (qualityScore(s) >= 1_000_000) continue;
      const m = this.match(albumId);
      if (!m?.tidalId) continue;
      out.push({
        albumId,
        name: s.album,
        artist: s.albumArtist,
        have: 0,
        total: m.total,
        tidalId: m.tidalId,
        coverId: `al-${albumId}`,
        quality: `${(s.suffix || '').toUpperCase()}${s.bitRate ? ` ${s.bitRate}k` : ''}`,
        requested: this.requested(m.tidalId),
        target: this.tidarrQuality(),
      });
    }
    return out.sort((x, y) => x.artist.localeCompare(y.artist) || x.name.localeCompare(y.name));
  }

  /** Download the full album (to complete it, or to replace lossy files) through the library's tidarr. */
  async get(user: UserRow, albumId: string): Promise<{ requested: boolean }> {
    const m = this.match(albumId);
    if (!m?.tidalId) throw notFound('Tidepool hasn’t matched this album to Tidal yet.');
    const a = await this.ctx.libtools.native.album(albumId);
    const instance = this.tidarrFor(a.libraryId, a.libraryName ?? '');
    await this.ctx.requests.create(user, { kind: 'album', id: m.tidalId, source: 'library', skipLibraryCheck: true, instanceId: instance });
    return { requested: true };
  }
}
