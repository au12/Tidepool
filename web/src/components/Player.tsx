import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import {
  Cast,
  ChevronDown,
  Heart,
  ListMusic,
  Maximize2,
  MessageSquareQuote,
  MoreHorizontal,
  Moon,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { artistNames, imageUrl, type Track } from '@tidepool/shared';
import { isRadio, navidromeSongId, queueKey, usePlayer, type SidePanel } from '../state/player';
import { QualityChip, SwipeToSkip, useRadioNow } from './PlayerExtras';
import { Artwork } from './Artwork';
import { GetButton } from './GetButton';
import { SongMenu } from './Songs';
import { PlaylistPicker } from './SongPlaylists';
import { IconButton, Sheet } from './ui';
import { Grip, useReorder } from './Reorder';
import { CastButton, CastSheet, NowCasting, useCastLine } from './CastPicker';
import { duration } from '../lib/format';
import { localCover } from '../lib/songsAhead';
import { sampleImage, tame } from '../lib/color';
import { albumHref, artistHref, qualityLabel, useLyrics, useNdAlbum, useStar } from '../lib/subsonic';

function useArtColor(cover: string | null | undefined, vibrant: string | null | undefined): string {
  const [color, setColor] = useState(tame(vibrant));
  useEffect(() => {
    if (vibrant) {
      setColor(tame(vibrant));
      return;
    }
    const src = localCover(cover) ?? imageUrl(cover, 80);
    if (src) void sampleImage(src).then(setColor);
  }, [cover, vibrant]);
  return color;
}

/* ------------------------------------------------------------------ small pieces */

function Seek({ tone = 'ink', className = '' }: { tone?: 'ink' | 'white'; className?: string }) {
  const position = usePlayer((s) => s.position);
  const dur = usePlayer((s) => s.duration || s.current?.duration || 0);
  const seek = usePlayer((s) => s.seek);
  const [drag, setDrag] = useState<number | null>(null);
  const value = drag ?? position;
  const pct = dur ? Math.min(100, (value / dur) * 100) : 0;
  return (
    <input
      type="range"
      min={0}
      max={Math.max(1, Math.floor(dur))}
      step={1}
      value={Math.floor(value)}
      onChange={(e) => setDrag(Number(e.target.value))}
      onPointerUp={() => {
        if (drag !== null) seek(drag);
        setDrag(null);
      }}
      onKeyUp={() => {
        if (drag !== null) seek(drag);
        setDrag(null);
      }}
      aria-label="Seek"
      aria-valuetext={`${duration(value)} of ${duration(dur)}`}
      className={`slider h-4 w-full ${tone === 'white' ? 'text-white' : 'text-ink'} ${className}`}
      style={{ ['--pct' as string]: `${pct}%` }}
    />
  );
}

function Time({ remaining = false }: { remaining?: boolean }) {
  const position = usePlayer((s) => s.position);
  const dur = usePlayer((s) => s.duration || s.current?.duration || 0);
  return <>{remaining ? `-${duration(Math.max(0, dur - position))}` : duration(position)}</>;
}

function PlayPause({ size = 'md', tone = 'ink' }: { size?: 'sm' | 'md' | 'lg'; tone?: 'ink' | 'white' }) {
  const playing = usePlayer((s) => s.isPlaying);
  const loading = usePlayer((s) => s.isLoading);
  const toggle = usePlayer((s) => s.toggle);
  const box = { sm: 'h-10 w-10', md: 'h-11 w-11', lg: 'h-[4.5rem] w-[4.5rem]' }[size];
  const icon = { sm: 'h-4 w-4', md: 'h-5 w-5', lg: 'h-8 w-8' }[size];
  return (
    <button
      type="button"
      onClick={() => toggle()}
      aria-label={playing ? 'Pause' : 'Play'}
      className={`relative flex shrink-0 items-center justify-center rounded-full transition active:scale-90 ${box} ${tone === 'white' ? 'bg-white text-black' : 'bg-ink text-bg'}`}
    >
      {playing ? <Pause className={icon} fill="currentColor" strokeWidth={0} /> : <Play className={`${icon} translate-x-[1px]`} fill="currentColor" strokeWidth={0} />}
      {loading && <span className="absolute inset-[-3px] animate-spin rounded-full border-2 border-transparent border-t-current opacity-50" />}
    </button>
  );
}

function ShuffleButton({ className = '' }: { className?: string }) {
  const on = usePlayer((s) => !!s.unshuffled);
  const toggle = usePlayer((s) => s.toggleShuffle);
  return (
    <IconButton label={on ? 'Shuffle is on' : 'Shuffle'} aria-pressed={on} onClick={toggle} className={`${on ? 'text-glass' : ''} ${className}`}>
      <Shuffle className="h-[1.15rem] w-[1.15rem]" />
    </IconButton>
  );
}

function RepeatButton({ className = '' }: { className?: string }) {
  const repeat = usePlayer((s) => s.repeat);
  const cycle = usePlayer((s) => s.cycleRepeat);
  const label = repeat === 'off' ? 'Repeat' : repeat === 'all' ? 'Repeating the queue' : 'Repeating this song';
  return (
    <IconButton label={label} aria-pressed={repeat !== 'off'} onClick={cycle} className={`${repeat !== 'off' ? 'text-glass' : ''} ${className}`}>
      {repeat === 'one' ? <Repeat1 className="h-[1.15rem] w-[1.15rem]" /> : <Repeat className="h-[1.15rem] w-[1.15rem]" />}
    </IconButton>
  );
}

function Favorite({ track, className = '' }: { track: Track; className?: string }) {
  const star = useStar();
  const songId = navidromeSongId(track);
  const [on, setOn] = useState(!!track.nd?.starred);
  useEffect(() => setOn(!!track.nd?.starred), [track]);
  if (isRadio(track)) return null;
  if (!songId) return <GetButton kind="track" id={track.id} lib={track.lib} req={track.req} variant="icon" />;
  return (
    <IconButton
      label={on ? 'Remove from Favorites' : 'Add to Favorites'}
      onClick={() => {
        star.mutate({ kind: 'song', id: songId, on: !on });
        setOn(!on);
      }}
      className={`${on ? 'text-coral' : ''} ${className}`}
    >
      <Heart className="h-5 w-5" fill={on ? 'currentColor' : 'none'} />
    </IconButton>
  );
}

function Volume() {
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const setVolume = usePlayer((s) => s.setVolume);
  const toggleMute = usePlayer((s) => s.toggleMute);
  const v = muted ? 0 : volume;
  const Icon = v === 0 ? VolumeX : v < 0.5 ? Volume1 : Volume2;
  return (
    <div className="flex items-center gap-1">
      <IconButton label={muted ? 'Unmute' : 'Mute'} onClick={toggleMute} className="h-9 w-9">
        <Icon className="h-5 w-5" />
      </IconButton>
      <input
        type="range"
        min={0}
        max={100}
        value={Math.round(v * 100)}
        onChange={(e) => setVolume(Number(e.target.value) / 100)}
        aria-label="Volume"
        className="slider h-4 w-24 text-ink-2"
        style={{ ['--pct' as string]: `${v * 100}%` }}
      />
    </div>
  );
}

function SleepSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const sleepAt = usePlayer((s) => s.sleepAt);
  const afterTrack = usePlayer((s) => s.sleepAfterTrack);
  const setSleep = usePlayer((s) => s.setSleep);
  const pick = (m: number | 'track' | null) => {
    setSleep(m);
    onClose();
  };
  const left = sleepAt ? Math.max(1, Math.round((sleepAt - Date.now()) / 60000)) : null;
  return (
    <Sheet open={open} onClose={onClose} title="Sleep timer">
      <p className="-mt-1 mb-3 text-sm text-ink-2">{left ? `Stops in about ${left} min.` : afterTrack ? 'Stops when this song ends.' : 'Music stops by itself after a while.'}</p>
      <div className="grid gap-1">
        {[15, 30, 45, 60, 90].map((m) => (
          <button key={m} type="button" onClick={() => pick(m)} className="h-12 rounded-2xl px-3 text-left font-semibold hover:bg-surface-2">
            {m} minutes
          </button>
        ))}
        <button type="button" onClick={() => pick('track')} className="h-12 rounded-2xl px-3 text-left font-semibold hover:bg-surface-2">
          When this song ends
        </button>
        {(sleepAt || afterTrack) && (
          <button type="button" onClick={() => pick(null)} className="h-12 rounded-2xl px-3 text-left font-semibold text-coral hover:bg-surface-2">
            Turn off
          </button>
        )}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ queue, lyrics, about */

function QueueList({ onPick }: { onPick?: () => void }) {
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const context = usePlayer((s) => s.context);
  const jump = usePlayer((s) => s.jump);
  const removeAt = usePlayer((s) => s.removeAt);
  const move = usePlayer((s) => s.move);
  const clear = usePlayer((s) => s.clearUpcoming);
  const autoFrom = usePlayer((s) => s.autoFrom);
  const [saving, setSaving] = useState(false);
  const saveIds = queue.map(navidromeSongId).filter((x): x is string => !!x);
  const upcoming = queue.slice(index + 1, index + 201);
  const listRef = useRef<HTMLOListElement>(null);
  const reorder = useReorder(listRef, upcoming.length, (from, to) => move(index + 1 + from, index + 1 + to));
  if (!queue.length) return <p className="px-1 py-8 text-center text-ink-3">Nothing queued. Play an album, a playlist or a song and it lines up here.</p>;
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2 px-1">
        <p className="min-w-0 truncate text-xs font-bold tracking-[0.08em] text-ink-3 uppercase">{context ? `Up next · ${context}` : 'Up next'}</p>
        <span className="flex shrink-0 gap-3">
          {saveIds.length > 1 && (
            <button type="button" onClick={() => setSaving(true)} className="text-xs font-bold text-ink-3 hover:text-ink">
              Save as playlist
            </button>
          )}
          {upcoming.length > 0 && (
            <button type="button" onClick={clear} className="text-xs font-bold text-ink-3 hover:text-ink">
              Clear
            </button>
          )}
        </span>
      </div>
      <PlaylistPicker songIds={saveIds} open={saving} onClose={() => setSaving(false)} />
      {upcoming.length === 0 && <p className="px-1 py-4 text-sm text-ink-3">That’s the last song.</p>}
      <ol ref={listRef}>
        {upcoming.map((t, i) => {
          const at = index + 1 + i;
          return (
            <Fragment key={queueKey(t)}>
            {autoFrom !== null && at === Math.max(autoFrom, index + 1) && (
              <li key="autoplay" className="mt-3 mb-1 px-1 text-xs font-bold tracking-[0.08em] text-ink-3 uppercase">Autoplay · similar songs</li>
            )}
            <li
              key={queueKey(t)}
              data-reorder-row=""
              style={reorder.rowStyle(i)}
              className={`group flex items-center gap-1.5 rounded-xl py-1.5 pr-1 hover:bg-surface/70 ${reorder.dragging === i ? 'bg-surface-2 shadow-lg ring-1 ring-glass/40' : ''}`}
            >
              <Grip props={reorder.handleProps(i, `Reorder ${t.title}`)} className="-mr-1" />
              <button
                type="button"
                onClick={() => {
                  jump(at);
                  onPick?.();
                }}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
              >
                <Artwork image={t.album?.cover} size={80} className="h-10 w-10 shrink-0 rounded-md" />
                <span className="min-w-0">
                  <span className="line-clamp-1 text-[0.95rem] font-semibold">{t.title}</span>
                  <span className="line-clamp-1 text-sm text-ink-2">{artistNames(t.artists)}</span>
                </span>
              </button>
              <IconButton label={`Remove ${t.title} from the queue`} onClick={() => removeAt(at)} className="h-8 w-8 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
                <X className="h-4 w-4" />
              </IconButton>
            </li>
            </Fragment>
          );
        })}
      </ol>
    </div>
  );
}

/** The playing line, lit word by word as it's sung. Spacing comes from the line's own text. */
function Words({ line, cues, ms, lit, muted }: { line: string; cues: { start: number; value: string }[]; ms: number; lit: string; muted: string }) {
  let cursor = 0;
  const parts = cues.map((c) => {
    const at = line.indexOf(c.value.trim(), cursor);
    if (at < 0) return c.value;
    const text = line.slice(cursor, at + c.value.trim().length);
    cursor = at + c.value.trim().length;
    return text;
  });
  return (
    <>
      {cues.map((c, i) => (
        <span key={i} className={`transition-colors duration-150 ${c.start <= ms + 120 ? lit : muted}`}>
          {parts[i]}
        </span>
      ))}
      {cursor > 0 && cursor < line.length && <span className={muted}>{line.slice(cursor)}</span>}
    </>
  );
}

function Lyrics({ track, tone = 'ink' }: { track: Track; tone?: 'ink' | 'white' }) {
  const songId = navidromeSongId(track);
  const q = useLyrics(songId ?? undefined);
  const position = usePlayer((s) => s.position);
  const seek = usePlayer((s) => s.seek);
  const box = useRef<HTMLDivElement>(null);
  const lines = q.data?.line ?? [];
  const synced = !!q.data?.synced;
  const active = useMemo(() => {
    if (!synced) return -1;
    const ms = position * 1000;
    let a = -1;
    for (let i = 0; i < lines.length; i++) if ((lines[i]!.start ?? 0) <= ms + 250) a = i;
    return a;
  }, [lines, position, synced]);
  useEffect(() => {
    if (active < 0) return;
    box.current?.querySelector<HTMLElement>(`[data-line="${active}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [active]);
  const muted = tone === 'white' ? 'text-white/45' : 'text-ink-3';
  const lit = tone === 'white' ? 'text-white' : 'text-ink';
  if (!songId) return <p className={`py-8 text-center ${muted}`}>Lyrics show for songs in your library.</p>;
  if (q.isLoading) return <p className={`py-8 text-center ${muted}`}>Looking for lyrics…</p>;
  if (!lines.length) return <p className={`py-8 text-center ${muted}`}>No lyrics for this song. Navidrome reads them from the file’s tags or a .lrc file beside it.</p>;
  return (
    <div ref={box} className="space-y-3 py-4">
      {lines.map((l, i) => (
        <p
          key={i}
          data-line={i}
          onClick={synced && l.start !== undefined ? () => seek(l.start! / 1000) : undefined}
          className={`font-display text-[1.35rem] leading-snug font-[700] transition-colors ${synced ? `cursor-pointer ${i === active ? lit : muted}` : lit}`}
        >
          {i === active && q.data?.words?.[i] ? <Words line={l.value} cues={q.data.words[i]!} ms={position * 1000} lit={lit} muted={muted} /> : l.value || '♪'}
        </p>
      ))}
    </div>
  );
}

function About({ track }: { track: Track }) {
  const albumId = track.nd?.albumId;
  const album = useNdAlbum(albumId);
  const q = qualityLabel(track);
  const rows: [string, ReactNode][] = [
    ['Album', track.album ? <Link to={albumHref(track.album.id)} className="hover:underline">{track.album.title}</Link> : null],
    ['Year', track.nd?.year ?? album.data?.year],
    ['Genre', track.nd?.genre ? <Link to={`/library/genre/${encodeURIComponent(track.nd.genre)}`} className="hover:underline">{track.nd.genre}</Link> : null],
    ['Track', track.trackNumber ? `${track.trackNumber}${track.volumeNumber && track.volumeNumber > 1 ? `, disc ${track.volumeNumber}` : ''}` : null],
    ['Length', duration(track.duration)],
    ['Format', q],
    ['Plays', track.nd?.playCount],
  ];
  return (
    <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-2 py-2 text-[0.95rem]">
      {rows
        .filter(([, v]) => v !== null && v !== undefined && v !== '')
        .map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-ink-3">{k}</dt>
            <dd className="min-w-0 text-ink">{v}</dd>
          </div>
        ))}
    </dl>
  );
}

function PanelTabs({ value, onChange, tone = 'ink' }: { value: SidePanel; onChange: (v: SidePanel) => void; tone?: 'ink' | 'white' }) {
  const tabs: { v: SidePanel; label: string }[] = [
    { v: 'queue', label: 'Up next' },
    { v: 'lyrics', label: 'Lyrics' },
    { v: 'about', label: 'About' },
  ];
  return (
    <div role="tablist" className={`flex gap-1 rounded-xl p-1 ${tone === 'white' ? 'bg-white/10' : 'bg-surface'}`}>
      {tabs.map((t) => (
        <button
          key={t.v}
          type="button"
          role="tab"
          aria-selected={value === t.v}
          onClick={() => onChange(t.v)}
          className={`h-8 flex-1 rounded-lg text-sm font-bold transition ${value === t.v ? (tone === 'white' ? 'bg-white/20 text-white' : 'bg-surface-2 text-ink') : tone === 'white' ? 'text-white/70' : 'text-ink-2 hover:text-ink'}`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** Desktop right-hand panel: what's playing, then the queue, lyrics or details. */
export function SidePanelView() {
  const t = usePlayer((s) => s.current);
  const panel = usePlayer((s) => s.panel) ?? 'queue';
  const setPanel = usePlayer((s) => s.setPanel);
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-4">
      <div className="flex items-center gap-2">
        <div className="flex-1">
          <PanelTabs value={panel} onChange={setPanel} />
        </div>
        <IconButton label="Hide panel" onClick={() => setPanel(null)} className="h-9 w-9">
          <X className="h-4 w-4" />
        </IconButton>
      </div>
      <div className="thin-scroll min-h-0 flex-1 overflow-y-auto pr-1">
        {t && panel !== 'lyrics' && (
          <div className="mb-4">
            <Artwork image={t.album?.cover} size={640} className="aspect-square w-full rounded-2xl" />
            <div className="mt-3 flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 font-display text-xl leading-tight font-[720]">{t.title}</p>
                <p className="line-clamp-1 text-ink-2">
                  {t.artists.map((a, i) => (
                    <span key={`${a.id}-${i}`}>
                      {i > 0 && ', '}
                      {a.id ? (<Link to={artistHref(a.id)} className="hover:text-ink hover:underline">{a.name}</Link>) : a.name}
                    </span>
                  ))}
                </p>
              </div>
              <Favorite track={t} className="-mr-2" />
            </div>
          </div>
        )}
        {panel === 'queue' && <QueueList />}
        {panel === 'lyrics' && (t ? <Lyrics track={t} /> : <p className="py-8 text-center text-ink-3">Play something to see its lyrics.</p>)}
        {panel === 'about' && t && <About track={t} />}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ desktop player bar */

export function PlayerBar() {
  const t = usePlayer((s) => s.current);
  const next = usePlayer((s) => s.next);
  const prev = usePlayer((s) => s.prev);
  const panel = usePlayer((s) => s.panel);
  const setPanel = usePlayer((s) => s.setPanel);
  const setExpanded = usePlayer((s) => s.setExpanded);
  const sleeping = usePlayer((s) => !!s.sleepAt || s.sleepAfterTrack);
  const [sleep, setSleep] = useState(false);
  const [menu, setMenu] = useState(false);
  const q = qualityLabel(t);
  const radioNow = useRadioNow(t);
  const toggle = (p: SidePanel) => {
    // The side panel needs a wide window; on smaller ones the full player shows it instead.
    if (!window.matchMedia('(min-width: 1280px)').matches) return setExpanded(true, p);
    setPanel(panel === p ? null : p);
  };
  return (
    <div className="grid h-[5.5rem] grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)] items-center gap-6 border-t border-line bg-player px-5">
      <div className="flex min-w-0 items-center gap-3">
        {t ? (
          <>
            <button type="button" onClick={() => setExpanded(true)} aria-label="Open the player" className="shrink-0">
              <Artwork image={t.album?.cover} size={112} className="h-14 w-14 rounded-lg" />
            </button>
            <div className="min-w-0">
              <p className="line-clamp-1 font-semibold">
                {t.album ? (
                  <Link to={albumHref(t.album.id)} className="hover:underline">
                    {t.title}
                  </Link>
                ) : (
                  t.title
                )}
              </p>
              <p className="line-clamp-1 text-sm text-ink-2">
                {radioNow && <span className="text-glass">{radioNow} · </span>}
                {t.artists.map((a, i) => (
                  <span key={`${a.id}-${i}`}>
                    {i > 0 && ', '}
                    {a.id ? (<Link to={artistHref(a.id)} className="hover:text-ink hover:underline">{a.name}</Link>) : a.name}
                  </span>
                ))}
              </p>
            </div>
            <Favorite track={t} className="shrink-0" />
          </>
        ) : (
          <p className="text-sm text-ink-3">Nothing playing</p>
        )}
      </div>
      <div className="flex flex-col items-center gap-1">
        <div className="flex items-center gap-3">
          <ShuffleButton className="h-9 w-9" />
          <IconButton label="Previous" onClick={() => prev()} disabled={!t} className="h-9 w-9 text-ink">
            <SkipBack className="h-5 w-5" fill="currentColor" />
          </IconButton>
          <PlayPause size="sm" />
          <IconButton label="Next" onClick={() => next()} disabled={!t} className="h-9 w-9 text-ink">
            <SkipForward className="h-5 w-5" fill="currentColor" />
          </IconButton>
          <RepeatButton className="h-9 w-9" />
        </div>
        {isRadio(t) ? (
          <p className="flex h-4 items-center gap-2 text-[0.7rem] font-bold tracking-[0.12em] text-ink-2 uppercase">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-coral" /> Live radio
          </p>
        ) : (
          <div className="flex w-full max-w-[36rem] items-center gap-2 text-xs text-ink-3 numeric">
            <span className="w-10 text-right">
              <Time />
            </span>
            <Seek />
            <span className="w-10">{duration(t?.duration)}</span>
          </div>
        )}
      </div>
      <div className="flex items-center justify-end gap-1 text-ink-2">
        <CastLine />
        {q && t && <QualityChip track={t} className="mr-1 hidden rounded-md border border-line-strong px-1.5 py-0.5 text-[0.7rem] whitespace-nowrap hover:no-underline xl:inline" />}
        <IconButton label="Sleep timer" onClick={() => setSleep(true)} className={`h-9 w-9 ${sleeping ? 'text-glass' : ''}`}>
          <Moon className="h-[1.1rem] w-[1.1rem]" />
        </IconButton>
        <IconButton label="Lyrics" aria-pressed={panel === 'lyrics'} onClick={() => toggle('lyrics')} className={`h-9 w-9 ${panel === 'lyrics' ? 'text-glass' : ''}`}>
          <MessageSquareQuote className="h-[1.1rem] w-[1.1rem]" />
        </IconButton>
        <IconButton label="Queue" aria-pressed={panel === 'queue'} onClick={() => toggle('queue')} className={`h-9 w-9 ${panel === 'queue' ? 'text-glass' : ''}`}>
          <ListMusic className="h-[1.1rem] w-[1.1rem]" />
        </IconButton>
        <CastButton className="h-9 w-9" />
        <Volume />
        {t && (
          <IconButton label="More" onClick={() => setMenu(true)} className="h-9 w-9">
            <MoreHorizontal className="h-5 w-5" />
          </IconButton>
        )}
        <IconButton label="Full screen player" onClick={() => setExpanded(true)} disabled={!t} className="h-9 w-9">
          <Maximize2 className="h-4 w-4" />
        </IconButton>
      </div>
      <SleepSheet open={sleep} onClose={() => setSleep(false)} />
      {t && <SongMenu track={t} open={menu} onClose={() => setMenu(false)} />}
    </div>
  );
}

/* ------------------------------------------------------------------ phone mini player */

export function MiniPlayer() {
  const t = usePlayer((s) => s.current);
  const next = usePlayer((s) => s.next);
  const setExpanded = usePlayer((s) => s.setExpanded);
  const error = usePlayer((s) => s.error);
  const color = useArtColor(t?.album?.cover, t?.album?.color);
  const castLine = useCastLine();
  if (!t) return null;
  return (
    <motion.div
      initial={{ y: 24, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      className="pointer-events-auto mx-2 overflow-hidden rounded-[1.1rem] shadow-[0_12px_40px_-12px_rgba(0,0,0,0.6)]"
      style={{ background: `color-mix(in oklab, ${color} 55%, #050a3a)` }}
    >
      <div className="flex items-center gap-2.5 px-2 py-2">
        <button type="button" onClick={() => setExpanded(true)} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label="Open the player">
          <Artwork image={t.album?.cover} size={96} className="h-11 w-11 shrink-0 rounded-lg" />
          <span className="min-w-0">
            <span className="line-clamp-1 font-semibold text-white">{t.title}</span>
            <span className={`line-clamp-1 text-sm ${castLine && !error ? 'text-glass' : 'text-white/70'}`}>{error ?? castLine ?? artistNames(t.artists)}</span>
          </span>
        </button>
        <PlayPause size="sm" tone="white" />
        <IconButton label="Next" onClick={() => next()} className="h-10 w-10 text-white hover:bg-white/10 hover:text-white">
          <SkipForward className="h-5 w-5" fill="currentColor" />
        </IconButton>
      </div>
      <div className="px-3 pb-1.5 [&_.slider]:h-1">
        <ThinProgress />
      </div>
    </motion.div>
  );
}

function ThinProgress() {
  const position = usePlayer((s) => s.position);
  const dur = usePlayer((s) => s.duration || s.current?.duration || 0);
  const pct = dur ? Math.min(100, (position / dur) * 100) : 0;
  return (
    <div className="h-[3px] overflow-hidden rounded-full bg-white/20">
      <div className="h-full rounded-full bg-white transition-[width] duration-300 ease-linear" style={{ width: `${pct}%` }} />
    </div>
  );
}

/* ------------------------------------------------------------------ full-screen player */

export function FullPlayer() {
  const t = usePlayer((s) => s.current);
  const open = usePlayer((s) => s.expanded);
  const setExpanded = usePlayer((s) => s.setExpanded);
  const playing = usePlayer((s) => s.isPlaying);
  const next = usePlayer((s) => s.next);
  const prev = usePlayer((s) => s.prev);
  const context = usePlayer((s) => s.context);
  const error = usePlayer((s) => s.error);
  const sleeping = usePlayer((s) => !!s.sleepAt || s.sleepAfterTrack);
  const color = useArtColor(t?.album?.cover, t?.album?.color);
  const fullView = usePlayer((s) => s.fullView);
  const [view, setView] = useState<'art' | SidePanel>('art');
  const [sleep, setSleep] = useState(false);
  const [menu, setMenu] = useState(false);
  const [castOpen, setCastOpen] = useState(false);
  const castLine = useCastLine();
  const castTarget = usePlayer((s) => s.castTarget);
  const q = qualityLabel(t);
  const radioNow = useRadioNow(t);

  useEffect(() => {
    if (!open) {
      setView('art');
      return;
    }
    setView(fullView ?? 'art');
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setExpanded(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setExpanded, fullView]);

  const close = () => setExpanded(false);
  const pick = (v: SidePanel) => setView(view === v ? 'art' : v);

  return (
    <AnimatePresence>
      {open && t && (
        <motion.div
          className="fixed inset-0 z-50 flex flex-col overflow-hidden text-white"
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'spring', stiffness: 380, damping: 40 }}
          drag={view === 'art' ? 'y' : false}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0, bottom: 0.6 }}
          onDragEnd={(_, info) => {
            if (info.offset.y > 140 || info.velocity.y > 700) close();
          }}
          style={{ background: `linear-gradient(180deg, color-mix(in oklab, ${color} 80%, black) 0%, color-mix(in oklab, ${color} 34%, #050a3a) 62%, #050a3a 100%)` }}
        >
          <div className="safe-top mx-auto flex min-h-0 w-full max-w-lg flex-1 flex-col px-6 pb-[max(env(safe-area-inset-bottom),1.25rem)] lg:max-w-5xl">
            <div className="flex items-center justify-between py-2">
              <IconButton label="Close the player" onClick={close} className="-ml-2 text-white/80 hover:bg-white/10 hover:text-white">
                <ChevronDown className="h-7 w-7" />
              </IconButton>
              <span className={`line-clamp-1 px-3 text-sm font-semibold ${castLine ? 'text-glass' : 'text-white/75'}`}>{castLine ?? (context ? `Playing from ${context}` : 'Now playing')}</span>
              <IconButton label="More" onClick={() => setMenu(true)} className="-mr-2 text-white/80 hover:bg-white/10 hover:text-white">
                <MoreHorizontal className="h-6 w-6" />
              </IconButton>
            </div>

            <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:items-center lg:gap-12">
              <div className={`${view === 'art' ? 'flex' : 'hidden lg:flex'} min-h-0 flex-1 items-center justify-center py-4`}>
                <motion.div animate={{ scale: playing ? 1 : 0.92 }} transition={{ type: 'spring', stiffness: 260, damping: 24 }} className="aspect-square w-full max-w-[min(100%,46vh)] lg:max-w-[min(100%,60vh)]">
                  <SwipeToSkip className="h-full w-full">
                    <Artwork image={t.album?.cover} size={750} eager className="h-full w-full rounded-[1.1rem] shadow-[0_30px_80px_-24px_rgba(0,0,0,0.7)]" />
                  </SwipeToSkip>
                </motion.div>
              </div>
              {view !== 'art' && (
                <div className="thin-scroll min-h-0 flex-1 overflow-y-auto py-2 lg:max-h-[70vh] [&_.text-ink-2]:text-white/70 [&_.text-ink-3]:text-white/55 [&_.text-ink]:text-white [&_.hover\:bg-surface\/70:hover]:bg-white/10">
                  {view === 'queue' && <QueueList />}
                  {view === 'lyrics' && <Lyrics track={t} tone="white" />}
                  {view === 'about' && <About track={t} />}
                </div>
              )}
            </div>

            <div className="mt-2">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="line-clamp-2 text-2xl font-[720]">{t.title}</h2>
                  {radioNow && <p className="mt-0.5 line-clamp-1 text-base font-semibold text-glass">{radioNow}</p>}
                  <p className="mt-0.5 line-clamp-1 text-lg text-white/75">
                    {t.artists.map((a, i) => (
                      <span key={`${a.id}-${i}`}>
                        {i > 0 && ', '}
                        {a.id ? (<Link to={artistHref(a.id)} onClick={close} className="hover:underline">{a.name}</Link>) : a.name}
                      </span>
                    ))}
                  </p>
                </div>
                <div className="[&_button]:text-white/85">
                  <Favorite track={t} className="mt-1 hover:bg-white/10" />
                </div>
              </div>
              {error && <p className="mt-2 text-sm font-semibold text-coral">{error}</p>}
              <div className="mt-4">
                {isRadio(t) ? (
                  <p className="flex items-center gap-2 text-xs font-bold tracking-[0.12em] text-white/80 uppercase">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-coral" /> Live
                  </p>
                ) : (
                  <>
                    <Seek tone="white" />
                    <div className="mt-1 flex justify-between text-xs text-white/70 numeric">
                      <Time />
                      {q && <QualityChip track={t} />}
                      <Time remaining />
                    </div>
                  </>
                )}
              </div>
              <div className="mt-3 flex items-center justify-between">
                <ShuffleButton className="text-white! hover:bg-white/10! [&[aria-pressed=false]]:opacity-60" />
                <IconButton label="Previous" onClick={() => prev()} className="h-14! w-14! text-white! hover:bg-white/10!">
                  <SkipBack className="h-7 w-7" fill="currentColor" />
                </IconButton>
                <PlayPause size="lg" tone="white" />
                <IconButton label="Next" onClick={() => next()} className="h-14! w-14! text-white! hover:bg-white/10!">
                  <SkipForward className="h-7 w-7" fill="currentColor" />
                </IconButton>
                <RepeatButton className="text-white! hover:bg-white/10! [&[aria-pressed=false]]:opacity-60" />
              </div>
              {castTarget && (
                <div className="mt-4">
                  <NowCasting tone="white" />
                </div>
              )}
              <div className="mt-5 flex items-center justify-around text-xs font-bold text-white/80">
                <BottomTab icon={<MessageSquareQuote className="h-5 w-5" />} label="Lyrics" on={view === 'lyrics'} onClick={() => pick('lyrics')} />
                <BottomTab icon={<Moon className="h-5 w-5" />} label="Sleep" on={sleeping} onClick={() => setSleep(true)} />
                <BottomTab icon={<Cast className="h-5 w-5" />} label="Play on" on={!!castLine} onClick={() => setCastOpen(true)} />
                <BottomTab icon={<ListMusic className="h-5 w-5" />} label="Up next" on={view === 'queue'} onClick={() => pick('queue')} />
              </div>
            </div>
          </div>
          <SleepSheet open={sleep} onClose={() => setSleep(false)} />
          <CastSheet open={castOpen} onClose={() => setCastOpen(false)} />
          <SongMenu track={t} open={menu} onClose={() => setMenu(false)} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function CastLine() {
  const line = useCastLine();
  if (!line) return null;
  return <span className="mr-1 line-clamp-1 max-w-48 shrink rounded-full bg-glass/15 px-2.5 py-1 text-xs font-bold text-glass">{line}</span>;
}

function BottomTab({ icon, label, on, onClick }: { icon: ReactNode; label: string; on: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className={`flex min-w-16 flex-col items-center gap-1 rounded-xl px-3 py-1.5 ${on ? 'bg-white/15 text-white' : 'hover:bg-white/10'}`}>
      {icon}
      {label}
    </button>
  );
}
