import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Car, Database, Download, Globe, Heart, ListEnd, ListMusic, ListPlus, Lock, Merge, Pencil, Radio, SlidersHorizontal, Sparkles, Tag, Trash2, Wrench } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import type { Artist, SmartPlaylist } from '@tidepool/shared';
import { GenreSheet, MergeSheet, MusicBrainzSheet } from '../components/LibraryFix';
import { ArtistTile, Rail } from '../components/Tiles';
import { summary } from '../lib/smartRules';
import { DetailHero } from '../components/DetailHero';
import { AlbumSourceSwitch, useTidalAlbumFor } from '../components/AlbumSource';
import { moved } from '../components/Reorder';
import { AlbumCard, ArtistCard, CardGrid, PlayShuffle } from '../components/LibraryCards';
import { SongList, Stars } from '../components/Songs';
import { PlaylistsSheet, usePlaylistChanges } from '../components/SongPlaylists';
import { Button, Chip, Empty, ErrorNote, IconButton, Section, Sheet, Spinner, Switch, TextField } from '../components/ui';
import {
  albumArtist,
  artistTracks,
  downloadUrl,
  qualityLabel,
  similarSongs,
  songsToTracks,
  useArtistInfo,
  useNdAlbum,
  useNdArtist,
  useNdPlaylist,
  usePlaylistActions,
  useRate,
  useStar,
  useTopSongs,
  useMusicFolders,
  useNdPlaylists,
  type NdAlbum,
} from '../lib/subsonic';
import { longDuration, plural } from '../lib/format';
import { errorMessage, get, post } from '../lib/api';
import { useMe } from '../lib/hooks';
import { playFrom, usePlayer } from '../state/player';
import { toast } from '../state/toast';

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

function FavButton({ kind, id, starred }: { kind: 'album' | 'artist'; id: string; starred: boolean }) {
  const star = useStar();
  const [on, setOn] = useState(starred);
  useEffect(() => setOn(starred), [starred]);
  return (
    <IconButton
      label={on ? 'Remove from Favorites' : 'Add to Favorites'}
      onClick={() => {
        star.mutate({ kind, id, on: !on });
        setOn(!on);
      }}
      className={`h-11 w-11 bg-surface-2/70 ${on ? 'text-coral' : ''}`}
    >
      <Heart className="h-5 w-5" fill={on ? 'currentColor' : 'none'} />
    </IconButton>
  );
}

/* ------------------------------------------------------------------ album */

export function NdAlbumPage() {
  const { id = '' } = useParams();
  const q = useNdAlbum(id);
  const link = useTidalAlbumFor(id);
  const rate = useRate();
  const [picker, setPicker] = useState(false);
  const [rating, setRating] = useState(0);
  const [fix, setFix] = useState<null | 'menu' | 'merge' | 'mb' | 'genres'>(null);
  const isAdmin = !!useMe().data?.isAdmin;
  const tracks = useMemo(() => songsToTracks(q.data?.song), [q.data]);
  useEffect(() => setRating(q.data?.userRating ?? 0), [q.data?.userRating]);
  if (q.isLoading) return <HeroSkeleton />;
  if (q.isError || !q.data) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const a = q.data;
  const quality = qualityLabel(tracks[0]);
  const genres = a.genres?.map((g) => g.name) ?? (a.genre ? [a.genre] : []);
  const p = usePlayer.getState;
  return (
    <div>
      <DetailHero
        image={a.coverArt ? `nd:${a.coverArt}` : null}
        corner={<AlbumSourceSwitch current="library" libraryId={a.id} tidalId={link.data?.tidalId} />}
        kicker={
          <span className="inline-flex flex-wrap items-center justify-center gap-2 md:justify-start">
            <span>Album</span>
            {quality && <Chip tone="glass">{quality}</Chip>}
            {genres.slice(0, 3).map((g) => (
              <Link key={g} to={`/library/genre/${encodeURIComponent(g)}`}>
                <Chip>{g}</Chip>
              </Link>
            ))}
          </span>
        }
        title={a.name}
        byline={
          a.artists?.length ? (
            a.artists.map((x, i) => (
              <span key={x.id}>
                {i > 0 && ', '}
                <Link to={`/library/artist/${x.id}`} className="hover:underline">
                  {x.name}
                </Link>
              </span>
            ))
          ) : a.artistId ? (
            <Link to={`/library/artist/${a.artistId}`} className="hover:underline">
              {albumArtist(a)}
            </Link>
          ) : (
            albumArtist(a)
          )
        }
        meta={
          <span className="inline-flex flex-wrap items-center justify-center gap-x-2 md:justify-start">
            {[a.year, plural(a.songCount ?? tracks.length, 'song'), longDuration(a.duration), a.playCount ? `played ${plural(a.playCount, 'time')}` : null].filter(Boolean).join(' · ')}
            <Stars
              size="sm"
              value={rating}
              onChange={(v) => {
                setRating(v);
                rate.mutate({ id: a.id, rating: v });
              }}
            />
          </span>
        }
        actions={
          <>
            <PlayShuffle context={a.name} load={async () => tracks} />
            <Button
              onClick={() =>
                void playFrom(async () => {
                  const more = await similarSongs(a.id, 60);
                  const mine = new Set(tracks.map((t) => t.id));
                  // A taste of the album itself, then songs like it.
                  const seed = [...tracks].sort(() => Math.random() - 0.5).slice(0, 3);
                  return [...seed, ...more.filter((t) => !mine.has(t.id))];
                }, { context: `Mix: ${a.name}` }).catch((err) => toast.error(errorMessage(err)))
              }
            >
              <Sparkles className="h-4 w-4" />
              Mix
            </Button>
            <FavButton kind="album" id={a.id} starred={!!a.starred} />
            <IconButton label="Play next" onClick={() => { p().playNext(tracks); toast.success('Plays next'); }} className="h-11 w-11 bg-surface-2/70">
              <ListPlus className="h-5 w-5" />
            </IconButton>
            <IconButton label="Add to queue" onClick={() => { p().addToQueue(tracks); toast.success('Added to the queue'); }} className="h-11 w-11 bg-surface-2/70">
              <ListEnd className="h-5 w-5" />
            </IconButton>
            <IconButton label="Add to a playlist" onClick={() => setPicker(true)} className="h-11 w-11 bg-surface-2/70">
              <ListMusic className="h-5 w-5" />
            </IconButton>
            <a href={downloadUrl(a.id)} download aria-label="Download the album" title="Download the album" className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-surface-2/70 text-ink-2 hover:text-ink">
              <Download className="h-5 w-5" />
            </a>
            {isAdmin && (
              <IconButton label="Fix this album" onClick={() => setFix('menu')} className="h-11 w-11 bg-surface-2/70">
                <Wrench className="h-5 w-5" />
              </IconButton>
            )}
          </>
        }
      >
        {!!link.data?.tidalId && link.data.total > tracks.length && (
          <p className="mt-3 text-sm font-semibold text-sand">
            You have {tracks.length} of {link.data.total} songs.{' '}
            <Link to={`/album/${link.data.tidalId}`} replace className="underline-offset-2 hover:underline">
              See the full album
            </Link>{' '}
            to get the rest.
          </p>
        )}
      </DetailHero>
      <div className="mt-4">
        <SongList tracks={tracks} context={a.name} numbered discs />
      </div>
      {a.recordLabels?.[0] && <p className="mt-6 text-sm text-ink-3">{a.recordLabels.map((l) => l.name).join(', ')}</p>}
      <PlaylistsSheet title={tracks[0]?.title} songIds={tracks.map((t) => t.nd!.songId)} open={picker} onClose={() => setPicker(false)} />
      <Sheet open={fix === 'menu'} onClose={() => setFix(null)} title="Fix this album">
        <div className="grid gap-2">
          <FixOption icon={Merge} title="Merge with another album…" onClick={() => setFix('merge')}>
            For an album Navidrome shows twice. Pick the other copy; the tags are made the same and the files go in one folder.
          </FixOption>
          <FixOption icon={Database} title="Match with MusicBrainz…" onClick={() => setFix('mb')}>
            Fill in dates, release and track ids from MusicBrainz so the album stays together.
          </FixOption>
          <FixOption icon={Tag} title="Genres…" onClick={() => setFix('genres')}>
            Choose this album’s genres from suggestions.
          </FixOption>
        </div>
        <p className="mt-4 text-sm text-ink-3">Each one shows a preview first, and every change can be undone from Fix library → History.</p>
      </Sheet>
      {fix === 'merge' && <MergeSheet albumId={a.id} onClose={() => setFix(null)} />}
      {fix === 'mb' && <MusicBrainzSheet albumId={a.id} onClose={() => setFix(null)} />}
      {fix === 'genres' && <GenreSheet target={{ albumId: a.id }} onClose={() => setFix(null)} />}
    </div>
  );
}

function FixOption({ icon: Icon, title, children, onClick }: { icon: typeof Merge; title: string; children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex items-start gap-3 rounded-2xl p-3 text-left ring-1 ring-inset ring-line hover:bg-surface-2">
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-glass" />
      <span>
        <span className="block font-semibold">{title}</span>
        <span className="block text-sm text-ink-2">{children}</span>
      </span>
    </button>
  );
}

/** Tidal's similar artists for a library artist ("Fans also like"), newest to you first. */
function FansAlsoLike({ name }: { name: string }) {
  const q = useQuery({
    queryKey: ['fans-also-like', name],
    queryFn: () => get<{ artist: Artist | null; similar: Artist[] }>(`/api/library/fans-also-like?name=${encodeURIComponent(name)}`),
    staleTime: 60 * 60_000,
    retry: false,
  });
  const list = q.data?.similar ?? [];
  if (!list.length) return null;
  return (
    <Section title="Fans also like">
      <Rail>
        {list.map((s) => (
          <ArtistTile key={s.id} artist={s} />
        ))}
      </Rail>
    </Section>
  );
}

/* ------------------------------------------------------------------ artist */

const RELEASE_GROUPS: { title: string; test: (types: string[]) => boolean }[] = [
  { title: 'Compilations', test: (t) => t.includes('compilation') },
  { title: 'Live', test: (t) => t.includes('live') },
  { title: 'Soundtracks', test: (t) => t.includes('soundtrack') },
  { title: 'Remixes', test: (t) => t.includes('remix') },
  { title: 'EPs', test: (t) => t.includes('ep') },
  { title: 'Singles', test: (t) => t.includes('single') },
];

/** Albums, EPs, singles, live… from the release type in the tags (MusicBrainz style). */
export function groupReleases(albums: NdAlbum[]): { title: string; albums: NdAlbum[] }[] {
  const typed = albums.some((a) => a.releaseTypes?.length);
  if (!typed) return albums.length ? [{ title: 'Albums', albums }] : [];
  const groups = new Map<string, NdAlbum[]>([['Albums', []]]);
  for (const g of RELEASE_GROUPS) groups.set(g.title, []);
  for (const a of albums) {
    const t = (a.releaseTypes ?? []).map((x) => x.toLowerCase());
    const g = RELEASE_GROUPS.find((r) => r.test(t));
    groups.get(g?.title ?? 'Albums')!.push(a);
  }
  return [...groups].filter(([, list]) => list.length).map(([title, list]) => ({ title, albums: list }));
}

export function NdArtistPage() {
  const { id = '' } = useParams();
  const q = useNdArtist(id);
  const info = useArtistInfo(id);
  const top = useTopSongs(q.data?.name);
  const [bioOpen, setBioOpen] = useState(false);
  const [genres, setGenres] = useState(false);
  const isAdmin = !!useMe().data?.isAdmin;
  if (q.isLoading) return <HeroSkeleton />;
  if (q.isError || !q.data) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const a = q.data;
  const albums = [...(a.album ?? [])].sort((x, y) => (y.year ?? 0) - (x.year ?? 0));
  const bio = (info.data?.biography ?? '').replace(/<a [^>]*>.*?<\/a>\.?/gi, '').replace(/<[^>]+>/g, '').trim();
  const similar = (info.data?.similarArtist ?? []).filter((s) => s.id);
  return (
    <div>
      <DetailHero
        image={a.coverArt ? `nd:${a.coverArt}` : `nd:ar-${a.id}`}
        round
        kicker="Artist"
        title={a.name}
        meta={plural(a.albumCount ?? albums.length, 'album')}
        actions={
          <>
            <PlayShuffle context={a.name} load={() => artistTracks(a.id)} />
            <Button
              onClick={() => {
                const seed = top.data?.[0];
                const songId = seed?.nd?.songId;
                if (!songId) return void playFrom(() => artistTracks(a.id), { context: `Radio: ${a.name}`, shuffle: true });
                void playFrom(async () => [seed, ...(await similarSongs(songId, 60)).filter((t) => t.id !== seed.id)], { context: `Radio: ${a.name}` }).catch((err) => toast.error(errorMessage(err)));
              }}
            >
              <Radio className="h-4 w-4" />
              Radio
            </Button>
            <FavButton kind="artist" id={a.id} starred={!!a.starred} />
            {isAdmin && (
              <IconButton label="Genres for this artist" onClick={() => setGenres(true)} className="h-11 w-11 bg-surface-2/70">
                <Tag className="h-5 w-5" />
              </IconButton>
            )}
          </>
        }
      >
        {bio && (
          <button type="button" onClick={() => setBioOpen(true)} className="mt-4 line-clamp-2 max-w-2xl text-left text-sm text-ink-2 hover:text-ink">
            {bio}
          </button>
        )}
      </DetailHero>
      {!!top.data?.length && (
        <Section title="Top songs">
          <SongList tracks={top.data.slice(0, 10)} context={`${a.name}: top songs`} showAlbum />
        </Section>
      )}
      {groupReleases(albums).map((g) => (
        <Section key={g.title} title={g.title}>
          <CardGrid>
            {g.albums.map((al) => (
              <AlbumCard key={al.id} album={al} sub={`${al.year ?? ''}${al.songCount ? `${al.year ? ' · ' : ''}${plural(al.songCount, 'song')}` : ''}`} />
            ))}
          </CardGrid>
        </Section>
      ))}
      {similar.length > 0 && (
        <Section title="In your library, if you like this">
          <CardGrid round>
            {similar.slice(0, 12).map((s) => (
              <ArtistCard key={s.id} artist={s} />
            ))}
          </CardGrid>
        </Section>
      )}
      <FansAlsoLike name={a.name} />
      <Sheet open={bioOpen} onClose={() => setBioOpen(false)} title={a.name} wide>
        <p className="whitespace-pre-line text-ink-2">{bio}</p>
      </Sheet>
      {genres && <GenreSheet target={{ artistId: a.id }} onClose={() => setGenres(false)} />}
    </div>
  );
}

/* ------------------------------------------------------------------ playlist */

export function NdPlaylistPage() {
  const { id = '' } = useParams();
  const q = useNdPlaylist(id);
  const me = useMe().data;
  const actions = usePlaylistActions();
  const { removeAt } = usePlaylistChanges();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [edit, setEdit] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [name, setName] = useState('');
  const [comment, setComment] = useState('');
  const [pub, setPub] = useState(false);
  const [busy, setBusy] = useState(false);
  const all = useMemo(() => songsToTracks(q.data?.entry).map((t, i) => ({ ...t, rk: `${t.id}#${i}` })), [q.data]);
  // The songs shown while a drag or a removal is being saved (positions in Navidrome's list).
  const [order, setOrder] = useState<number[] | null>(null);
  useEffect(() => setOrder(null), [q.data]);
  const shown = useMemo(() => (order ? order.map((i) => all[i]!).filter(Boolean) : all), [order, all]);
  const isSmart = !!q.data?.validUntil;
  const ownSmart = isSmart && (!q.data?.owner || q.data.owner === me?.username);
  const rulesQ = useQuery({ queryKey: ['smart', id], queryFn: () => get<SmartPlaylist>(`/api/smart-playlists/${id}`), enabled: ownSmart, staleTime: 60_000, retry: false });
  const allPlaylists = useNdPlaylists();
  const folders = useMusicFolders();
  const rulesLine = useMemo(() => {
    if (!rulesQ.data) return '';
    return summary(rulesQ.data.rules, {
      playlists: new Map((allPlaylists.data ?? []).map((p) => [p.id, p.name])),
      folders: new Map((folders.data ?? []).map((f) => [f.id, f.name])),
    });
  }, [rulesQ.data, allPlaylists.data, folders.data]);
  if (q.isLoading) return <HeroSkeleton />;
  if (q.isError || !q.data) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const pl = q.data;
  const tracks = shown;
  const mine = !pl.owner || pl.owner === me?.username;
  const smart = !!pl.validUntil;
  const editable = mine && !smart && !pl.readonly;
  const dupes = all.length - new Set(all.map((t) => t.id)).size;

  const run = async (fn: () => Promise<void>, ok?: string) => {
    try {
      await fn();
      if (ok) toast.success(ok);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  const move = (from: number, to: number) => {
    const next = moved(order ?? all.map((_, i) => i), from, to);
    setOrder(next);
    void actions.setSongs(pl.id, next.map((i) => all[i]!.nd!.songId)).catch((err) => {
      setOrder(null);
      toast.error(errorMessage(err));
    });
  };
  const removeRows = (rows: number[]) => {
    const now = order ?? all.map((_, i) => i);
    const gone = new Set(rows);
    setOrder(now.filter((_, row) => !gone.has(row)));
    void removeAt(pl, rows.map((row) => ({ index: now[row]!, songId: all[now[row]!]!.nd!.songId }))).catch((err) => {
      setOrder(null);
      toast.error(errorMessage(err));
    });
  };
  const openEdit = () => {
    setName(pl.name);
    setComment(pl.comment ?? '');
    setPub(!!pl.public);
    setEdit(true);
  };
  const save = async () => {
    setBusy(true);
    await run(() => actions.update(pl.id, { name: name.trim() || pl.name, comment, public: pub }), 'Saved');
    setBusy(false);
    setEdit(false);
  };

  return (
    <div>
      <DetailHero
        image={pl.coverArt ? `nd:${pl.coverArt}` : null}
        kicker={
          <span className="inline-flex items-center gap-2">
            {smart ? 'Smart playlist' : 'Playlist'}
            {smart && (
              <Chip>
                <Sparkles className="h-3 w-3" /> Updates itself
              </Chip>
            )}
            <Chip>{pl.public ? <><Globe className="h-3 w-3" /> Shared</> : <><Lock className="h-3 w-3" /> Private</>}</Chip>
            {me?.prefs.carPlaylistId === pl.id && (
              <Chip tone="glass">
                <Car className="h-3 w-3" /> Car playlist
              </Chip>
            )}
          </span>
        }
        title={pl.name}
        byline={pl.owner && !mine ? `By ${pl.owner}` : undefined}
        meta={[plural(pl.songCount ?? tracks.length, 'song'), longDuration(pl.duration)].filter(Boolean).join(' · ')}
        actions={
          <>
            <PlayShuffle context={pl.name} load={async () => tracks} />
            {mine && smart && rulesQ.data && (
              <Button variant="secondary" onClick={() => navigate(`/library/smart/${pl.id}`)}>
                <SlidersHorizontal className="h-4 w-4" /> Edit rules
              </Button>
            )}
            {mine && (
              <>
                <IconButton label="Edit details" onClick={openEdit} className="h-11 w-11 bg-surface-2/70">
                  <Pencil className="h-5 w-5" />
                </IconButton>
                <IconButton label="Delete playlist" onClick={() => setConfirmDelete(true)} className="h-11 w-11 bg-surface-2/70 hover:text-coral">
                  <Trash2 className="h-5 w-5" />
                </IconButton>
              </>
            )}
          </>
        }
      >
        {pl.comment && <p className="mt-3 max-w-2xl text-sm text-ink-2">{pl.comment}</p>}
        {rulesLine && <p className="mt-2 max-w-2xl text-sm text-ink-3">{rulesLine}</p>}
        {me?.prefs.carPlaylistId === pl.id && (
          <p className="mt-2 max-w-2xl text-sm text-ink-3">Songs you add from the car land here. Add one to another playlist and it leaves this one.</p>
        )}
        {editable && dupes > 0 && (
          <p className="mt-3 text-sm font-semibold text-sand">
            {dupes === 1 ? '1 song is' : `${dupes} songs are`} in here more than once.{' '}
            <button type="button" className="underline-offset-2 hover:underline" onClick={() => void run(async () => { await post(`/api/playlists/${pl.id}/dedupe`); await q.refetch(); }, 'Removed the extra copies')}>
              Remove the extra copies
            </button>
          </p>
        )}
      </DetailHero>
      <div className="mt-4">
        <SongList
          tracks={tracks}
          context={pl.name}
          showAlbum
          onReorder={editable && tracks.length > 1 ? move : undefined}
          rowKey={(t, i) => (t as typeof t & { rk?: string }).rk ?? `${t.id}-${i}`}
          onRemove={editable ? removeRows : undefined}
          focus={params.get('song')}
          empty={
            smart ? (
              <Empty title="No songs match right now">Navidrome refills it as your library and listening change{mine ? ', or you can change the rules' : ''}.</Empty>
            ) : (
              <Empty title="This playlist is empty">Add songs from any song’s menu, or from an album page.</Empty>
            )
          }
        />
      </div>
      <Sheet open={edit} onClose={() => setEdit(false)} title="Edit playlist">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          <TextField label="Description" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} />
          <Switch checked={pub} onChange={setPub} label="Share with everyone on this Navidrome" description="Others can see and play it. Only you can change it." />
          <Button type="submit" variant="primary" loading={busy}>
            Save
          </Button>
        </form>
      </Sheet>
      <Sheet open={confirmDelete} onClose={() => setConfirmDelete(false)} title={`Delete ${pl.name}?`}>
        <p className="text-ink-2">The playlist goes away for good. The songs stay in your library.</p>
        <div className="mt-5 flex gap-2">
          <Button
            variant="coral"
            onClick={() =>
              void run(async () => {
                await actions.remove(pl.id);
                navigate('/library/playlists');
              }, 'Playlist deleted')
            }
          >
            Delete
          </Button>
          <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
            Keep it
          </Button>
        </div>
      </Sheet>
      {busy && <Spinner className="fixed right-6 bottom-32" />}
    </div>
  );
}
