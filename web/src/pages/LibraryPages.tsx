import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ChevronRight, Disc3, Download, Heart, ListMusic, Mic2, Music2, Plus, Search, Shuffle, Sparkles, Tags, Users, RadioTower } from 'lucide-react';
import { PageTitle } from '../components/Shell';
import { AlbumCard, ArtistCard, CardGrid, GridSkeleton, LoadMore, PlaylistCard, PlayShuffle } from '../components/LibraryCards';
import { SongList } from '../components/Songs';
import { Button, Empty, ErrorNote, IconButton, Pills, Section, Sheet, Spinner, TextField } from '../components/ui';
import {
  ALBUM_SORTS,
  randomSongs,
  useAlbumList,
  useAlbumPages,
  useGenres,
  useGenreSongs,
  useMusicFolders,
  useNdArtists,
  useNdPlaylists,
  usePlaylistActions,
  useSongPages,
  useStarred,
  type AlbumSort,
} from '../lib/subsonic';
import { useLibraryScope } from '../state/scope';
import { useRequests } from '../lib/hooks';
import { ACTIVE_REQUEST_STATUSES } from '@tidepool/shared';
import { errorMessage } from '../lib/api';
import { toast } from '../state/toast';

/* ------------------------------------------------------------------ shared bits */

/** "All libraries / Music Library / Allison" when the account can see more than one. */
export function ScopePicker({ className = '' }: { className?: string }) {
  const folders = useMusicFolders();
  const folderId = useLibraryScope((s) => s.folderId);
  const setFolder = useLibraryScope((s) => s.setFolder);
  if (!folders.data || folders.data.length < 2) return null;
  return (
    <label className={`inline-flex h-10 items-center gap-2 rounded-full bg-surface px-4 text-sm font-semibold text-ink-2 ${className}`}>
      <span className="sr-only">Library</span>
      <select value={folderId ?? ''} onChange={(e) => setFolder(e.target.value ? Number(e.target.value) : null)} className="bg-transparent text-ink focus:outline-none">
        <option value="">All libraries</option>
        {folders.data.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function Select<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <label className="inline-flex h-10 items-center gap-2 rounded-full bg-surface px-4 text-sm font-semibold text-ink-2">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value as T)} className="max-w-[11rem] bg-transparent text-ink focus:outline-none">
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Filter({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full bg-surface px-4 text-ink-3 sm:max-w-xs">
      <Search className="h-4 w-4 shrink-0" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="min-w-0 flex-1 bg-transparent text-[0.95rem] text-ink placeholder:text-ink-3 focus:outline-none" />
    </label>
  );
}

function Toolbar({ children }: { children: ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-center gap-2">{children}</div>;
}

/* ------------------------------------------------------------------ Library (phone tab, and desktop overview) */

const SECTIONS = [
  { to: '/library/playlists', label: 'Playlists', icon: ListMusic },
  { to: '/library/albums', label: 'Albums', icon: Disc3 },
  { to: '/library/artists', label: 'Artists', icon: Mic2 },
  { to: '/library/songs', label: 'Songs', icon: Music2 },
  { to: '/library/genres', label: 'Genres', icon: Tags },
  { to: '/library/favorites', label: 'Favorites', icon: Heart },
  { to: '/family', label: 'Family', icon: Users },
  { to: '/radio', label: 'Radio', icon: RadioTower },
  { to: '/downloads', label: 'Downloads', icon: Download },
];

export function LibraryIndex() {
  const recent = useAlbumList('newest', 12);
  const requests = useRequests();
  const active = (requests.data ?? []).filter((r) => ACTIVE_REQUEST_STATUSES.includes(r.status)).length;
  return (
    <div>
      <PageTitle action={<ScopePicker />}>Library</PageTitle>
      <nav aria-label="Library sections" className="grid gap-x-8 sm:grid-cols-2">
        {SECTIONS.map((s) => (
          <Link key={s.to} to={s.to} className="flex h-14 items-center gap-4 border-b border-line text-lg font-semibold hover:text-glass">
            <s.icon className="h-6 w-6 text-glass" />
            <span className="flex-1">{s.label}</span>
            {s.to === '/downloads' && active > 0 && <span className="text-sm text-ink-3">{active} on the way</span>}
            <ChevronRight className="h-5 w-5 text-ink-3" />
          </Link>
        ))}
      </nav>
      <Section title="Recently added" action={<Link to="/library/albums?sort=newest" className="text-sm font-bold text-glass hover:underline">See all</Link>}>
        {recent.isLoading ? (
          <GridSkeleton count={6} />
        ) : (
          <CardGrid>
            {(recent.data ?? []).map((a) => (
              <AlbumCard key={a.id} album={a} />
            ))}
          </CardGrid>
        )}
      </Section>
    </div>
  );
}

/* ------------------------------------------------------------------ Albums */

export function Albums() {
  const [params, setParams] = useSearchParams();
  const sort = (params.get('sort') as AlbumSort | null) ?? 'newest';
  const genre = params.get('genre') ?? '';
  const genres = useGenres();
  const year = new Date().getFullYear() + 1;
  const type: AlbumSort | 'byGenre' = genre ? 'byGenre' : sort;
  const extra = genre ? { genre } : sort === 'byYear' ? { fromYear: year, toYear: 0 } : {};
  const q = useAlbumPages(type as AlbumSort, extra);
  const albums = useMemo(() => q.data?.pages.flat() ?? [], [q.data]);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  return (
    <div>
      <PageTitle action={<ScopePicker />}>Albums</PageTitle>
      <Toolbar>
        <Select label="Sort" value={sort} onChange={(v) => set('sort', v)} options={ALBUM_SORTS} />
        <Select
          label="Genre"
          value={genre}
          onChange={(v) => set('genre', v)}
          options={[{ value: '', label: 'Any' }, ...(genres.data ?? []).map((g) => ({ value: g.value, label: g.value }))]}
        />
        {sort === 'random' && !genre && (
          <Button size="sm" variant="ghost" onClick={() => void q.refetch()}>
            <Shuffle className="h-4 w-4" />
            Shuffle again
          </Button>
        )}
      </Toolbar>
      {q.isLoading ? (
        <GridSkeleton />
      ) : q.isError ? (
        <ErrorNote error={q.error} retry={() => void q.refetch()} />
      ) : !albums.length ? (
        <Empty title={sort === 'starred' ? 'No favorite albums yet' : sort === 'recent' || sort === 'frequent' ? 'Nothing played yet' : 'No albums here'}>
          {sort === 'starred' ? 'Tap the heart on an album to keep it here.' : 'Albums show up here once Navidrome has scanned them.'}
        </Empty>
      ) : (
        <>
          <CardGrid>
            {albums.map((a) => (
              <AlbumCard key={a.id} album={a} />
            ))}
          </CardGrid>
          <LoadMore active={!!q.hasNextPage && !q.isFetchingNextPage} onVisible={() => void q.fetchNextPage()} />
          {q.isFetchingNextPage && <Spinner className="mx-auto my-6" />}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Artists */

export function Artists() {
  const q = useNdArtists();
  const [filter, setFilter] = useState('');
  const f = useDeferredValue(filter.trim().toLowerCase());
  const groups = useMemo(
    () => (q.data ?? []).map((g) => ({ ...g, artists: f ? g.artists.filter((a) => a.name.toLowerCase().includes(f)) : g.artists })).filter((g) => g.artists.length),
    [q.data, f],
  );
  return (
    <div>
      <PageTitle action={<ScopePicker />}>Artists</PageTitle>
      <Toolbar>
        <Filter value={filter} onChange={setFilter} placeholder="Find an artist" />
      </Toolbar>
      {!f && groups.length > 6 && (
        <nav aria-label="Jump to letter" className="mb-6 flex flex-wrap gap-1">
          {groups.map((g) => (
            <a key={g.letter} href={`#letter-${g.letter}`} className="flex h-8 min-w-8 items-center justify-center rounded-lg bg-surface px-2 text-sm font-bold text-ink-2 hover:text-glass">
              {g.letter}
            </a>
          ))}
        </nav>
      )}
      {q.isLoading ? (
        <GridSkeleton round />
      ) : q.isError ? (
        <ErrorNote error={q.error} retry={() => void q.refetch()} />
      ) : !groups.length ? (
        <Empty title={f ? 'No artist by that name' : 'No artists yet'} />
      ) : (
        groups.map((g) => (
          <section key={g.letter} id={`letter-${g.letter}`} className="mb-8 scroll-mt-24">
            <h2 className="mb-3 text-xl font-[720] text-ink-2">{g.letter}</h2>
            <CardGrid round>
              {g.artists.map((a) => (
                <ArtistCard key={a.id} artist={a} />
              ))}
            </CardGrid>
          </section>
        ))
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Songs */

export function Songs() {
  const [filter, setFilter] = useState('');
  const query = useDeferredValue(filter.trim());
  const q = useSongPages(query);
  const folder = useLibraryScope((s) => s.folderId ?? undefined);
  const tracks = useMemo(() => q.data?.pages.flat() ?? [], [q.data]);
  return (
    <div>
      <PageTitle action={<ScopePicker />}>Songs</PageTitle>
      <Toolbar>
        <Filter value={filter} onChange={setFilter} placeholder="Find a song" />
        <PlayShuffle size="sm" context={query ? `Songs matching “${query}”` : 'All songs'} load={async () => (query ? tracks : randomSongs(500, folder))} />
      </Toolbar>
      {q.isLoading ? (
        <Spinner className="mx-auto mt-10" />
      ) : q.isError ? (
        <ErrorNote error={q.error} retry={() => void q.refetch()} />
      ) : (
        <>
          <SongList tracks={tracks} context="Songs" showAlbum empty={<Empty title={query ? 'No songs match' : 'No songs yet'} />} />
          <LoadMore active={!!q.hasNextPage && !q.isFetchingNextPage} onVisible={() => void q.fetchNextPage()} />
          {q.isFetchingNextPage && <Spinner className="mx-auto my-6" />}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Genres */

const GENRE_TINTS = ['#3f6cf5', '#0e8f7a', '#b74f8f', '#e0702a', '#6d4bd1', '#1fb5a8', '#c2410c', '#2563eb', '#be185d', '#4d7c0f'];

export function Genres() {
  const q = useGenres();
  const [filter, setFilter] = useState('');
  const f = filter.trim().toLowerCase();
  const list = (q.data ?? []).filter((g) => !f || g.value.toLowerCase().includes(f));
  return (
    <div>
      <PageTitle>Genres</PageTitle>
      <Toolbar>
        <Filter value={filter} onChange={setFilter} placeholder="Find a genre" />
      </Toolbar>
      {q.isLoading ? (
        <Spinner className="mx-auto mt-10" />
      ) : q.isError ? (
        <ErrorNote error={q.error} retry={() => void q.refetch()} />
      ) : !list.length ? (
        <Empty title="No genres" />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(12rem,1fr))]">
          {list.map((g, i) => (
            <Link
              key={g.value}
              to={`/library/genre/${encodeURIComponent(g.value)}`}
              className="relative flex h-24 flex-col justify-end overflow-hidden rounded-2xl p-3 text-white transition hover:brightness-110"
              style={{ background: `linear-gradient(135deg, ${GENRE_TINTS[i % GENRE_TINTS.length]}, color-mix(in oklab, ${GENRE_TINTS[i % GENRE_TINTS.length]} 45%, #050a3a))` }}
            >
              <span className="line-clamp-1 text-lg font-[720]">{g.value}</span>
              <span className="text-sm text-white/80">
                {g.albumCount} albums · {g.songCount} songs
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function Genre() {
  const { name = '' } = useParams();
  const genre = decodeURIComponent(name);
  const albums = useAlbumList('byGenre' as AlbumSort, 60, { genre });
  const songs = useGenreSongs(genre);
  const [tab, setTab] = useState<'albums' | 'songs'>('albums');
  return (
    <div>
      <PageTitle action={<div className="flex gap-2"><PlayShuffle size="sm" context={genre} load={async () => songs.data ?? []} /></div>}>{genre}</PageTitle>
      <Pills
        value={tab}
        onChange={setTab}
        className="mb-6"
        options={[
          { value: 'albums', label: 'Albums' },
          { value: 'songs', label: 'Songs' },
        ]}
      />
      {tab === 'albums' ? (
        albums.isLoading ? (
          <GridSkeleton />
        ) : (
          <CardGrid>
            {(albums.data ?? []).map((a) => (
              <AlbumCard key={a.id} album={a} />
            ))}
          </CardGrid>
        )
      ) : songs.isLoading ? (
        <Spinner className="mx-auto mt-10" />
      ) : (
        <SongList tracks={songs.data ?? []} context={genre} showAlbum />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Favorites */

export function Favorites() {
  const q = useStarred();
  const [tab, setTab] = useState<'songs' | 'albums' | 'artists'>('songs');
  const d = q.data;
  return (
    <div>
      <PageTitle action={d?.songs.length ? <div className="flex gap-2"><PlayShuffle size="sm" context="Favorites" load={async () => d.songs} /></div> : undefined}>Favorites</PageTitle>
      <Pills
        value={tab}
        onChange={setTab}
        className="mb-6"
        options={[
          { value: 'songs', label: `Songs${d ? ` ${d.songs.length}` : ''}` },
          { value: 'albums', label: `Albums${d ? ` ${d.albums.length}` : ''}` },
          { value: 'artists', label: `Artists${d ? ` ${d.artists.length}` : ''}` },
        ]}
      />
      {q.isLoading ? (
        <Spinner className="mx-auto mt-10" />
      ) : q.isError ? (
        <ErrorNote error={q.error} retry={() => void q.refetch()} />
      ) : tab === 'songs' ? (
        <SongList tracks={d!.songs} context="Favorites" showAlbum empty={<Empty title="No favorite songs yet">Tap the heart on any song to keep it here.</Empty>} />
      ) : tab === 'albums' ? (
        d!.albums.length ? (
          <CardGrid>
            {d!.albums.map((a) => (
              <AlbumCard key={a.id} album={a} />
            ))}
          </CardGrid>
        ) : (
          <Empty title="No favorite albums yet" />
        )
      ) : d!.artists.length ? (
        <CardGrid round>
          {d!.artists.map((a) => (
            <ArtistCard key={a.id} artist={a} />
          ))}
        </CardGrid>
      ) : (
        <Empty title="No favorite artists yet" />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Playlists */

export function NewPlaylistButton({ variant = 'primary', compact = false }: { variant?: 'primary' | 'secondary'; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const actions = usePlaylistActions();
  const navigate = useNavigate();
  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const p = await actions.create(name.trim());
      setOpen(false);
      setName('');
      if (p?.id) navigate(`/library/playlist/${p.id}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {compact ? (
        <IconButton label="New playlist" onClick={() => setOpen(true)} className="h-7 w-7">
          <Plus className="h-4 w-4" />
        </IconButton>
      ) : (
        <Button variant={variant} size="sm" onClick={() => setOpen(true)}>
          <Plus className="h-4 w-4" />
          New playlist
        </Button>
      )}
      <Sheet open={open} onClose={() => setOpen(false)} title="New playlist">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <TextField label="Name" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          <Button type="submit" variant="primary" className="mt-4 w-full" loading={busy} disabled={!name.trim()}>
            Make it
          </Button>
        </form>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            navigate('/library/smart/new');
          }}
          className="mt-5 flex w-full items-center gap-3 rounded-2xl border border-line-strong p-3.5 text-left transition hover:bg-surface"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-glass/15 text-glass">
            <Sparkles className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Smart playlist</span>
            <span className="block text-sm text-ink-2">Fills and updates itself from rules, like “loved rock from the 90s”.</span>
          </span>
          <ChevronRight className="h-4 w-4 text-ink-3" />
        </button>
      </Sheet>
    </>
  );
}

export function Playlists() {
  const q = useNdPlaylists();
  return (
    <div>
      <PageTitle action={<NewPlaylistButton />}>Playlists</PageTitle>
      {q.isLoading ? (
        <GridSkeleton />
      ) : q.isError ? (
        <ErrorNote error={q.error} retry={() => void q.refetch()} />
      ) : !(q.data ?? []).length ? (
        <Empty title="No playlists yet" action={<NewPlaylistButton />}>
          Make one here, or add songs to a new playlist from any song’s menu.
        </Empty>
      ) : (
        <CardGrid>
          {q.data!.map((p) => (
            <PlaylistCard key={p.id} playlist={p} />
          ))}
        </CardGrid>
      )}
    </div>
  );
}

