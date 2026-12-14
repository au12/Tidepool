import { Link } from 'react-router';
import { Layers, Play, Shuffle } from 'lucide-react';
import type { Me } from '@tidepool/shared';
import { Artwork } from '../components/Artwork';
import { AlbumCard, PlaylistCard, Shelf } from '../components/LibraryCards';
import { SongTile } from '../components/Tiles';
import { Button, Empty } from '../components/ui';
import { ScopePicker } from './LibraryPages';
import { albumArtist, albumTracks, randomSongs, useAlbumList, useNdPlaylists, type NdAlbum } from '../lib/subsonic';
import { useForYou } from '../lib/hooks';
import { greeting } from '../lib/format';
import { errorMessage } from '../lib/api';
import { playFrom } from '../state/player';
import { useLibraryScope } from '../state/scope';
import { toast } from '../state/toast';

function JumpBackIn({ album, fresh }: { album: NdAlbum; fresh: boolean }) {
  const folder = useLibraryScope((s) => s.folderId ?? undefined);
  return (
    <section className="dial mt-2 overflow-hidden rounded-[var(--radius-hero)] p-5 sm:p-7">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:gap-7">
        <Link to={`/library/album/${album.id}`} className="shrink-0 self-start">
          <Artwork image={album.coverArt ? `nd:${album.coverArt}` : null} size={480} eager className="h-36 w-36 shadow-[0_20px_40px_-16px_rgba(0,0,0,0.6)] sm:h-44 sm:w-44" />
        </Link>
        <div className="min-w-0">
          <p className="text-xs font-bold tracking-[0.08em] text-white/80 uppercase">{fresh ? 'New in your library' : 'Jump back in'}</p>
          <Link to={`/library/album/${album.id}`} className="mt-1 line-clamp-2 block font-display text-[2rem] leading-[1.02] font-[780] tracking-[-0.03em] hover:underline sm:text-[2.75rem]">
            {album.name}
          </Link>
          <p className="mt-1 line-clamp-1 text-white/85">{[albumArtist(album), album.year].filter(Boolean).join(' · ')}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void playFrom(() => albumTracks(album.id), { context: album.name }).catch((err) => toast.error(errorMessage(err)))}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-lume px-5 font-bold text-lume-ink transition active:scale-[0.97]"
            >
              <Play className="h-4 w-4" fill="currentColor" strokeWidth={0} />
              Play
            </button>
            <button
              type="button"
              onClick={() => void playFrom(() => randomSongs(300, folder), { context: 'Shuffle my library' }).catch((err) => toast.error(errorMessage(err)))}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-white/14 px-5 font-bold text-white ring-1 ring-white/30 ring-inset transition hover:bg-white/20 active:scale-[0.97]"
            >
              <Shuffle className="h-4 w-4" />
              Shuffle my library
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

function AlbumShelf({ title, to, albums }: { title: string; to: string; albums: NdAlbum[] | undefined }) {
  if (!albums?.length) return null;
  return (
    <Shelf title={title} to={to}>
      {albums.map((a) => (
        <AlbumCard key={a.id} album={a} />
      ))}
    </Shelf>
  );
}

export function Home({ me }: { me: Me }) {
  const recent = useAlbumList('recent', 18);
  const newest = useAlbumList('newest', 18);
  const frequent = useAlbumList('frequent', 18);
  const random = useAlbumList('random', 18);
  const starred = useAlbumList('starred', 18);
  const playlists = useNdPlaylists();
  const fy = useForYou();
  const finds = fy.data?.finds ?? [];
  const lead = recent.data?.[0] ?? newest.data?.[0];
  const loading = recent.isLoading || newest.isLoading;
  const empty = !loading && !lead;
  return (
    <div>
      <div className="mt-4 mb-5 flex items-end justify-between gap-4 lg:mt-0">
        <h1 className="text-[2.25rem] leading-none font-[780] sm:text-[2.75rem]">{greeting(me.name.split(/\s+/)[0] ?? me.name)}</h1>
        <ScopePicker />
      </div>
      {loading ? (
        <div className="skeleton h-56 rounded-[var(--radius-hero)]" />
      ) : lead ? (
        <JumpBackIn album={lead} fresh={!recent.data?.length} />
      ) : null}
      {empty && (
        <Empty title="Your library is empty" action={<Link to="/today"><Button variant="primary">Find something new</Button></Link>}>
          Once Navidrome has scanned some music, it shows up here. Get songs and albums from Discover and they land in your library.
        </Empty>
      )}
      <AlbumShelf title="Recently added" to="/library/albums?sort=newest" albums={newest.data} />
      <AlbumShelf title="Recently played" to="/library/albums?sort=recent" albums={recent.data} />
      {!!playlists.data?.length && (
        <Shelf title="Your playlists" to="/library/playlists">
          {playlists.data.slice(0, 18).map((p) => (
            <PlaylistCard key={p.id} playlist={p} />
          ))}
        </Shelf>
      )}
      <AlbumShelf title="On repeat" to="/library/albums?sort=frequent" albums={frequent.data} />
      <AlbumShelf title="Favorite albums" to="/library/albums?sort=starred" albums={starred.data} />
      {finds.length > 0 && (
        <Shelf title="Today’s finds" to="/today">
          {finds.slice(0, 12).map((f) => (
            <SongTile key={f.track.id} track={f.track} queue={finds.map((x) => x.track)} context="Today’s finds" />
          ))}
        </Shelf>
      )}
      <AlbumShelf title="Rediscover" to="/library/albums?sort=random" albums={random.data} />
      {!empty && (
        <Link to="/discover" className="dial mt-10 flex items-center gap-4 overflow-hidden rounded-[var(--radius-hero)] p-5 transition hover:brightness-110">
          <Layers className="h-8 w-8 shrink-0" />
          <span className="min-w-0">
            <span className="block font-display text-xl font-[720]">Find something new</span>
            <span className="block text-white/80">Swipe through songs picked from what you play, and get the ones you like.</span>
          </span>
        </Link>
      )}
    </div>
  );
}
