import type {
  Album,
  AlbumDetail,
  Artist,
  ArtistDetail,
  BrowsePage,
  BrowseSection,
  CatalogItem,
  MixDetail,
  Playlist,
  PlaylistDetail,
  SearchResults,
  Track,
} from '@tidepool/shared';
import type { Ctx } from '../context.js';
import type { UserRow } from '../security/sessions.js';

/** Tidal catalog + library state + in-flight requests, merged for the UI. */
export class CatalogService {
  constructor(private ctx: Ctx) {}

  tracks(list: Track[]): Track[] {
    return list.map((t) => ({ ...t, lib: this.ctx.library.trackStatus(t), req: this.ctx.requests.refFor('track', t.id) }));
  }

  albums(list: Album[]): Album[] {
    return list.map((a) => ({ ...a, lib: this.ctx.library.albumStatus(a), req: this.ctx.requests.refFor('album', a.id) }));
  }

  artists(list: Artist[]): Artist[] {
    return list.map((a) => ({ ...a, lib: this.ctx.library.artistStatus(a) }));
  }

  playlists(list: Playlist[]): Playlist[] {
    return list.map((p) => ({ ...p, req: this.ctx.requests.refFor('playlist', p.id) }));
  }

  private item(i: CatalogItem): CatalogItem {
    switch (i.kind) {
      case 'track':
        return { kind: 'track', item: this.tracks([i.item])[0]! };
      case 'album':
        return { kind: 'album', item: this.albums([i.item])[0]! };
      case 'artist':
        return { kind: 'artist', item: this.artists([i.item])[0]! };
      case 'playlist':
        return { kind: 'playlist', item: this.playlists([i.item])[0]! };
      default:
        return i;
    }
  }

  async search(query: string): Promise<SearchResults> {
    const r = await this.ctx.tidal.search(query, 25);
    return {
      query,
      top: r.top.map((i) => this.item(i)),
      tracks: this.tracks(r.tracks),
      albums: this.albums(r.albums),
      artists: this.artists(r.artists),
      playlists: this.playlists(r.playlists),
    };
  }

  async album(id: string): Promise<AlbumDetail> {
    const tidal = this.ctx.tidal;
    const [{ album, copyright, artistId }, tracks, review] = await Promise.all([tidal.album(id), tidal.albumTracks(id), tidal.albumReview(id)]);
    let more: Album[] = [];
    if (artistId) {
      try {
        more = (await tidal.artistAlbums(artistId, 'ALBUMS', 24)).filter((a) => a.id !== album.id).slice(0, 12);
      } catch {
        more = [];
      }
    }
    // Album status from the full track list is more precise than the count heuristic.
    const annotatedTracks = this.tracks(tracks);
    const have = annotatedTracks.filter((t) => t.lib?.state === 'full').length;
    const base = this.albums([album])[0]!;
    const lib =
      have === 0
        ? base.lib
        : have >= tracks.length
          ? { state: 'full' as const, have, total: tracks.length, navidromeId: base.lib?.navidromeId }
          : { state: 'partial' as const, have, total: tracks.length, navidromeId: base.lib?.navidromeId };
    return { album: { ...base, lib }, tracks: annotatedTracks, review, copyright, moreByArtist: this.albums(more) };
  }

  async artist(user: UserRow, id: string): Promise<ArtistDetail> {
    const tidal = this.ctx.tidal;
    const settled = await Promise.allSettled([
      tidal.artist(id),
      tidal.artistBio(id),
      tidal.artistTopTracks(id, 10),
      tidal.artistAlbums(id, 'ALBUMS', 100),
      tidal.artistAlbums(id, 'EPSANDSINGLES', 100),
      tidal.artistAlbums(id, 'COMPILATIONS', 30),
      tidal.similarArtists(id, 14),
    ]);
    const val = <T>(i: number, fallback: T): T => (settled[i]!.status === 'fulfilled' ? (settled[i] as PromiseFulfilledResult<T>).value : fallback);
    if (settled[0]!.status === 'rejected') throw (settled[0] as PromiseRejectedResult).reason;
    const artist = val<Artist>(0, { id, name: 'Artist' });
    const byDate = (a: Album, b: Album) => (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '');
    return {
      artist: this.artists([artist])[0]!,
      bio: val<string | null>(1, null),
      topTracks: this.tracks(val<Track[]>(2, [])),
      albums: this.albums(val<Album[]>(3, []).sort(byDate)),
      singles: this.albums(val<Album[]>(4, []).sort(byDate)),
      appearsOn: this.albums(val<Album[]>(5, [])),
      similar: this.artists(val<Artist[]>(6, [])),
      follow: this.ctx.follows.get(user.id, id),
    };
  }

  async playlist(user: UserRow, id: string): Promise<PlaylistDetail> {
    const [playlist, tracks] = await Promise.all([this.ctx.tidal.playlist(id), this.ctx.tidal.playlistTracks(id, 500)]);
    return {
      playlist: this.playlists([playlist])[0]!,
      tracks: this.tracks(tracks),
      mirror: this.ctx.mirrors.find(user.id, 'tidal', id),
      appends: this.ctx.appends.forPlaylist(user.id, id),
    };
  }

  async mix(id: string): Promise<MixDetail> {
    const { mix, tracks } = await this.ctx.tidal.mix(id);
    return { mix, tracks: this.tracks(tracks) };
  }

  async track(id: string): Promise<Track> {
    return this.tracks([await this.ctx.tidal.track(id)])[0]!;
  }

  section(s: BrowseSection): BrowseSection {
    switch (s.kind) {
      case 'albums':
        return { ...s, items: this.albums(s.items) };
      case 'tracks':
        return { ...s, items: this.tracks(s.items) };
      case 'artists':
        return { ...s, items: this.artists(s.items) };
      case 'playlists':
        return { ...s, items: this.playlists(s.items) };
      default:
        return s;
    }
  }

  async browse(path: string): Promise<BrowsePage> {
    const page = await this.ctx.tidal.page(path);
    return { ...page, sections: page.sections.map((s) => this.section(s)) };
  }

  async more(apiPath: string): Promise<BrowseSection | null> {
    const s = await this.ctx.tidal.pagedList(apiPath);
    return s ? this.section(s) : null;
  }
}
