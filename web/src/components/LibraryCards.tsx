import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ChevronLeft, ChevronRight, Play, Shuffle } from 'lucide-react';
import type { Track } from '@tidepool/shared';
import { Artwork } from './Artwork';
import { Button } from './ui';
import { markHero } from './Tiles';
import { playFrom } from '../state/player';
import { albumArtist, albumTracks, artistTracks, playlistTracks, type NdAlbum, type NdArtist, type NdPlaylist } from '../lib/subsonic';
import { errorMessage } from '../lib/api';
import { toast } from '../state/toast';

const art = (id: string | undefined) => (id ? `nd:${id}` : null);

function start(e: MouseEvent, load: () => Promise<Track[]>, context: string, shuffle = false) {
  e.preventDefault();
  e.stopPropagation();
  playFrom(load, { context, shuffle }).catch((err) => toast.error(errorMessage(err)));
}

/** Round play button that appears over artwork on hover (always visible on touch screens). */
function HoverPlay({ onClick, label }: { onClick: (e: MouseEvent) => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="absolute right-2 bottom-2 flex h-11 w-11 translate-y-1 items-center justify-center rounded-full bg-glass text-glass-ink opacity-0 shadow-lg transition group-hover:translate-y-0 group-hover:opacity-100 focus-visible:translate-y-0 focus-visible:opacity-100 active:scale-90 [@media(hover:none)]:hidden"
    >
      <Play className="h-5 w-5 translate-x-[1px]" fill="currentColor" strokeWidth={0} />
    </button>
  );
}

export function AlbumCard({ album, sub, className = '' }: { album: NdAlbum; sub?: ReactNode; className?: string }) {
  return (
    <Link to={`/library/album/${album.id}`} viewTransition onClick={markHero} className={`group block min-w-0 ${className}`}>
      <div className="relative" data-art>
        <Artwork image={art(album.coverArt)} size={320} className="aspect-square w-full" />
        <HoverPlay label={`Play ${album.name}`} onClick={(e) => start(e, () => albumTracks(album.id), album.name)} />
      </div>
      <p className="mt-2 line-clamp-1 font-semibold text-ink">{album.name}</p>
      <p className="line-clamp-1 text-sm text-ink-2">{sub ?? `${albumArtist(album)}${album.year ? ` · ${album.year}` : ''}`}</p>
    </Link>
  );
}

export function ArtistCard({ artist, className = '' }: { artist: NdArtist; className?: string }) {
  return (
    <Link to={`/library/artist/${artist.id}`} viewTransition onClick={markHero} className={`group block min-w-0 text-center ${className}`}>
      <div className="relative" data-art>
        <Artwork image={art(artist.coverArt ?? `ar-${artist.id}`)} size={320} round className="aspect-square w-full" />
        <HoverPlay label={`Play ${artist.name}`} onClick={(e) => start(e, () => artistTracks(artist.id), artist.name, true)} />
      </div>
      <p className="mt-2 line-clamp-1 font-semibold text-ink">{artist.name}</p>
      <p className="line-clamp-1 text-sm text-ink-2">{artist.albumCount ? `${artist.albumCount} album${artist.albumCount === 1 ? '' : 's'}` : 'Artist'}</p>
    </Link>
  );
}

export function PlaylistCard({ playlist, className = '' }: { playlist: NdPlaylist; className?: string }) {
  return (
    <Link to={`/library/playlist/${playlist.id}`} className={`group block min-w-0 ${className}`}>
      <div className="relative">
        <Artwork image={art(playlist.coverArt)} size={320} className="aspect-square w-full" />
        <HoverPlay label={`Play ${playlist.name}`} onClick={(e) => start(e, () => playlistTracks(playlist.id), playlist.name)} />
      </div>
      <p className="mt-2 line-clamp-1 font-semibold text-ink">{playlist.name}</p>
      <p className="line-clamp-1 text-sm text-ink-2">{playlist.songCount ?? 0} songs{playlist.owner ? ` · ${playlist.owner}` : ''}</p>
    </Link>
  );
}

/** A titled row that scrolls sideways, with arrows on desktop. */
export function Shelf({ title, to, children }: { title: string; to?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const scroll = (dir: 1 | -1) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.9, behavior: 'smooth' });
  return (
    <section className="mt-9">
      <div className="mb-3 flex items-center justify-between gap-4">
        <h2 className="min-w-0 text-[1.375rem] font-[700] text-ink sm:text-2xl">{to ? <Link to={to} className="hover:underline">{title}</Link> : title}</h2>
        <div className="flex shrink-0 items-center gap-1">
          {to && (
            <Link to={to} className="mr-1 text-sm font-bold text-glass hover:underline">
              See all
            </Link>
          )}
          <button type="button" onClick={() => scroll(-1)} aria-label="Scroll left" className="hidden h-8 w-8 items-center justify-center rounded-full bg-surface text-ink-2 hover:text-ink lg:inline-flex">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => scroll(1)} aria-label="Scroll right" className="hidden h-8 w-8 items-center justify-center rounded-full bg-surface text-ink-2 hover:text-ink lg:inline-flex">
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div ref={ref} className="scroll-x -mx-4 flex scroll-px-4 gap-4 px-4 sm:-mx-8 sm:scroll-px-8 sm:px-8 [&>*]:w-[9.25rem] [&>*]:shrink-0 sm:[&>*]:w-44">
        {children}
      </div>
    </section>
  );
}

export function CardGrid({ children, round = false }: { children: ReactNode; round?: boolean }) {
  return <div className={`grid gap-x-4 gap-y-6 ${round ? 'grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))]'} sm:gap-x-5`}>{children}</div>;
}

export function GridSkeleton({ count = 12, round = false }: { count?: number; round?: boolean }) {
  return (
    <CardGrid round={round}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i}>
          <div className={`skeleton aspect-square w-full ${round ? 'rounded-full' : 'rounded-[var(--radius-art)]'}`} />
          <div className="skeleton mt-2 h-4 w-3/4 rounded" />
          <div className="skeleton mt-1.5 h-3.5 w-1/2 rounded" />
        </div>
      ))}
    </CardGrid>
  );
}

/** Play + Shuffle for a list that may need fetching. */
export function PlayShuffle({ load, context, size = 'md' }: { load: () => Promise<Track[]>; context: string; size?: 'sm' | 'md' }) {
  return (
    <>
      <Button variant="primary" size={size} onClick={(e) => start(e, load, context)}>
        <Play className="h-4 w-4" fill="currentColor" strokeWidth={0} />
        Play
      </Button>
      <Button size={size} onClick={(e) => start(e, load, context, true)}>
        <Shuffle className="h-4 w-4" />
        Shuffle
      </Button>
    </>
  );
}

/** Loads more when it scrolls into view. */
export function LoadMore({ onVisible, active }: { onVisible: () => void; active: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const cb = useRef(onVisible);
  cb.current = onVisible;
  useEffect(() => {
    const node = ref.current;
    if (!active || !node) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && cb.current(), { rootMargin: '600px' });
    io.observe(node);
    return () => io.disconnect();
  }, [active]);
  return <div ref={ref} className="h-10" />;
}
