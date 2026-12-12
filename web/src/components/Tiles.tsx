import type { MouseEvent, ReactNode } from 'react';
import { Link } from 'react-router';
import { Check } from 'lucide-react';
import type { Album, Artist, BrowseLink, Mix, Playlist, Track } from '@tidepool/shared';
import { Artwork } from './Artwork';
import { PlayButton } from './PlayButton';
import { albumKind, releaseLabel, year } from '../lib/format';

/** Name the clicked artwork so the browser can morph it into the next page's hero. */
export function markHero(e: MouseEvent<HTMLElement>): void {
  // Only one element may carry the name, so clear the current page's hero first.
  document.querySelectorAll<HTMLElement>('[data-hero], [style*="hero-art"]').forEach((el) => (el.style.viewTransitionName = ''));
  const art = e.currentTarget.querySelector<HTMLElement>('[data-art]');
  if (art) {
    art.dataset.hero = '1';
    art.style.viewTransitionName = 'hero-art';
  }
}

function LibTick({ show, corner = "bottom" }: { show: boolean; corner?: "top" | "bottom" }) {
  if (!show) return null;
  return (
    <span className={`absolute right-2 ${corner === "top" ? "top-2" : "bottom-2"} flex h-6 w-6 items-center justify-center rounded-full bg-glass text-glass-ink shadow`} title="In your library">
      <Check className="h-3.5 w-3.5" strokeWidth={3} />
    </span>
  );
}

export function AlbumTile({ album, sub, className = '' }: { album: Album; sub?: ReactNode; className?: string }) {
  const have = album.lib?.state === 'full';
  return (
    <Link to={`/album/${album.id}`} viewTransition onClick={markHero} className={`group block w-[9.5rem] shrink-0 sm:w-44 ${className}`}>
      <div className="relative" data-art>
        <Artwork image={album.cover} size={320} className="aspect-square w-full" alt="" />
        <LibTick show={have} />
        {album.lib?.state === 'partial' && (
          <span className="absolute right-2 bottom-2 rounded-full bg-sand px-2 text-xs font-bold leading-6 text-sand-ink numeric">
            {album.lib.have}/{album.lib.total}
          </span>
        )}
      </div>
      <p className="mt-2 line-clamp-1 font-semibold text-ink">{album.title}</p>
      <p className="line-clamp-1 text-sm text-ink-2">{sub ?? `${album.artists[0]?.name ?? ''}${album.releaseDate ? `, ${year(album.releaseDate)}` : ''}`}</p>
    </Link>
  );
}

export function NewReleaseTile({ album }: { album: Album }) {
  return <AlbumTile album={album} sub={`${album.artists[0]?.name ?? ''}, ${albumKind(album.type).toLowerCase()} ${releaseLabel(album.releaseDate).toLowerCase()}`} />;
}

export function ArtistTile({ artist, className = '' }: { artist: Artist; className?: string }) {
  return (
    <Link to={`/artist/${artist.id}`} viewTransition onClick={markHero} className={`group block w-32 shrink-0 text-center sm:w-36 ${className}`}>
      <div className="relative" data-art>
        <Artwork image={artist.picture} size={320} round className="aspect-square w-full" alt="" />
      </div>
      <p className="mt-2 line-clamp-1 font-semibold text-ink">{artist.name}</p>
      <p className="line-clamp-1 text-sm text-ink-2">{artist.lib?.state === 'full' ? 'In your library' : 'Artist'}</p>
    </Link>
  );
}

export function PlaylistTile({ playlist, className = '' }: { playlist: Playlist; className?: string }) {
  return (
    <Link to={`/playlist/${playlist.id}`} viewTransition onClick={markHero} className={`group block w-[9.5rem] shrink-0 sm:w-44 ${className}`}>
      <div className="relative" data-art>
        <Artwork image={playlist.image} size={320} className="aspect-square w-full" alt="" />
      </div>
      <p className="mt-2 line-clamp-1 font-semibold text-ink">{playlist.title}</p>
      <p className="line-clamp-1 text-sm text-ink-2">{playlist.creator ? `By ${playlist.creator}` : `${playlist.numberOfTracks} songs`}</p>
    </Link>
  );
}

export function MixTile({ mix, className = '' }: { mix: Mix; className?: string }) {
  return (
    <Link to={`/mix/${mix.id}`} viewTransition onClick={markHero} className={`group block w-[9.5rem] shrink-0 sm:w-44 ${className}`}>
      <div className="relative" data-art>
        <Artwork image={mix.image} size={320} className="aspect-square w-full" alt="" />
      </div>
      <p className="mt-2 line-clamp-1 font-semibold text-ink">{mix.title}</p>
      <p className="line-clamp-1 text-sm text-ink-2">{mix.subtitle ?? 'Mix'}</p>
    </Link>
  );
}

/** A song as a square: tap the art to preview, tap the words to open its album. */
export function SongTile({ track, queue, context, note }: { track: Track; queue?: Track[]; context?: string; note?: string }) {
  return (
    <div className="group w-[9.5rem] shrink-0 sm:w-44">
      <div className="relative">
        <Artwork image={track.album?.cover} size={320} className="aspect-square w-full" alt="" />
        <PlayButton track={track} queue={queue} context={context} size="md" className="absolute right-2 bottom-2 shadow-lg" />
        <LibTick show={track.lib?.state === 'full'} corner="top" />
      </div>
      <Link to={track.album ? `/album/${track.album.id}` : `/artist/${track.artists[0]?.id}`} className="block">
        <p className="mt-2 line-clamp-1 font-semibold text-ink">{track.title}</p>
        <p className="line-clamp-1 text-sm text-ink-2">{track.artists.map((a) => a.name).join(', ')}</p>
        {note && <p className="mt-0.5 line-clamp-1 text-xs text-ink-3">{note}</p>}
      </Link>
    </div>
  );
}

export function GenreChip({ link, index }: { link: BrowseLink; index: number }) {
  const hues = ['#2f8f83', '#b65c8c', '#c27b3a', '#4b6fd1', '#7a5bc9', '#3f9a5c', '#c4504a', '#2a7aa0'];
  return (
    <Link
      to={`/browse/${link.path}`}
      className="relative flex h-20 items-end overflow-hidden rounded-2xl px-4 pb-3 font-display text-lg font-[700] text-white transition active:scale-[0.98]"
      style={{ background: `linear-gradient(135deg, ${hues[index % hues.length]}, color-mix(in oklab, ${hues[index % hues.length]} 55%, #06222b))` }}
    >
      <span className="relative">{link.title}</span>
    </Link>
  );
}

export function Rail({ children }: { children: ReactNode }) {
  return <div className="scroll-x -mx-4 flex scroll-px-4 gap-4 px-4 pb-1 sm:-mx-8 sm:scroll-px-8 sm:px-8">{children}</div>;
}
