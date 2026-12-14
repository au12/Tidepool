import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Radio } from 'lucide-react';
import type { Me } from '@tidepool/shared';
import { DetailHero } from '../components/DetailHero';
import { AlbumSourceSwitch } from '../components/AlbumSource';
import { GetButton } from '../components/GetButton';
import { PlayButton } from '../components/PlayButton';
import { AlbumTile, Rail } from '../components/Tiles';
import { TrackRow } from '../components/TrackRow';
import { Chip, ErrorNote, Section } from '../components/ui';
import { useAlbum } from '../lib/hooks';
import { albumKind, longDuration, plural, year } from '../lib/format';

function HeroSkeleton() {
  return (
    <div className="flex flex-col items-center gap-6 pt-12 md:flex-row md:items-end">
      <div className="skeleton aspect-square w-[min(72vw,17rem)] rounded-[1.1rem] md:w-60" />
      <div className="w-full max-w-md space-y-3">
        <div className="skeleton h-10 w-3/4 rounded-xl" />
        <div className="skeleton h-5 w-1/2 rounded-lg" />
      </div>
    </div>
  );
}

export function Album({ me }: { me: Me }) {
  const { id = '' } = useParams();
  const q = useAlbum(id);
  const [more, setMore] = useState(false);
  if (q.isLoading) return <HeroSkeleton />;
  if (q.isError || !q.data) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const { album, tracks, review, copyright, moreByArtist } = q.data;
  const first = tracks.find((t) => t.streamable);
  const lib = album.lib;
  return (
    <div>
      <DetailHero
        image={album.cover}
        color={album.color}
        corner={<AlbumSourceSwitch current="tidal" libraryId={lib?.state !== 'none' ? lib?.navidromeId : null} tidalId={album.id} />}
        kicker={
          <span className="inline-flex flex-wrap items-center justify-center gap-2 md:justify-start">
            <span>{albumKind(album.type)}</span>
            {me.isAdmin && album.quality === 'hires' && <Chip tone="glass">Hi-Res</Chip>}
            {album.explicit && <Chip>Explicit</Chip>}
          </span>
        }
        title={album.version ? `${album.title} (${album.version})` : album.title}
        byline={album.artists.map((a, i) => (
          <span key={a.id}>
            {i > 0 && ', '}
            <Link to={`/artist/${a.id}`} className="hover:underline">
              {a.name}
            </Link>
          </span>
        ))}
        meta={`${year(album.releaseDate)}${album.releaseDate ? ', ' : ''}${plural(tracks.length || album.numberOfTracks, 'song')}${album.duration ? `, ${longDuration(album.duration)}` : ''}`}
        actions={
          <>
            <PlayButton track={first} queue={tracks} context={album.title} size="lg" label={`Play ${album.title}`} />
            <GetButton kind="album" id={album.id} lib={lib} req={album.req} />
            {first && (
              <Link to={`/discover?source=radio:track:${first.id}`} className="inline-flex h-12 items-center gap-2 rounded-full px-3 font-semibold text-ink-2 hover:text-ink">
                <Radio className="h-5 w-5" />
                More like this
              </Link>
            )}
          </>
        }
      >
        {lib?.state === 'partial' && (
          <p className="mt-3 text-sm font-semibold text-sand">
            You have {lib.have} of {lib.total} songs. Getting the album fills in the rest.
          </p>
        )}
      </DetailHero>

      <div className="-mx-2 mt-4 grid gap-0.5">
        {tracks.map((t, i) => (
          <TrackRow key={t.id} track={t} queue={tracks} context={album.title} index={i + 1} showArt={false} />
        ))}
      </div>

      {review && (
        <Section title="About this album">
          <p className={`max-w-[68ch] text-[1.0625rem] leading-relaxed text-ink-2 ${more ? '' : 'line-clamp-4'}`}>{review}</p>
          {review.length > 280 && (
            <button type="button" onClick={() => setMore((v) => !v)} className="mt-2 text-sm font-semibold text-glass">
              {more ? 'Show less' : 'Read more'}
            </button>
          )}
        </Section>
      )}

      {moreByArtist.length > 0 && (
        <Section title={`More by ${album.artists[0]?.name ?? 'this artist'}`}>
          <Rail>
            {moreByArtist.map((a) => (
              <AlbumTile key={a.id} album={a} sub={year(a.releaseDate)} />
            ))}
          </Rail>
        </Section>
      )}
      {copyright && <p className="mt-10 text-xs text-ink-3">{copyright}</p>}
    </div>
  );
}
