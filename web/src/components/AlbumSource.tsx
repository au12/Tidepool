import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import type { AlbumLink } from '@tidepool/shared';
import { get } from '../lib/api';

/**
 * "In my library / Full album": flips an album between the songs you have (Navidrome) and the
 * whole release on Tidal, where the missing songs can be fetched. Replaces the page in history
 * so Back still goes to where you came from.
 */
export function AlbumSourceSwitch({ current, libraryId, tidalId }: { current: 'library' | 'tidal'; libraryId?: string | null; tidalId?: string | null }) {
  const navigate = useNavigate();
  if (!libraryId || !tidalId) return null;
  const go = (to: 'library' | 'tidal') => {
    if (to === current) return;
    navigate(to === 'library' ? `/library/album/${libraryId}` : `/album/${tidalId}`, { replace: true });
  };
  const opt = (v: 'library' | 'tidal', label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={current === v}
      onClick={() => go(v)}
      className={`h-8 rounded-full px-3.5 text-sm font-semibold transition ${current === v ? 'bg-ink text-bg shadow-sm' : 'text-ink-2 hover:text-ink'}`}
    >
      {label}
    </button>
  );
  return (
    <div role="tablist" aria-label="Show this album" className="inline-flex shrink-0 rounded-full bg-surface-2/80 p-1 ring-1 ring-inset ring-line">
      {opt('library', 'In my library')}
      {opt('tidal', 'Full album')}
    </div>
  );
}

/** The Tidal release that matches a library album (cached on the server for a month). */
export function useTidalAlbumFor(libraryAlbumId: string) {
  return useQuery({
    queryKey: ['album-link', libraryAlbumId],
    queryFn: () => get<AlbumLink>(`/api/library/album/${encodeURIComponent(libraryAlbumId)}/tidal`),
    enabled: !!libraryAlbumId,
    staleTime: 60 * 60_000,
    retry: false,
  });
}
