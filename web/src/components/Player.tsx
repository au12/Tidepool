import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, Heart, Pause, Play, Radio, SkipBack, SkipForward } from 'lucide-react';
import { artistNames, imageUrl } from '@tidepool/shared';
import { usePlayer } from '../state/player';
import { Artwork } from './Artwork';
import { GetButton } from './GetButton';
import { IconButton } from './ui';
import { duration } from '../lib/format';
import { sampleImage, tame } from '../lib/color';
import { useFeedback } from '../lib/hooks';
import { toast } from '../state/toast';

function useArtColor(cover: string | null | undefined, vibrant: string | null | undefined): string {
  const [color, setColor] = useState(tame(vibrant));
  useEffect(() => {
    if (vibrant) {
      setColor(tame(vibrant));
      return;
    }
    const src = imageUrl(cover, 80);
    if (src) void sampleImage(src).then(setColor);
  }, [cover, vibrant]);
  return color;
}

function Progress({ thin = false }: { thin?: boolean }) {
  const position = usePlayer((s) => s.position);
  const dur = usePlayer((s) => s.duration || s.current?.duration || 0);
  const pct = dur ? Math.min(100, (position / dur) * 100) : 0;
  return (
    <div className={`overflow-hidden rounded-full bg-ink/15 ${thin ? 'h-[3px]' : 'h-1.5'}`}>
      <div className="h-full rounded-full bg-ink transition-[width] duration-300 ease-linear" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Compact player that floats above the tab bar (and docks at the bottom on desktop). */
export function MiniPlayer() {
  const t = usePlayer((s) => s.current);
  const playing = usePlayer((s) => s.isPlaying);
  const toggle = usePlayer((s) => s.toggle);
  const setExpanded = usePlayer((s) => s.setExpanded);
  const color = useArtColor(t?.album?.cover, t?.album?.color);
  if (!t) return null;
  return (
    <motion.div
      initial={{ y: 24, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      className="pointer-events-auto mx-2 overflow-hidden rounded-[1.25rem] shadow-[0_12px_40px_-12px_rgba(0,0,0,0.6)] lg:mx-0 lg:rounded-none lg:shadow-none"
      style={{ background: `color-mix(in oklab, ${color} 48%, var(--bg-deep))` }}
    >
      <div className="flex items-center gap-3 px-2.5 py-2 lg:px-6 lg:py-3">
        <button type="button" onClick={() => setExpanded(true)} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label="Open player">
          <Artwork image={t.album?.cover} size={96} className="h-11 w-11 shrink-0 lg:h-12 lg:w-12" />
          <span className="min-w-0">
            <span className="line-clamp-1 font-semibold text-white">{t.title}</span>
            <span className="line-clamp-1 text-sm text-white/70">{artistNames(t.artists)}</span>
          </span>
        </button>
        <div className="hidden w-[28rem] max-w-[40vw] items-center gap-3 lg:flex">
          <span className="w-10 text-right text-xs text-white/70 numeric">
            <PositionText />
          </span>
          <div className="flex-1 [&_.bg-ink]:bg-white [&_.bg-ink\/15]:bg-white/20">
            <Progress />
          </div>
          <span className="w-10 text-xs text-white/70 numeric">{duration(t.duration)}</span>
        </div>
        <div className="[&_button]:text-white">
          <GetButton kind="track" id={t.id} lib={t.lib} req={t.req} variant="icon" />
        </div>
        <button
          type="button"
          onClick={() => toggle()}
          aria-label={playing ? 'Pause' : 'Play'}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-black transition active:scale-90"
        >
          {playing ? <Pause className="h-5 w-5" fill="currentColor" strokeWidth={0} /> : <Play className="h-5 w-5 translate-x-[1px]" fill="currentColor" strokeWidth={0} />}
        </button>
      </div>
      <div className="px-3 pb-1.5 lg:hidden [&_.bg-ink]:bg-white [&_.bg-ink\/15]:bg-white/20">
        <Progress thin />
      </div>
    </motion.div>
  );
}

function PositionText() {
  const position = usePlayer((s) => s.position);
  return <>{duration(position)}</>;
}

function Scrubber() {
  const position = usePlayer((s) => s.position);
  const dur = usePlayer((s) => s.duration || s.current?.duration || 0);
  const seek = usePlayer((s) => s.seek);
  return (
    <div>
      <input
        type="range"
        min={0}
        max={Math.max(1, Math.round(dur))}
        value={Math.round(position)}
        onChange={(e) => seek(Number(e.target.value))}
        aria-label="Seek"
        className="h-2 w-full cursor-pointer appearance-none rounded-full bg-white/20 accent-white [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white"
      />
      <div className="mt-1.5 flex justify-between text-xs text-white/70 numeric">
        <span>{duration(position)}</span>
        <span>-{duration(Math.max(0, dur - position))}</span>
      </div>
    </div>
  );
}

/** Full-screen player sheet, tinted by the album art. */
export function FullPlayer() {
  const t = usePlayer((s) => s.current);
  const open = usePlayer((s) => s.expanded);
  const setExpanded = usePlayer((s) => s.setExpanded);
  const playing = usePlayer((s) => s.isPlaying);
  const toggle = usePlayer((s) => s.toggle);
  const next = usePlayer((s) => s.next);
  const prev = usePlayer((s) => s.prev);
  const hasNext = usePlayer((s) => s.index < s.queue.length - 1);
  const context = usePlayer((s) => s.context);
  const color = useArtColor(t?.album?.cover, t?.album?.color);
  const fb = useFeedback();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setExpanded(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setExpanded]);

  return (
    <AnimatePresence>
      {open && t && (
        <motion.div
          className="fixed inset-0 z-50 flex flex-col overflow-y-auto text-white"
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'spring', stiffness: 380, damping: 40 }}
          drag="y"
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0, bottom: 0.6 }}
          onDragEnd={(_, info) => {
            if (info.offset.y > 140 || info.velocity.y > 700) setExpanded(false);
          }}
          style={{ background: `linear-gradient(180deg, color-mix(in oklab, ${color} 78%, black) 0%, color-mix(in oklab, ${color} 30%, #041a21) 70%, #041a21 100%)` }}
        >
          <div className="safe-top mx-auto flex w-full max-w-lg flex-1 flex-col px-6 pb-[max(env(safe-area-inset-bottom),1.5rem)]">
            <div className="flex items-center justify-between py-2">
              <IconButton label="Close player" onClick={() => setExpanded(false)} className="-ml-2 text-white/80 hover:bg-white/10 hover:text-white">
                <ChevronDown className="h-7 w-7" />
              </IconButton>
              <span className="line-clamp-1 px-3 text-sm font-semibold text-white/75">{context ?? 'Preview'}</span>
              <span className="h-10 w-10" />
            </div>
            <div className="mt-4 flex flex-1 items-center justify-center">
              <motion.div animate={{ scale: playing ? 1 : 0.9 }} transition={{ type: 'spring', stiffness: 260, damping: 24 }} className="w-full">
                <Artwork image={t.album?.cover} size={750} eager className="aspect-square w-full shadow-[0_30px_80px_-24px_rgba(0,0,0,0.7)]" />
              </motion.div>
            </div>
            <div className="mt-8 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="line-clamp-2 text-2xl font-[720]">{t.version ? `${t.title} (${t.version})` : t.title}</h2>
                <p className="mt-1 line-clamp-1 text-lg text-white/75">
                  {t.artists.map((a, i) => (
                    <span key={a.id}>
                      {i > 0 && ', '}
                      <Link to={`/artist/${a.id}`} onClick={() => setExpanded(false)} className="hover:underline">
                        {a.name}
                      </Link>
                    </span>
                  ))}
                </p>
              </div>
              <IconButton
                label="Love it"
                className="mt-1 text-white/85 hover:bg-white/10 hover:text-coral"
                onClick={() => fb.mutate({ trackId: t.id, verdict: 'love', source: 'player' }, { onSuccess: () => toast.love('Saved to your loves') })}
              >
                <Heart className="h-6 w-6" />
              </IconButton>
            </div>
            <div className="mt-5">
              <Scrubber />
            </div>
            <div className="mt-4 flex items-center justify-center gap-8">
              <IconButton label="Previous" onClick={() => prev()} className="h-14 w-14 text-white hover:bg-white/10">
                <SkipBack className="h-7 w-7" fill="currentColor" />
              </IconButton>
              <button
                type="button"
                onClick={() => toggle()}
                aria-label={playing ? 'Pause' : 'Play'}
                className="flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-full bg-white text-black transition active:scale-90"
              >
                {playing ? <Pause className="h-8 w-8" fill="currentColor" strokeWidth={0} /> : <Play className="h-8 w-8 translate-x-[2px]" fill="currentColor" strokeWidth={0} />}
              </button>
              <IconButton label="Next" onClick={() => next()} disabled={!hasNext} className="h-14 w-14 text-white hover:bg-white/10">
                <SkipForward className="h-7 w-7" fill="currentColor" />
              </IconButton>
            </div>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3 [&_.text-glass]:text-white [&_.ring-glass\/50]:ring-white/50">
              <GetButton kind="track" id={t.id} lib={t.lib} req={t.req} label="Get this song" />
              {t.album && (
                <Link
                  to={`/album/${t.album.id}`}
                  onClick={() => setExpanded(false)}
                  className="inline-flex h-12 items-center rounded-full bg-white/12 px-5 font-semibold text-white ring-1 ring-inset ring-white/25 hover:bg-white/20"
                >
                  See the album
                </Link>
              )}
              <Link
                to={`/discover?source=radio:track:${t.id}`}
                onClick={() => setExpanded(false)}
                className="inline-flex h-12 items-center gap-2 rounded-full px-4 font-semibold text-white/85 hover:text-white"
              >
                <Radio className="h-5 w-5" />
                More like this
              </Link>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
