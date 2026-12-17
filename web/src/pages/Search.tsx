import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ClipboardPaste, Search as SearchIcon, X } from 'lucide-react';
import type { CatalogItem, ResolveResult, Track } from '@tidepool/shared';
import { artistNames } from '@tidepool/shared';
import { Artwork } from '../components/Artwork';
import { GetButton } from '../components/GetButton';
import { PlayButton } from '../components/PlayButton';
import { AlbumTile, ArtistTile, GenreChip, PlaylistTile, Rail, markHero } from '../components/Tiles';
import { TrackRow } from '../components/TrackRow';
import { ErrorNote, Section, Spinner } from '../components/ui';
import { post, errorMessage } from '../lib/api';
import { useBrowse, useSearch } from '../lib/hooks';
import { load, save } from '../lib/storage';
import { toast } from '../state/toast';
import { year } from '../lib/format';
import { useLibrarySearch } from '../lib/subsonic';
import { AlbumCard, ArtistCard, Shelf } from '../components/LibraryCards';
import { SongList } from '../components/Songs';

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function routeFor(r: ResolveResult): string {
  switch (r.kind) {
    case 'import':
      return `/downloads?tab=imports&url=${encodeURIComponent(r.url)}`;
    case 'search':
      return `/search?q=${encodeURIComponent(r.query)}`;
    default:
      return `/${r.kind}/${r.id}`;
  }
}

function TopResult({ item, tracks, context }: { item: CatalogItem; tracks?: Track[]; context?: string }) {
  if (item.kind === 'artist') {
    return (
      <Link to={`/artist/${item.item.id}`} viewTransition onClick={markHero} className="flex items-center gap-4 rounded-3xl bg-surface p-4 transition hover:bg-surface-2">
        <div data-art>
          <Artwork image={item.item.picture} size={240} round className="h-24 w-24" />
        </div>
        <div className="min-w-0">
          <p className="font-display text-2xl font-[740] leading-tight">{item.item.name}</p>
          <p className="text-ink-2">{item.item.lib?.state === 'full' ? 'Artist in your library' : 'Artist'}</p>
        </div>
      </Link>
    );
  }
  if (item.kind === 'album') {
    return (
      <Link to={`/album/${item.item.id}`} viewTransition onClick={markHero} className="flex items-center gap-4 rounded-3xl bg-surface p-4 transition hover:bg-surface-2">
        <div data-art>
          <Artwork image={item.item.cover} size={240} className="h-24 w-24" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 font-display text-2xl font-[740] leading-tight">{item.item.title}</p>
          <p className="text-ink-2">
            {artistNames(item.item.artists)}
            {item.item.releaseDate ? `, ${year(item.item.releaseDate)}` : ''}
          </p>
        </div>
      </Link>
    );
  }
  if (item.kind === 'track') {
    const t = item.item;
    return (
      <div className="flex items-center gap-4 rounded-3xl bg-surface p-4">
        <div className="relative">
          <Artwork image={t.album?.cover} size={240} className="h-24 w-24" />
          <PlayButton track={t} queue={tracks?.some((x) => x.id === t.id) ? tracks : [t, ...(tracks ?? [])]} context={context} size="sm" className="absolute right-1.5 bottom-1.5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 font-display text-2xl font-[740] leading-tight">{t.title}</p>
          <p className="line-clamp-1 text-ink-2">Song by {artistNames(t.artists)}</p>
        </div>
        <GetButton kind="track" id={t.id} lib={t.lib} req={t.req} variant="icon" />
      </div>
    );
  }
  return null;
}

export function Search() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [text, setText] = useState(params.get('q') ?? '');
  const q = useDebounced(text.trim(), 280);
  const results = useSearch(q);
  const qIsLink = /^https?:\/\//i.test(q);
  const lib = useLibrarySearch(qIsLink ? '' : q);
  const explore = useBrowse('explore');
  const [recent, setRecent] = useState<string[]>(() => load<string[]>('recent-searches', []));
  const [resolving, setResolving] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const cur = params.get('q') ?? '';
    if (q !== cur) setParams(q ? { q } : {}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  useEffect(() => {
    if (results.data && q) {
      const next = [q, ...recent.filter((r) => r.toLowerCase() !== q.toLowerCase())].slice(0, 8);
      setRecent(next);
      save('recent-searches', next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results.data]);

  const resolve = async (value: string) => {
    setResolving(true);
    try {
      const r = await post<ResolveResult>('/api/resolve', { url: value });
      if (r.kind === 'search') setText(r.query);
      else navigate(routeFor(r));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setResolving(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (/^https?:\/\//i.test(text.trim()) || /^spotify:/i.test(text.trim())) void resolve(text.trim());
    input.current?.blur();
  };

  const paste = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) return toast.info('Your clipboard is empty.');
      setText(clip.trim());
      if (/https?:\/\//i.test(clip)) await resolve(clip.trim());
    } catch {
      toast.info('Paste the link into the search box instead.');
    }
  };

  const isLink = /^https?:\/\//i.test(text.trim());
  const r = results.data;
  const links = explore.data?.sections.find((s) => s.kind === 'links');

  return (
    <div className="pt-2 lg:pt-0">
      <h1 className="mt-4 mb-5 text-[2.25rem] font-[760] leading-none sm:text-[2.75rem] lg:mt-0">Search</h1>
      <form onSubmit={onSubmit} className="sticky top-[calc(env(safe-area-inset-top)+3.4rem)] z-20 -mx-1 lg:top-4">
        <div className="flex h-14 items-center gap-2 rounded-2xl bg-surface px-4 ring-1 ring-line-strong focus-within:ring-glass">
          <SearchIcon className="h-5 w-5 shrink-0 text-ink-3" />
          <input
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            type="search"
            enterKeyHint="search"
            autoCapitalize="none"
            autoCorrect="off"
            placeholder="Songs, artists, albums, or paste a link"
            aria-label="Search"
            className="h-full min-w-0 flex-1 bg-transparent text-[1.0625rem] text-ink outline-none placeholder:text-ink-3 [&::-webkit-search-cancel-button]:hidden"
          />
          {(results.isFetching || resolving) && <Spinner />}
          {text ? (
            <button type="button" onClick={() => setText('')} aria-label="Clear" className="rounded-full p-1.5 text-ink-3 hover:text-ink">
              <X className="h-5 w-5" />
            </button>
          ) : (
            <button type="button" onClick={() => void paste()} className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1.5 text-sm font-semibold text-ink-2 hover:text-ink">
              <ClipboardPaste className="h-4 w-4" />
              Paste link
            </button>
          )}
        </div>
      </form>

      {isLink && !resolving && (
        <button type="button" onClick={() => void resolve(text.trim())} className="mt-4 w-full rounded-2xl bg-glass/12 px-4 py-3 text-left font-semibold text-glass">
          Find this link on Tidal
        </button>
      )}

      {!q && (
        <>
          {recent.length > 0 && (
            <Section title="Recent searches" action={<button type="button" className="text-sm font-semibold text-ink-3 hover:text-ink-2" onClick={() => { setRecent([]); save('recent-searches', []); }}>Clear</button>}>
              <div className="flex flex-wrap gap-2">
                {recent.map((s) => (
                  <button key={s} type="button" onClick={() => setText(s)} className="rounded-full bg-surface px-4 py-2 text-[0.95rem] font-semibold text-ink-2 hover:text-ink">
                    {s}
                  </button>
                ))}
              </div>
            </Section>
          )}
          {links && links.kind === 'links' && (
            <Section title="Browse by mood and genre">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {links.items.map((l, i) => (
                  <GenreChip key={l.path} link={l} index={i} />
                ))}
              </div>
            </Section>
          )}
          <p className="mt-10 text-center text-sm text-ink-3">Heard something on TikTok, Instagram or the radio? Paste a Spotify, Apple Music or YouTube link and Tidepool finds it.</p>
        </>
      )}

      {q && results.isError && <ErrorNote error={results.error} retry={() => void results.refetch()} />}

      {q && !qIsLink && lib.data && (lib.data.songs.length > 0 || lib.data.albums.length > 0 || lib.data.artists.length > 0) && (
        <div>
          <h2 className="mt-8 text-sm font-bold tracking-[0.08em] text-ink-3 uppercase">In your library</h2>
          {lib.data.songs.length > 0 && (
            <Section title="Songs" className="mt-3">
              <SongList tracks={lib.data.songs.slice(0, 8)} context={`Search: ${q}`} showAlbum />
            </Section>
          )}
          {lib.data.artists.length > 0 && (
            <Shelf title="Artists">
              {lib.data.artists.map((a) => (
                <ArtistCard key={a.id} artist={a} />
              ))}
            </Shelf>
          )}
          {lib.data.albums.length > 0 && (
            <Shelf title="Albums">
              {lib.data.albums.map((a) => (
                <AlbumCard key={a.id} album={a} />
              ))}
            </Shelf>
          )}
          <h2 className="mt-12 text-sm font-bold tracking-[0.08em] text-ink-3 uppercase">On Tidal</h2>
        </div>
      )}

      {q && r && (
        <div>
          {r.top[0] && (
            <Section title="Top result">
              <TopResult item={r.top[0]} tracks={r.tracks} context={`Search: ${q}`} />
            </Section>
          )}
          {r.tracks.length > 0 && (
            <Section title="Songs">
              <div className="-mx-2 grid gap-0.5">
                {r.tracks.slice(0, 8).map((t) => (
                  <TrackRow key={t.id} track={t} queue={r.tracks} context={`Search: ${q}`} />
                ))}
              </div>
            </Section>
          )}
          {r.artists.length > 0 && (
            <Section title="Artists">
              <Rail>
                {r.artists.map((a) => (
                  <ArtistTile key={a.id} artist={a} />
                ))}
              </Rail>
            </Section>
          )}
          {r.albums.length > 0 && (
            <Section title="Albums">
              <Rail>
                {r.albums.map((a) => (
                  <AlbumTile key={a.id} album={a} />
                ))}
              </Rail>
            </Section>
          )}
          {r.playlists.length > 0 && (
            <Section title="Playlists">
              <Rail>
                {r.playlists.map((p) => (
                  <PlaylistTile key={p.id} playlist={p} />
                ))}
              </Rail>
            </Section>
          )}
          {!r.tracks.length && !r.albums.length && !r.artists.length && !r.playlists.length && (
            <p className="mt-12 text-center text-ink-2">Nothing on Tidal matches “{q}”. Try fewer words, or check the spelling.</p>
          )}
        </div>
      )}
    </div>
  );
}
