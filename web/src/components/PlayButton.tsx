import { useState, type MouseEvent } from 'react';
import { Pause, Play } from 'lucide-react';
import type { Track } from '@tidepool/shared';
import { useIsCurrent, usePlayer } from '../state/player';

const SIZES = { sm: 'h-9 w-9', md: 'h-12 w-12', lg: 'h-16 w-16', xl: 'h-[4.5rem] w-[4.5rem]' } as const;
const ICON = { sm: 'h-4 w-4', md: 'h-5 w-5', lg: 'h-7 w-7', xl: 'h-8 w-8' } as const;

interface Props {
  track: Track | null | undefined;
  queue?: Track[];
  context?: string;
  size?: keyof typeof SIZES;
  tone?: 'glass' | 'quiet';
  startAt?: number;
  className?: string;
  label?: string;
}

/** Play/pause with the Tidepool ripple: rings spread out from the button when a song starts. */
export function PlayButton({ track, queue, context, size = 'md', tone = 'glass', startAt, className = '', label }: Props) {
  const { current, playing } = useIsCurrent(track?.id ?? '');
  const toggle = usePlayer((s) => s.toggle);
  const loading = usePlayer((s) => current && s.isLoading);
  const [rings, setRings] = useState<number[]>([]);

  const onClick = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!track) return;
    if (!playing) {
      const id = Date.now();
      setRings((r) => [...r, id]);
      setTimeout(() => setRings((r) => r.filter((x) => x !== id)), 950);
    }
    toggle(track, { queue, context, startAt });
  };

  const toneCls = tone === 'glass' ? 'bg-glass text-glass-ink' : 'bg-surface-2/90 text-ink backdrop-blur';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!track || !track.streamable}
      aria-label={label ?? (playing ? 'Pause' : 'Play')}
      className={`${/\babsolute\b/.test(className) ? '' : 'relative'} inline-flex shrink-0 items-center justify-center rounded-full transition-transform active:scale-90 disabled:opacity-40 ${SIZES[size]} ${toneCls} ${className}`}
    >
      {rings.map((id) => (
        <span key={id} className="ripple-ring" />
      ))}
      {playing ? (
        <Pause className={ICON[size]} fill="currentColor" strokeWidth={0} />
      ) : (
        <Play className={`${ICON[size]} translate-x-[1px]`} fill="currentColor" strokeWidth={0} />
      )}
      {loading && <span className="absolute inset-[-3px] animate-spin rounded-full border-2 border-transparent border-t-current opacity-60" />}
    </button>
  );
}

/** Three tiny bars that move while something is playing. */
export function Equalizer({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex h-3.5 items-end gap-[2px] ${className}`} aria-hidden="true">
      {[0, 180, 360].map((d) => (
        <span key={d} className="eq-bar block h-full w-[3px] rounded-full bg-glass" style={{ animationDelay: `${d}ms` }} />
      ))}
    </span>
  );
}
