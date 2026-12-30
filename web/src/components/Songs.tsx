import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Check, Disc3, Download, Heart, ListEnd, ListMinus, ListMusic, ListPlus, MoreHorizontal, Play, Radio, Star, UserRound, X } from 'lucide-react';
import type { Track } from '@tidepool/shared';
import { Artwork } from './Artwork';
import { Equalizer } from './PlayButton';
import { IconButton, Sheet } from './ui';
import { TrackMenu } from './TrackRow';
import { PlaylistMenuItems, PlaylistsSheet, useSongPlaylists } from './SongPlaylists';
import { Grip, useReorder, type ReorderState } from './Reorder';
import { navidromeSongId, useIsCurrent, usePlayer } from '../state/player';
import { duration } from '../lib/format';
import { albumHref, artistHref, downloadUrl, similarSongs, useRate, useStar } from '../lib/subsonic';
import { errorMessage } from '../lib/api';
import { toast } from '../state/toast';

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
export function SongMenu({ track: current, open, onClose, extra = [], removeHere }: { track: Track; open: boolean; onClose: () => void; extra?: SongMenuExtra[]; removeHere?: () => void }) {
  const navigate = useNavigate();
  const star = useStar();
  const rate = useRate();
  const [playlists, setPlaylists] = useState(false);
  // In the player the song can change while this is open: it stays about the one it was opened for.
  const held = useRef(current);
  const wasOpen = useRef(false);
  if (!open || !wasOpen.current || held.current.id === current.id) held.current = current;
  wasOpen.current = open;
  const track = held.current;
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
  const close = () => {
    setPlaylists(false);
    onClose();
  };
  return (
    <>
      <Sheet open={open && !playlists} onClose={onClose} title={track.title}>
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
          <PlaylistMenuItems songId={songId} onOpen={() => setPlaylists(true)} inPlaylist={!!removeHere} />
          {removeHere && <Item icon={<ListMinus className="h-5 w-5" />} label="Remove from this playlist" danger onClick={() => { onClose(); removeHere(); }} />}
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
      <PlaylistsSheet songIds={[songId]} title={track.title} open={open && playlists} onClose={close} />
    </>
  );
}

/* ------------------------------------------------------------------ the song list */

/** Scrolls to the row with this song once it's there, and says which row to light up. */
function useFocusRow(list: React.RefObject<HTMLDivElement | null>, tracks: Track[], songId: string | null | undefined): number | null {
  const [lit, setLit] = useState<number | null>(null);
  // Once per visit: later changes to the list (a song removed) must not scroll the page again.
  const visit = `${useLocation().key}|${songId}`;
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!songId || done.current === visit) return;
    const i = tracks.findIndex((t) => navidromeSongId(t) === songId);
    if (i < 0) return;
    done.current = visit;
    setLit(i);
    // After the page's own scroll to the top.
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => list.current?.querySelectorAll('[role="listitem"]')[i]?.scrollIntoView({ block: 'center' })));
    const timer = setTimeout(() => setLit(null), 3000);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      setLit(null);
    };
  }, [visit, songId, tracks, list]);
  return lit;
}

interface ListProps {
  tracks: Track[];
  context: string;
  /** Show track numbers instead of artwork (album pages). */
  numbered?: boolean;
  showAlbum?: boolean;
  /** Group by disc when an album has more than one. */
  discs?: boolean;
  /** In a playlist you can change: takes the songs at these rows out of it. */
  onRemove?: (rows: number[]) => void;
  /** Library song id to scroll to and light up (a playlist opened from Show in playlist). */
  focus?: string | null;
  /** Extra menu entries per row. */
  extra?: (t: Track, i: number) => SongMenuExtra[];
  empty?: ReactNode;
  /** Drag to reorder: each row gets a grip, and letting go reports one move. */
  onReorder?: (from: number, to: number) => void;
  /** Stable row keys (needed with onReorder so rows keep their identity while moving). */
  rowKey?: (t: Track, i: number) => string;
  /** A second line under the artists (e.g. who added the song). */
  subtitle?: (t: Track, i: number) => string | null;
}

export function SongList({ tracks, context, numbered = false, showAlbum = false, discs = false, extra, empty, onReorder, rowKey, subtitle, onRemove, focus }: ListProps) {
  useSongPlaylists(); // Ready before a menu opens, so it says where the song is at once.
  const ref = useRef<HTMLDivElement>(null);
  const lit = useFocusRow(ref, tracks, focus);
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
              lit={lit === i}
              removeHere={onRemove ? () => onRemove([i]) : undefined}
            />
          </div>
        );
      })}
      {selecting && <SelectionBar tracks={[...sel].sort((a, b) => a - b).map((i) => tracks[i]!)} total={tracks.length} context={context} onAll={() => setSel(new Set(tracks.map((_, i) => i)))} onDone={() => setSel(new Set())} onRemove={onRemove && (() => onRemove([...sel].sort((a, b) => a - b)))} />}
    </div>
  );
}

/** The bar that appears while songs are selected: do one thing with all of them. */
function SelectionBar({ tracks, total, context, onAll, onDone, onRemove }: { tracks: Track[]; total: number; context: string; onAll: () => void; onDone: () => void; onRemove?: () => void }) {
  const star = useStar();
  const [picker, setPicker] = useState(false);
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
        <button type="button" className={btn} disabled={!ids.length} onClick={() => setPicker(true)} aria-label="Playlists">
          <ListMusic className="h-4 w-4" /> <span className="hidden sm:inline">Playlists</span>
        </button>
        {onRemove && (
          <button type="button" className={`${btn} text-coral`} onClick={() => act(onRemove)} aria-label="Remove from this playlist">
            <ListMinus className="h-4 w-4" /> <span className="hidden sm:inline">Remove</span>
          </button>
        )}
        <button type="button" className={btn} disabled={!ids.length} onClick={() => act(() => ids.forEach((id) => star.mutate({ kind: 'song', id, on: true })), `Added ${ids.length} to Favorites`)} aria-label="Add to Favorites">
          <Heart className="h-4 w-4" />
        </button>
      </div>
      <PlaylistsSheet songIds={ids} title={tracks[0]?.title} open={picker} onClose={() => { setPicker(false); onDone(); }} />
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
  lit = false,
  removeHere,
}: {
  /** Lit up for a moment: the song a playlist was opened at. */
  lit?: boolean;
  removeHere?: () => void;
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
      className={`group flex ${subtitle ? 'h-16' : 'h-14'} items-center gap-3 rounded-xl px-2 transition select-none ${lit ? 'animate-found' : ''} ${lifted ? 'bg-surface-2 shadow-lg ring-1 ring-glass/40' : selected ? 'bg-glass/15' : current ? 'bg-surface/80' : 'hover:bg-surface/50'}`}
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
      <SongMenu track={track} open={menu} onClose={() => setMenu(false)} extra={extra} removeHere={removeHere} />
    </div>
  );
}
