import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { Check, Disc3, Download, Heart, ListEnd, ListMusic, ListPlus, MoreHorizontal, Play, Plus, Radio, Star, Trash2, UserRound, Users, X } from 'lucide-react';
import type { PlaylistMembership, Track } from '@tidepool/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Artwork } from './Artwork';
import { Equalizer } from './PlayButton';
import { Button, ErrorNote, IconButton, Sheet, Spinner, TextField } from './ui';
import { TrackMenu } from './TrackRow';
import { Grip, useReorder, type ReorderState } from './Reorder';
import { navidromeSongId, useIsCurrent, usePlayer } from '../state/player';
import { duration } from '../lib/format';
import { albumHref, artistHref, downloadUrl, similarSongs, usePlaylistActions, useRate, useStar } from '../lib/subsonic';
import { errorMessage, get } from '../lib/api';
import { plural } from '../lib/format';
import { toast } from '../state/toast';
import { useFamilyActions, useFamilyPlaylists } from '../lib/family';

/* ------------------------------------------------------------------ add to a playlist */

/** Pick one of your Navidrome playlists (or make a new one) for these songs. Playlists that
 *  already hold them say so, and a song is never added to a playlist twice. */
export function PlaylistPicker({ songIds, open, onClose }: { songIds: string[]; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const key = songIds.join(',');
  const q = useQuery({
    queryKey: ['playlist-membership', key],
    queryFn: () => get<PlaylistMembership[]>(`/api/playlists/membership?ids=${encodeURIComponent(key)}`),
    enabled: open,
    staleTime: 10_000,
  });
  const actions = usePlaylistActions();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (open) setName('');
  }, [open]);
  const unique = [...new Set(songIds)];
  const add = async (p: PlaylistMembership) => {
    const have = new Set(p.contains);
    const fresh = unique.filter((id) => !have.has(id));
    if (!fresh.length) {
      toast.info(unique.length === 1 ? `Already in ${p.name}` : `All of these are already in ${p.name}`);
      return;
    }
    setBusy(p.id);
    try {
      await actions.add(p.id, fresh);
      const skipped = unique.length - fresh.length;
      toast.success(
        unique.length === 1
          ? `Added to ${p.name}`
          : `Added ${plural(fresh.length, 'song')} to ${p.name}${skipped ? ` (${skipped} already there)` : ''}`,
      );
      void qc.invalidateQueries({ queryKey: ['playlist-membership'] });
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };
  const create = async () => {
    const n = name.trim();
    if (!n) return;
    setBusy('new');
    try {
      await actions.create(n, unique);
      toast.success(`Made ${n}`);
      void qc.invalidateQueries({ queryKey: ['playlist-membership'] });
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };
  const lists = q.data ?? [];
  const inSome = lists.filter((p) => p.contains.length > 0);
  return (
    <Sheet open={open} onClose={onClose} title="Add to a playlist">
      <form
        className="mb-3 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <TextField label="New playlist" placeholder="Name it" value={name} onChange={(e) => setName(e.target.value)} className="flex-1" maxLength={120} />
        <Button type="submit" variant="primary" loading={busy === 'new'} disabled={!name.trim()}>
          <Plus className="h-4 w-4" />
          Make
        </Button>
      </form>
      {unique.length === 1 && inSome.length > 0 && (
        <p className="mb-2 px-1 text-sm text-ink-2">
          Already in {inSome.map((p) => p.name).join(', ')}.
        </p>
      )}
      {q.isLoading && <Spinner className="mx-auto my-6" />}
      {q.isError && <ErrorNote error={q.error} retry={() => void q.refetch()} />}
      <div className="grid gap-1">
        {lists.map((p) => {
          const all = p.contains.length >= unique.length;
          const some = p.contains.length > 0 && !all;
          return (
            <button
              key={p.id}
              type="button"
              disabled={!!busy || all}
              aria-disabled={all}
              onClick={() => void add(p)}
              className={`flex items-center gap-3 rounded-2xl px-2 py-2 text-left disabled:cursor-default ${all ? 'opacity-60' : 'hover:bg-surface-2'}`}
            >
              <Artwork image={p.coverArt ? `nd:${p.coverArt}` : null} size={96} className="h-11 w-11 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-1 font-semibold">{p.name}</span>
                <span className="line-clamp-1 text-sm text-ink-2">
                  {all ? (unique.length === 1 ? 'Already in this playlist' : 'All already in this playlist') : some ? `${p.contains.length} of ${unique.length} already here` : plural(p.songCount, 'song')}
                </span>
              </span>
              {busy === p.id ? <Spinner /> : all ? <Check className="h-5 w-5 text-glass" aria-label="Already added" /> : null}
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}

/** Pick a family playlist for these songs (or make one). */
export function FamilyPicker({ songIds, open, onClose }: { songIds: string[]; open: boolean; onClose: () => void }) {
  const q = useFamilyPlaylists();
  const actions = useFamilyActions();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (open) setName('');
  }, [open]);
  const add = async (id: string, label: string) => {
    setBusy(id);
    try {
      const r = await actions.add.mutateAsync({ id, songIds });
      toast.success(r.added ? `Added to ${label}` : `Already in ${label}`);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Add to a family playlist">
      <form
        className="mb-3 flex items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          setBusy('new');
          try {
            await actions.create.mutateAsync({ name: name.trim(), songIds });
            toast.success(`Made ${name.trim()}`);
            onClose();
          } catch (err) {
            toast.error(errorMessage(err));
          } finally {
            setBusy(null);
          }
        }}
      >
        <TextField label="New family playlist" placeholder="Name it" value={name} onChange={(e) => setName(e.target.value)} className="flex-1" maxLength={100} />
        <Button type="submit" variant="primary" loading={busy === 'new'} disabled={!name.trim()}>
          <Plus className="h-4 w-4" />
          Make
        </Button>
      </form>
      {q.isLoading && <Spinner className="mx-auto my-6" />}
      <div className="grid gap-1">
        {(q.data ?? []).map((p) => (
          <button key={p.id} type="button" disabled={!!busy} onClick={() => void add(p.id, p.name)} className="flex items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-surface-2 disabled:opacity-60">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-glass/15 text-glass">
              <Users className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-1 font-semibold">{p.name}</span>
              <span className="line-clamp-1 text-sm text-ink-2">{p.songCount} songs</span>
            </span>
            {busy === p.id && <Spinner />}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ the song menu */

export interface SongMenuExtra {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  danger?: boolean;
}

function Item({ icon, label, onClick, danger }: { icon: ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={`flex h-12 items-center gap-3 rounded-2xl px-3 text-left font-semibold hover:bg-surface-2 ${danger ? 'text-coral' : 'text-ink'}`}>
      {icon}
      {label}
    </button>
  );
}

export function Stars({ value, onChange, size = 'md' }: { value: number; onChange: (v: number) => void; size?: 'sm' | 'md' }) {
  const s = size === 'sm' ? 'h-4 w-4' : 'h-6 w-6';
  return (
    <span className="inline-flex items-center gap-0.5" role="radiogroup" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n === 1 ? '' : 's'}`}
          onClick={(e) => {
            e.stopPropagation();
            onChange(value === n ? 0 : n);
          }}
          className="rounded p-0.5 text-sand transition hover:scale-110"
        >
          <Star className={s} fill={n <= value ? 'currentColor' : 'none'} strokeWidth={1.8} />
        </button>
      ))}
    </span>
  );
}

/** Everything you can do with a library song. Tidal-only songs get the discovery menu instead. */
export function SongMenu({ track, open, onClose, extra = [] }: { track: Track; open: boolean; onClose: () => void; extra?: SongMenuExtra[] }) {
  const navigate = useNavigate();
  const star = useStar();
  const rate = useRate();
  const [picker, setPicker] = useState(false);
  const [family, setFamily] = useState(false);
  const [rating, setRating] = useState(track.nd?.rating ?? 0);
  const [starred, setStarred] = useState(!!track.nd?.starred);
  useEffect(() => {
    setRating(track.nd?.rating ?? 0);
    setStarred(!!track.nd?.starred);
  }, [track]);
  const songId = navidromeSongId(track);
  if (!songId) return <TrackMenu track={track} open={open} onClose={onClose} />;
  const go = (to: string) => {
    onClose();
    navigate(to);
  };
  const p = usePlayer.getState;
  return (
    <>
      <Sheet open={open && !picker && !family} onClose={onClose} title={track.title}>
        <div className="mb-3 flex items-center gap-3">
          <Artwork image={track.album?.cover} size={128} className="h-16 w-16" />
          <div className="min-w-0 flex-1">
            <p className="line-clamp-1 font-semibold">{track.artists.map((a) => a.name).join(', ')}</p>
            {track.album && <p className="line-clamp-1 text-sm text-ink-2">{track.album.title}</p>}
            <div className="mt-1">
              <Stars
                size="sm"
                value={rating}
                onChange={(v) => {
                  setRating(v);
                  rate.mutate({ id: songId, rating: v });
                }}
              />
            </div>
          </div>
        </div>
        <div className="grid gap-0.5">
          <Item icon={<ListPlus className="h-5 w-5" />} label="Play next" onClick={() => { p().playNext([track]); toast.success('Plays next'); onClose(); }} />
          <Item icon={<ListEnd className="h-5 w-5" />} label="Add to queue" onClick={() => { p().addToQueue([track]); toast.success('Added to the queue'); onClose(); }} />
          <Item icon={<ListMusic className="h-5 w-5" />} label="Add to a playlist" onClick={() => setPicker(true)} />
          <Item icon={<Users className="h-5 w-5" />} label="Add to a family playlist" onClick={() => setFamily(true)} />
          <Item
            icon={<Heart className={`h-5 w-5 ${starred ? 'text-coral' : ''}`} fill={starred ? 'currentColor' : 'none'} />}
            label={starred ? 'Remove from Favorites' : 'Add to Favorites'}
            onClick={() => {
              star.mutate({ kind: 'song', id: songId, on: !starred });
              setStarred(!starred);
            }}
          />
          <Item
            icon={<Radio className="h-5 w-5" />}
            label="Start radio from this song"
            onClick={async () => {
              onClose();
              try {
                const more = await similarSongs(songId);
                p().playList([track, ...more.filter((t) => t.id !== track.id)], { context: `Radio: ${track.title}` });
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
          />
          {track.album && <Item icon={<Disc3 className="h-5 w-5" />} label="Go to album" onClick={() => go(albumHref(track.album!.id))} />}
          {track.artists[0] && <Item icon={<UserRound className="h-5 w-5" />} label={`Go to ${track.artists[0].name}`} onClick={() => go(artistHref(track.artists[0]!.id))} />}
          <a href={downloadUrl(songId)} download onClick={onClose} className="flex h-12 items-center gap-3 rounded-2xl px-3 font-semibold text-ink hover:bg-surface-2">
            <Download className="h-5 w-5" />
            Download the file
          </a>
          {extra.map((x) => (
            <Item key={x.label} icon={x.icon} label={x.label} danger={x.danger} onClick={() => { onClose(); x.onClick(); }} />
          ))}
        </div>
      </Sheet>
      <PlaylistPicker songIds={[songId]} open={open && picker} onClose={() => { setPicker(false); onClose(); }} />
      <FamilyPicker songIds={[songId]} open={open && family} onClose={() => { setFamily(false); onClose(); }} />
    </>
  );
}

/* ------------------------------------------------------------------ the song list */

interface ListProps {
  tracks: Track[];
  context: string;
  /** Show track numbers instead of artwork (album pages). */
  numbered?: boolean;
  showAlbum?: boolean;
  /** Group by disc when an album has more than one. */
  discs?: boolean;
  /** Extra menu entries per row (e.g. remove from playlist). */
  extra?: (t: Track, i: number) => SongMenuExtra[];
  empty?: ReactNode;
  /** Drag to reorder: each row gets a grip, and letting go reports one move. */
  onReorder?: (from: number, to: number) => void;
  /** Stable row keys (needed with onReorder so rows keep their identity while moving). */
  rowKey?: (t: Track, i: number) => string;
  /** A second line under the artists (e.g. who added the song). */
  subtitle?: (t: Track, i: number) => string | null;
}

export function SongList({ tracks, context, numbered = false, showAlbum = false, discs = false, extra, empty, onReorder, rowKey, subtitle }: ListProps) {
  const ref = useRef<HTMLDivElement>(null);
  const reorder = useReorder(ref, tracks.length, (from, to) => onReorder?.(from, to));
  const [sel, setSel] = useState<Set<number>>(new Set());
  const anchor = useRef<number | null>(null);
  // A different list (new page, new results) starts with nothing picked.
  useEffect(() => setSel(new Set()), [tracks]);
  useEffect(() => {
    if (!sel.size) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSel(new Set());
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sel.size]);
  if (!tracks.length) return <>{empty ?? null}</>;
  const multiDisc = discs && new Set(tracks.map((t) => t.volumeNumber ?? 1)).size > 1;
  const select = (i: number, range = false) => {
    setSel((cur) => {
      const next = new Set(cur);
      if (range && anchor.current !== null) {
        const [a, b] = [Math.min(anchor.current, i), Math.max(anchor.current, i)];
        for (let k = a; k <= b; k++) next.add(k);
      } else if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
    anchor.current = i;
  };
  const selecting = sel.size > 0;
  return (
    <div role="list" className="-mx-2" ref={ref} aria-multiselectable={selecting || undefined}>
      {tracks.map((t, i) => {
        const disc = t.volumeNumber ?? 1;
        const header = multiDisc && (i === 0 || (tracks[i - 1]!.volumeNumber ?? 1) !== disc);
        return (
          <div key={rowKey ? rowKey(t, i) : `${t.id}-${i}`} role="listitem" data-reorder-row="" style={onReorder ? reorder.rowStyle(i) : undefined}>
            {header && <p className="mt-4 mb-1 px-2 text-sm font-bold tracking-wide text-ink-3 uppercase">Disc {disc}</p>}
            <SongRow
              track={t}
              index={i}
              tracks={tracks}
              context={context}
              numbered={numbered}
              showAlbum={showAlbum}
              extra={extra?.(t, i)}
              grip={onReorder && !selecting ? reorder : undefined}
              lifted={reorder.dragging === i}
              subtitle={subtitle?.(t, i) ?? undefined}
              selecting={selecting}
              selected={sel.has(i)}
              onSelect={(range) => select(i, range)}
            />
          </div>
        );
      })}
      {selecting && <SelectionBar tracks={[...sel].sort((a, b) => a - b).map((i) => tracks[i]!)} total={tracks.length} context={context} onAll={() => setSel(new Set(tracks.map((_, i) => i)))} onDone={() => setSel(new Set())} />}
    </div>
  );
}

/** The bar that appears while songs are selected: do one thing with all of them. */
function SelectionBar({ tracks, total, context, onAll, onDone }: { tracks: Track[]; total: number; context: string; onAll: () => void; onDone: () => void }) {
  const star = useStar();
  const [picker, setPicker] = useState<null | 'playlist' | 'family'>(null);
  const ids = tracks.map(navidromeSongId).filter((x): x is string => !!x);
  const p = usePlayer.getState;
  const act = (fn: () => void, msg?: string) => {
    fn();
    if (msg) toast.success(msg);
    onDone();
  };
  const n = tracks.length;
  const btn = 'flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold hover:bg-surface-2 disabled:opacity-40';
  return (
    <>
      <div className="fixed inset-x-3 bottom-[calc(9.5rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-3xl flex-wrap items-center gap-1 rounded-3xl bg-surface p-2 shadow-[0_20px_60px_-20px_rgba(0,0,0,0.6)] ring-1 ring-line-strong lg:bottom-[6.5rem]" role="toolbar" aria-label={`${n} selected`}>
        <button type="button" onClick={onDone} className={btn} aria-label="Stop selecting">
          <X className="h-4 w-4" />
        </button>
        <span className="mr-auto px-1 text-sm font-bold">
          {n} selected
          {n < total && (
            <button type="button" onClick={onAll} className="ml-2 font-semibold text-glass hover:underline">
              Select all
            </button>
          )}
        </span>
        <button type="button" className={btn} onClick={() => act(() => p().playList(tracks, { context }))}>
          <Play className="h-4 w-4" fill="currentColor" /> Play
        </button>
        <button type="button" className={btn} onClick={() => act(() => p().playNext(tracks), 'They play next')}>
          <ListPlus className="h-4 w-4" /> <span className="hidden sm:inline">Play next</span>
        </button>
        <button type="button" className={btn} onClick={() => act(() => p().addToQueue(tracks), 'Added to the queue')}>
          <ListEnd className="h-4 w-4" /> <span className="hidden sm:inline">Queue</span>
        </button>
        <button type="button" className={btn} disabled={!ids.length} onClick={() => setPicker('playlist')}>
          <ListMusic className="h-4 w-4" /> <span className="hidden sm:inline">Playlist</span>
        </button>
        <button type="button" className={btn} disabled={!ids.length} onClick={() => setPicker('family')} aria-label="Add to a family playlist">
          <Users className="h-4 w-4" />
        </button>
        <button type="button" className={btn} disabled={!ids.length} onClick={() => act(() => ids.forEach((id) => star.mutate({ kind: 'song', id, on: true })), `Added ${ids.length} to Favorites`)} aria-label="Add to Favorites">
          <Heart className="h-4 w-4" />
        </button>
      </div>
      <PlaylistPicker songIds={ids} open={picker === 'playlist'} onClose={() => { setPicker(null); onDone(); }} />
      <FamilyPicker songIds={ids} open={picker === 'family'} onClose={() => { setPicker(null); onDone(); }} />
    </>
  );
}

export function SongRow({
  track,
  index,
  tracks,
  context,
  numbered,
  showAlbum,
  extra,
  grip,
  lifted,
  subtitle,
  selecting = false,
  selected = false,
  onSelect,
}: {
  subtitle?: string;
  selecting?: boolean;
  selected?: boolean;
  /** Pick this row (range: extend from the last one picked, like shift-click). */
  onSelect?: (range: boolean) => void;
  track: Track;
  index: number;
  tracks: Track[];
  context: string;
  numbered?: boolean;
  showAlbum?: boolean;
  extra?: SongMenuExtra[];
  grip?: ReorderState;
  lifted?: boolean;
}) {
  const { current, playing } = useIsCurrent(track.id);
  const [menu, setMenu] = useState(false);
  const star = useStar();
  const [starred, setStarred] = useState(!!track.nd?.starred);
  useEffect(() => setStarred(!!track.nd?.starred), [track.nd?.starred]);
  const start = () => {
    const s = usePlayer.getState();
    if (current) s.toggle();
    else s.playList(tracks, { start: index, context });
  };
  // Press and hold (finger or mouse) starts selecting, like most music apps. Moving cancels it, so scrolling doesn't.
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; fired: boolean; x: number; y: number } | null>(null);
  const pressStart = (e: React.PointerEvent) => {
    if (!onSelect || e.button !== 0) return;
    const p = { fired: false, x: e.clientX, y: e.clientY, timer: setTimeout(() => {
      p.fired = true;
      navigator.vibrate?.(10);
      onSelect(false);
    }, 450) };
    press.current = p;
  };
  const pressMove = (e: React.PointerEvent) => {
    const p = press.current;
    if (p && !p.fired && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) clearTimeout(p.timer);
  };
  const pressEnd = () => {
    if (press.current) clearTimeout(press.current.timer);
  };
  const onRowClick = (e: MouseEvent) => {
    if (press.current?.fired) {
      press.current = null;
      e.preventDefault();
      return;
    }
    if (onSelect && (selecting || e.metaKey || e.ctrlKey || e.shiftKey)) {
      e.preventDefault();
      onSelect(e.shiftKey);
      return;
    }
    start();
  };
  const onContext = (e: MouseEvent) => {
    e.preventDefault();
    setMenu(true);
  };
  const songId = navidromeSongId(track);
  return (
    <div
      onContextMenu={onContext}
      onDoubleClick={selecting ? undefined : start}
      aria-selected={selecting ? selected : undefined}
      className={`group flex ${subtitle ? 'h-16' : 'h-14'} items-center gap-3 rounded-xl px-2 transition select-none ${lifted ? 'bg-surface-2 shadow-lg ring-1 ring-glass/40' : selected ? 'bg-glass/15' : current ? 'bg-surface/80' : 'hover:bg-surface/50'}`}
    >
      {grip && <Grip props={grip.handleProps(index, `Reorder ${track.title}`)} className="-mr-2 -ml-1" />}
      <button
        type="button"
        onClick={onRowClick}
        onPointerDown={pressStart}
        onPointerMove={pressMove}
        onPointerUp={pressEnd}
        onPointerLeave={pressEnd}
        onPointerCancel={pressEnd}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
        aria-label={selecting ? `${selected ? 'Unselect' : 'Select'} ${track.title}` : `${playing ? 'Pause' : 'Play'} ${track.title}`}
      >
        {selecting ? (
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center`}>
            <span className={`flex h-6 w-6 items-center justify-center rounded-md ring-2 ${selected ? 'bg-glass text-glass-ink ring-glass' : 'ring-line-strong'}`}>{selected && <Check className="h-4 w-4" strokeWidth={3} />}</span>
          </span>
        ) : numbered ? (
          <span className="flex w-7 shrink-0 justify-center text-sm text-ink-3 numeric">{current && playing ? <Equalizer /> : (track.trackNumber ?? index + 1)}</span>
        ) : (
          <span className="relative h-10 w-10 shrink-0">
            <Artwork image={track.album?.cover} size={80} className="h-10 w-10 rounded-md" />
            {current && <span className="absolute inset-0 flex items-center justify-center rounded-md bg-black/45">{playing ? <Equalizer /> : <span className="h-2 w-2 rounded-full bg-glass" />}</span>}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className={`line-clamp-1 font-semibold ${current ? 'text-glass' : 'text-ink'}`}>
            {track.title}
            {track.explicit && <span className="ml-1.5 inline-block translate-y-[-1px] rounded bg-ink-3/30 px-1 text-[0.65rem] font-bold text-ink-2">E</span>}
          </span>
          <span className="line-clamp-1 text-sm text-ink-2">
            {track.artists.map((a, i) => (
              <span key={`${a.id}-${i}`}>
                {i > 0 && ', '}
                <Link to={artistHref(a.id)} onClick={(e) => e.stopPropagation()} className="hover:text-ink hover:underline">
                  {a.name}
                </Link>
              </span>
            ))}
          </span>
          {subtitle && <span className="line-clamp-1 text-xs text-ink-3">{subtitle}</span>}
        </span>
      </button>
      {showAlbum && track.album && (
        <Link to={albumHref(track.album.id)} className="hidden w-[28%] min-w-0 shrink-0 truncate text-sm text-ink-2 hover:text-ink hover:underline md:block">
          {track.album.title}
        </Link>
      )}
      {songId && (
        <IconButton
          label={starred ? 'Remove from Favorites' : 'Add to Favorites'}
          onClick={() => {
            star.mutate({ kind: 'song', id: songId, on: !starred });
            setStarred(!starred);
          }}
          className={`hidden h-9 w-9 sm:inline-flex ${starred ? 'text-coral' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
        >
          <Heart className="h-[1.125rem] w-[1.125rem]" fill={starred ? 'currentColor' : 'none'} />
        </IconButton>
      )}
      <span className="hidden w-12 shrink-0 text-right text-sm text-ink-3 numeric sm:block">{duration(track.duration)}</span>
      <IconButton label="More" onClick={() => setMenu(true)} className="-mr-1 h-9 w-9">
        <MoreHorizontal className="h-5 w-5" />
      </IconButton>
      <SongMenu track={track} open={menu} onClose={() => setMenu(false)} extra={extra} />
    </div>
  );
}

/** Menu entry for a song in a playlist you own. Order is changed by dragging the row's grip. */
export const removeExtra = (remove: () => void): SongMenuExtra[] => [{ label: 'Remove from this playlist', icon: <Trash2 className="h-5 w-5" />, onClick: remove, danger: true }];
