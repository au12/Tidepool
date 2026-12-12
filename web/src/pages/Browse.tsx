import { useNavigate, useParams } from 'react-router';
import { ChevronLeft } from 'lucide-react';
import type { BrowseSection } from '@tidepool/shared';
import { AlbumTile, ArtistTile, GenreChip, MixTile, PlaylistTile, Rail } from '../components/Tiles';
import { TrackRow } from '../components/TrackRow';
import { ErrorNote, Section } from '../components/ui';
import { useBrowse } from '../lib/hooks';

export function SectionView({ s }: { s: BrowseSection }) {
  const title = s.title || 'More to explore';
  switch (s.kind) {
    case 'albums':
      return (
        <Section title={title}>
          <Rail>
            {s.items.map((a) => (
              <AlbumTile key={a.id} album={a} />
            ))}
          </Rail>
        </Section>
      );
    case 'tracks':
      return (
        <Section title={title}>
          <div className="-mx-2 grid gap-0.5 lg:grid-cols-2 lg:gap-x-6">
            {s.items.slice(0, 10).map((t) => (
              <TrackRow key={t.id} track={t} queue={s.items} context={title} />
            ))}
          </div>
        </Section>
      );
    case 'playlists':
      return (
        <Section title={title}>
          <Rail>
            {s.items.map((p) => (
              <PlaylistTile key={p.id} playlist={p} />
            ))}
          </Rail>
        </Section>
      );
    case 'artists':
      return (
        <Section title={title}>
          <Rail>
            {s.items.map((a) => (
              <ArtistTile key={a.id} artist={a} />
            ))}
          </Rail>
        </Section>
      );
    case 'mixes':
      return (
        <Section title={title}>
          <Rail>
            {s.items.map((m) => (
              <MixTile key={m.id} mix={m} />
            ))}
          </Rail>
        </Section>
      );
    case 'links':
      return (
        <Section title={title}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {s.items.map((l, i) => (
              <GenreChip key={l.path} link={l} index={i} />
            ))}
          </div>
        </Section>
      );
  }
}

export function Browse() {
  const { path = 'explore' } = useParams();
  const navigate = useNavigate();
  const q = useBrowse(path);
  return (
    <div className="pt-2 lg:pt-0">
      <button type="button" onClick={() => navigate(-1)} className="-ml-2 mt-2 inline-flex h-10 items-center gap-1 rounded-full pr-3 pl-1 text-sm font-semibold text-ink-2 hover:text-ink">
        <ChevronLeft className="h-5 w-5" />
        Back
      </button>
      <h1 className="mt-2 text-[2.25rem] font-[760] leading-none sm:text-[2.75rem]">{q.data?.title ?? ' '}</h1>
      {q.isLoading && <div className="skeleton mt-8 h-48 rounded-3xl" />}
      {q.isError && <ErrorNote error={q.error} retry={() => void q.refetch()} />}
      {q.data?.sections.map((s) => (
        <SectionView key={s.id} s={s} />
      ))}
    </div>
  );
}
