import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AnimatePresence, animate, motion, useMotionValue, useTransform } from 'motion/react';
import { ArrowUp, ChevronDown, Heart, Pause, Play, X } from 'lucide-react';
import type { DeckCard, DeckPage, Me, Track } from '@tidepool/shared';
import { artistNames } from '@tidepool/shared';
import { Artwork } from '../components/Artwork';
import { GetButton } from '../components/GetButton';
import { Button, Empty, Sheet } from '../components/ui';
import { get } from '../lib/api';
import { useCreateRequest, useFeedback, useSaved } from '../lib/hooks';
import { reasonText } from '../lib/reasons';
import { tame } from '../lib/color';
import { goodPart, usePlayer } from '../state/player';
import { load, save } from '../lib/storage';
import { toast } from '../state/toast';

type Verdict = 'love' | 'skip' | 'get';

function SwipeCard({
  card,
  onDecide,
  active,
  register,
}: {
  card: DeckCard;
  onDecide: (v: Verdict) => void;
  active: boolean;
  register: (id: string, fling: ((v: Verdict) => Promise<void>) | null) => void;
}) {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotate = useTransform(x, [-260, 0, 260], [-13, 0, 13]);
  const love = useTransform(x, [30, 130], [0, 1]);
  const skip = useTransform(x, [-130, -30], [1, 0]);
  const up = useTransform(y, [-130, -30], [1, 0]);
  const t = card.track;

  const fling = async (v: Verdict) => {
    const w = window.innerWidth;
    if (v === 'love') await animate(x, w * 1.1, { duration: 0.32, ease: [0.3, 0.7, 0.4, 1] });
    else if (v === 'skip') await animate(x, -w * 1.1, { duration: 0.32, ease: [0.3, 0.7, 0.4, 1] });
    else await animate(y, -window.innerHeight, { duration: 0.34, ease: [0.3, 0.7, 0.4, 1] });
  };

  // Buttons and arrow keys fling the top card the same way a swipe does.
  useEffect(() => {
    register(t.id, fling);
    return () => register(t.id, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.id]);

  return (
    <motion.div
      className="absolute inset-0 touch-none select-none"
      style={{ x, y, rotate, zIndex: active ? 2 : 1 }}
      drag={active}
      dragElastic={0.9}
      dragConstraints={{ left: 0, right: 0, top: 0, bottom: 0 }}
      dragSnapToOrigin
      initial={active ? false : { scale: 0.94, y: 16, opacity: 0.6 }}
      animate={active ? { scale: 1, opacity: 1 } : { scale: 0.94, y: 16, opacity: 0.6 }}
      transition={{ type: 'spring', stiffness: 300, damping: 30 }}
      onDragEnd={(_, info) => {
        if (!active) return;
        if (info.offset.x > 120 || info.velocity.x > 650) void fling('love').then(() => onDecide('love'));
        else if (info.offset.x < -120 || info.velocity.x < -650) void fling('skip').then(() => onDecide('skip'));
        else if (info.offset.y < -130 || info.velocity.y < -700) void fling('get').then(() => onDecide('get'));
      }}
    >
      <div className="relative h-full w-full overflow-hidden rounded-[1.75rem] bg-surface shadow-[0_30px_80px_-30px_rgba(0,0,0,0.75)] ring-1 ring-white/10">
        <Artwork image={t.album?.cover} size={750} eager={active} className="absolute inset-0 h-full w-full rounded-none" />
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-5 pt-24 pb-5 text-white">
          {card.reason && <p className="mb-1 text-sm font-semibold text-[#9ff3df]">{reasonText(card.reason)}</p>}
          <p className="line-clamp-2 font-display text-[1.75rem] font-[740] leading-[1.05]">{t.version ? `${t.title} (${t.version})` : t.title}</p>
          <p className="mt-1 line-clamp-1 text-lg text-white/80">{artistNames(t.artists)}</p>
        </div>
        {active && (
          <>
            <motion.div style={{ opacity: love }} className="absolute top-6 left-5 flex items-center gap-2 rounded-full bg-coral px-4 py-2 font-display text-xl font-[760] text-coral-ink shadow-lg">
              <Heart className="h-5 w-5" fill="currentColor" /> Love
            </motion.div>
            <motion.div style={{ opacity: skip }} className="absolute top-6 right-5 flex items-center gap-2 rounded-full bg-white/90 px-4 py-2 font-display text-xl font-[760] text-black shadow-lg">
              <X className="h-5 w-5" strokeWidth={3} /> Skip
            </motion.div>
            <motion.div style={{ opacity: up }} className="absolute top-6 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-glass px-4 py-2 font-display text-xl font-[760] text-glass-ink shadow-lg">
              <ArrowUp className="h-5 w-5" strokeWidth={3} /> Get it
            </motion.div>
          </>
        )}
      </div>
    </motion.div>
  );
}

function Hearts({ burst }: { burst: number }) {
  return (
    <AnimatePresence>
      {burst > 0 && (
        <motion.div key={burst} className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center" initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ delay: 0.5, duration: 0.4 }}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <motion.span
              key={i}
              className="absolute text-coral"
              initial={{ scale: 0.4, x: 0, y: 0, opacity: 1 }}
              animate={{ scale: 1.2, x: Math.cos((i / 6) * Math.PI * 2) * 90, y: Math.sin((i / 6) * Math.PI * 2) * 90 - 20, opacity: 0 }}
              transition={{ duration: 0.8, ease: 'easeOut' }}
            >
              <Heart className="h-7 w-7" fill="currentColor" />
            </motion.span>
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Discover({ me }: { me: Me }) {
  const [params, setParams] = useSearchParams();
  const source = params.get('source') ?? 'foryou';
  const [cards, setCards] = useState<DeckCard[]>([]);
  const [cursor, setCursor] = useState<string | null>('0');
  const [title, setTitle] = useState('For you');
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [burst, setBurst] = useState(0);
  const [hint, setHint] = useState(() => !load('deck-hint-seen', false));
  const started = useRef(false);
  const flingers = useRef(new Map<string, (v: Verdict) => Promise<void>>());
  const register = useCallback((id: string, fn: ((v: Verdict) => Promise<void>) | null) => {
    if (fn) flingers.current.set(id, fn);
    else flingers.current.delete(id);
  }, []);
  const fb = useFeedback();
  const create = useCreateRequest();
  const play = usePlayer((s) => s.play);
  const toggle = usePlayer((s) => s.toggle);
  const current = usePlayer((s) => s.current);
  const isPlaying = usePlayer((s) => s.isPlaying);
  const position = usePlayer((s) => s.position);
  const saved = useSaved();
  const top = cards[0];
  const startAt = (t: Track) => (me.prefs.skipIntro ? goodPart(t) : 0);

  const fetchPage = useCallback(
    async (src: string, cur: string) => {
      setLoading(true);
      try {
        const page = await get<DeckPage>(`/api/deck?source=${encodeURIComponent(src)}&cursor=${cur}`);
        setTitle(page.title);
        setCards((c) => {
          const seen = new Set(c.map((x) => x.track.id));
          return [...c, ...page.cards.filter((x) => !seen.has(x.track.id))];
        });
        setCursor(page.cursor);
        setFailed(null);
      } catch (err) {
        setFailed(err instanceof Error ? err.message : 'Couldn’t load songs.');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    setCards([]);
    setCursor('0');
    started.current = false;
    void fetchPage(source, '0');
  }, [source, fetchPage]);

  useEffect(() => {
    if (!loading && cursor && cards.length > 0 && cards.length <= 3) void fetchPage(source, cursor);
  }, [cards.length, cursor, loading, source, fetchPage]);

  const decide = useCallback(
    (v: Verdict) => {
      const card = cards[0];
      if (!card) return;
      const rest = cards.slice(1);
      setCards(rest);
      if (hint) {
        setHint(false);
        save('deck-hint-seen', true);
      }
      if (v === 'skip') fb.mutate({ trackId: card.track.id, verdict: 'skip', source: 'deck' });
      else {
        setBurst((b) => b + 1);
        fb.mutate({ trackId: card.track.id, verdict: 'love', source: 'deck' });
        if (v === 'get') create.mutate({ kind: 'track', id: card.track.id, source: 'deck' });
        else if (me.prefs.downloadOnLove) toast.love(`Loved — getting ${card.track.title}`);
      }
      const next = rest[0];
      if (next && started.current) play(next.track, { queue: [next.track], context: title, startAt: startAt(next.track) });
      else if (!next) usePlayer.getState().pause();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cards, hint, title, me.prefs.downloadOnLove, me.prefs.skipIntro],
  );

  const flingTop = (v: Verdict) => {
    const c = cards[0];
    if (!c) return;
    const fling = flingers.current.get(c.track.id);
    if (fling) void fling(v).then(() => decide(v));
    else decide(v);
  };

  const playPause = () => {
    if (!top) return;
    if (current?.id !== top.track.id) {
      started.current = true;
      play(top.track, { queue: [top.track], context: title, startAt: startAt(top.track) });
    } else toggle();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'ArrowRight') flingTop('love');
      else if (e.key === 'ArrowLeft') flingTop('skip');
      else if (e.key === 'ArrowUp') flingTop('get');
      else if (e.key === ' ') {
        e.preventDefault();
        playPause();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const color = tame(top?.track.album?.color);
  const playingTop = !!top && current?.id === top.track.id && isPlaying;
  const pct = top && current?.id === top.track.id && top.track.duration ? Math.min(100, (position / top.track.duration) * 100) : 0;

  const sources = useMemo(() => {
    const list = [
      { value: 'foryou', label: 'For you', note: 'Picked from what you play and love' },
      { value: 'new', label: 'New releases', note: 'Fresh music from artists you know' },
    ];
    for (const t of (saved.data ?? []).slice(0, 4)) list.push({ value: `radio:track:${t.id}`, label: `More like “${t.title}”`, note: artistNames(t.artists) });
    return list;
  }, [saved.data]);

  return (
    <div className="relative -mx-4 min-h-[calc(100dvh-5rem)] overflow-hidden px-4 transition-[background] duration-700 sm:-mx-8 sm:px-8 lg:min-h-dvh" style={{ background: `radial-gradient(90% 60% at 50% 18%, color-mix(in oklab, ${color} 55%, transparent), transparent 70%), var(--bg)` }}>
      <div className="safe-top mx-auto flex max-w-md flex-col items-stretch pb-6 lg:pt-8">
        <div className="flex items-center justify-between">
          <button type="button" onClick={() => setPicker(true)} className="inline-flex items-center gap-1.5 rounded-full py-2 pr-2 font-display text-[1.6rem] font-[760] tracking-[-0.02em]">
            {title}
            <ChevronDown className="h-5 w-5 text-ink-2" />
          </button>
          <span className="text-sm text-ink-3 numeric">{cards.length ? `${cards.length}${cursor ? '+' : ''} to go` : ''}</span>
        </div>

        <div className="relative mx-auto mt-3 aspect-[4/5] w-full" style={{ maxWidth: "max(16rem, calc((100dvh - 27rem) * 0.8))" }}>
          {cards.slice(0, 2).reverse().map((c) => (
            <SwipeCard key={c.track.id} card={c} active={c === top} onDecide={decide} register={register} />
          ))}
          {!top && !loading && (
            <div className="absolute inset-0 flex items-center justify-center rounded-[1.75rem] bg-surface/60">
              {failed ? (
                <Empty title="Couldn’t load songs" action={<Button onClick={() => void fetchPage(source, '0')}>Try again</Button>}>
                  {failed}
                </Empty>
              ) : (
                <Empty title="That’s everything for now" action={<Button variant="primary" onClick={() => setPicker(true)}>Try another mix</Button>}>
                  Come back tomorrow for a fresh batch, or pick something else to swipe through.
                </Empty>
              )}
            </div>
          )}
          {!top && loading && <div className="skeleton absolute inset-0 rounded-[1.75rem]" />}
          {top && current?.id !== top.track.id && (
            <button
              type="button"
              onClick={playPause}
              className="absolute inset-0 z-[3] flex items-center justify-center rounded-[1.75rem]"
              aria-label="Start listening"
            >
              <span className="flex h-20 w-20 items-center justify-center rounded-full bg-glass text-glass-ink shadow-xl">
                <Play className="h-9 w-9 translate-x-[2px]" fill="currentColor" strokeWidth={0} />
              </span>
            </button>
          )}
          <Hearts burst={burst} />
        </div>

        <div className="mt-4 h-1 overflow-hidden rounded-full bg-ink/10">
          <div className="h-full rounded-full bg-glass transition-[width] duration-300 ease-linear" style={{ width: `${pct}%` }} />
        </div>

        <div className="mt-5 flex items-center justify-center gap-5">
          <button type="button" onClick={() => flingTop('skip')} disabled={!top} aria-label="Skip" className="flex h-16 w-16 items-center justify-center rounded-full bg-surface text-ink ring-1 ring-line-strong transition active:scale-90 disabled:opacity-40">
            <X className="h-7 w-7" strokeWidth={2.6} />
          </button>
          <button type="button" onClick={playPause} disabled={!top} aria-label={playingTop ? 'Pause' : 'Play'} className="flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-full bg-ink text-bg transition active:scale-90 disabled:opacity-40">
            {playingTop ? <Pause className="h-8 w-8" fill="currentColor" strokeWidth={0} /> : <Play className="h-8 w-8 translate-x-[2px]" fill="currentColor" strokeWidth={0} />}
          </button>
          <button type="button" onClick={() => flingTop('love')} disabled={!top} aria-label="Love" className="flex h-16 w-16 items-center justify-center rounded-full bg-coral text-coral-ink transition active:scale-90 disabled:opacity-40">
            <Heart className="h-7 w-7" fill="currentColor" strokeWidth={0} />
          </button>
        </div>
        <div className="mt-4 flex items-center justify-center gap-3">
          {top && <GetButton kind="track" id={top.track.id} lib={top.track.lib} req={top.track.req} label="Get this song" source="deck" />}
          {top?.track.album && (
            <Link to={`/album/${top.track.album.id}`} className="inline-flex h-12 items-center rounded-full px-4 font-semibold text-ink-2 hover:text-ink">
              See the album
            </Link>
          )}
        </div>
        {hint && top && (
          <p className="mt-5 text-center text-sm text-ink-2">Swipe right to love it, left to skip, up to get it.</p>
        )}
      </div>

      <Sheet open={picker} onClose={() => setPicker(false)} title="What should we swipe through?">
        <div className="grid gap-1">
          {sources.map((s) => (
            <button
              key={s.value}
              type="button"
              onClick={() => {
                setPicker(false);
                setParams(s.value === 'foryou' ? {} : { source: s.value });
              }}
              className={`rounded-2xl px-4 py-3 text-left transition hover:bg-surface-2 ${s.value === source ? 'bg-surface-2' : ''}`}
            >
              <span className="block font-semibold">{s.label}</span>
              <span className="block text-sm text-ink-2">{s.note}</span>
            </button>
          ))}
        </div>
      </Sheet>
    </div>
  );
}
