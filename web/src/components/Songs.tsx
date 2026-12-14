import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { Disc3, Download, Heart, ListEnd, ListMusic, ListPlus, MoreHorizontal, Plus, Radio, Star, Trash2, UserRound } from 'lucide-react';
import type { Track } from '@tidepool/shared';
import { Artwork } from './Artwork';
import { Equalizer } from './PlayButton';
import { Button, IconButton, Sheet, Spinner, TextField } from './ui';
import { TrackMenu } from './TrackRow';
import { Grip, useReorder, type ReorderState } from './Reorder';
import { navidromeSongId, useIsCurrent, usePlayer } from '../state/player';
import { duration } from '../lib/format';
import { albumHref, artistHref, downloadUrl, similarSongs, useNdPlaylists, usePlaylistActions, useRate, useStar } from '../lib/subsonic';
import { errorMessage } from '../lib/api';
import { useMe } from '../lib/hooks';
import { toast } from '../state/toast';

/* ------------------------------------------------------------------ add to a playlist */

/** Pick one of your Navidrome playlists (or make a new one) for these songs. */
export function PlaylistPicker({ songIds, open, onClose }: { songIds: string[]; open: boolean; onClose: () => void }) {
  const q = useNdPlaylists();
  const actions = usePlaylistActions();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (open) setName('');
  }, [open]);
  const me = useMe().data;
  // Navidrome only lets the owner change a playlist, and smart playlists fill themselves.
  const mine = (q.data ?? []).filter((p) => (!p.owner || p.owner === me?.username) && !p.readonly && !p.validUntil);
  const add = async (id: string, label: string) => {
    setBusy(id);
    try {
      await actions.add(id, songIds);
      toast.success(songIds.length === 1 ? `Added to ${label}` : `Added ${songIds.length} songs to ${label}`);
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
      await actions.create(n, songIds);
      toast.success(`Made ${n}`);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };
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
      {q.isLoading && <Spinner className="mx-auto my-6" />}
      <div className="grid gap-1">
        {mine.map((p) => (
          <button key={p.id} type="button" disabled={!!busy} onClick={() => void add(p.id, p.name)} className="flex items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-surface-2 disabled:opacity-60">
            <Artwork image={p.coverArt ? `nd:${p.coverArt}` : null} size={96} className="h-11 w-11 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-1 font-semibold">{p.name}</span>
              <span className="line-clamp-1 text-sm text-ink-2">{p.songCount ?? 0} songs</span>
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
      <Sheet open={open && !picker} onClose={onClose} title={track.title}>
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
}

export function SongList({ tracks, context, numbered = false, showAlbum = false, discs = false, extra, empty, onReorder, rowKey }: ListProps) {
  const ref = useRef<HTMLDivElement>(null);
  const reorder = useReorder(ref, tracks.length, (from, to) => onReorder?.(from, to));
  if (!tracks.length) return <>{empty ?? null}</>;
  const multiDisc = discs && new Set(tracks.map((t) => t.volumeNumber ?? 1)).size > 1;
  return (
    <div role="list" className="-mx-2" ref={ref}>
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
              grip={onReorder ? reorder : undefined}
              lifted={reorder.dragging === i}
            />
          </div>
        );
      })}
    </div>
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
}: {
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
  const onContext = (e: MouseEvent) => {
    e.preventDefault();
    setMenu(true);
  };
  const songId = navidromeSongId(track);
  return (
    <div
      onContextMenu={onContext}
      onDoubleClick={start}
      className={`group flex h-14 items-center gap-3 rounded-xl px-2 transition ${lifted ? 'bg-surface-2 shadow-lg ring-1 ring-glass/40' : current ? 'bg-surface/80' : 'hover:bg-surface/50'}`}
    >
      {grip && <Grip props={grip.handleProps(index, `Reorder ${track.title}`)} className="-mr-2 -ml-1" />}
      <button type="button" onClick={start} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`${playing ? 'Pause' : 'Play'} ${track.title}`}>
        {numbered ? (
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
