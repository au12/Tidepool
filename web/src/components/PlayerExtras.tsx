import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Track } from '@tidepool/shared';
import { currentStreamQuality, isRadio, replayGainMode, setWarnOnReplace, usePlayer } from '../state/player';
import { get } from '../lib/api';
import { qualityLabel } from '../lib/subsonic';
import { Button, Sheet } from './ui';

/* ------------------------------------------------------------------ audio quality */

function describe(t: Track): [string, ReactNode][] {
  const m = t.nd;
  if (!m) return [];
  const lossless = /flac|alac|wav|aiff|ape|wv/i.test(m.suffix ?? '');
  const q = currentStreamQuality();
  const streaming = q === 'original' ? `The original file${lossless ? ', lossless' : ''}` : `Converted to MP3 at ${q} kbps${lossless ? ' (the file is lossless)' : ''}`;
  const rg = replayGainMode();
  const gain = rg === 'off' ? null : rg === 'album' ? (m.albumGain ?? m.trackGain) : (m.trackGain ?? m.albumGain);
  return [
    ['File', m.suffix ? m.suffix.toUpperCase() : null],
    ['Bit depth', m.bitDepth ? `${m.bitDepth}-bit` : null],
    ['Sample rate', m.samplingRate ? `${(m.samplingRate / 1000).toFixed(m.samplingRate % 1000 ? 1 : 0)} kHz` : null],
    ['Bitrate', m.bitRate ? `${m.bitRate} kbps` : null],
    ['Playing as', streaming],
    ['Volume leveling', rg === 'off' ? 'Off' : gain !== undefined && gain !== null ? `${rg === 'album' ? 'Album' : 'Track'} gain ${gain > 0 ? '+' : ''}${gain.toFixed(1)} dB` : 'No ReplayGain tags in this file'],
  ];
}

/** The format badge; tap it for the details of what's playing. */
export function QualityChip({ track, className = '' }: { track: Track; className?: string }) {
  const [open, setOpen] = useState(false);
  const label = qualityLabel(track);
  if (!label) return null;
  const rows = describe(track).filter(([, v]) => v !== null && v !== undefined);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`font-bold hover:underline ${className}`} aria-label={`Audio quality: ${label}`}>
        {label}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Audio quality">
        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2.5 text-[0.95rem]">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-ink-3">{k}</dt>
              <dd className="text-ink">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-ink-3">Change the streaming quality in Settings → Playback.</p>
      </Sheet>
    </>
  );
}

/* ------------------------------------------------------------------ internet radio */

/** What a station is playing now (from its stream's metadata), refreshed every 20 seconds. */
export function useRadioNow(t: Track | null): string | null {
  const id = t && isRadio(t) ? t.id.slice(6) : null;
  const q = useQuery({
    queryKey: ['radio', 'now', id],
    queryFn: () => get<{ title: string | null }>(`/api/radio/${encodeURIComponent(id!)}/now`),
    enabled: !!id,
    refetchInterval: 20_000,
  });
  return id ? (q.data?.title ?? null) : null;
}

/* ------------------------------------------------------------------ replacing the queue */

/** "Replace your queue?" when a hand-built queue is about to be swapped for an album or playlist. */
export function ReplaceQueueSheet() {
  const pending = usePlayer((s) => s.pendingReplace);
  const upcoming = usePlayer((s) => s.queue.length - s.index - 1);
  const [remember, setRemember] = useState(false);
  useEffect(() => {
    if (pending) setRemember(false);
  }, [pending]);
  const close = () => usePlayer.setState({ pendingReplace: null });
  if (!pending) return null;
  const n = pending.tracks.length;
  return (
    <Sheet open onClose={close} title="Replace your queue?">
      <p className="text-ink-2">
        You have {upcoming} songs lined up. Playing this {n === 1 ? 'song' : `list of ${n} songs`} replaces them.
      </p>
      <label className="mt-4 flex items-center gap-2 text-sm text-ink-2">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 accent-[var(--color-glass)]" />
        Don’t ask again
      </label>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button
          onClick={() => {
            if (remember) setWarnOnReplace(false);
            usePlayer.getState().addToQueue(pending.tracks);
            close();
          }}
        >
          Add to the queue
        </Button>
        <Button
          variant="primary"
          onClick={() => {
            if (remember) setWarnOnReplace(false);
            usePlayer.getState().playList(pending.tracks, { ...pending.opts, force: true });
          }}
        >
          Replace
        </Button>
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ swipe the art to skip */

/** Wraps the big album art: swipe left for the next song, right for the previous one. */
export function SwipeToSkip({ children, className = '' }: { children: ReactNode; className?: string }) {
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState<0 | 1 | -1>(0);
  const reset = () => {
    start.current = null;
    setDx(0);
  };
  return (
    <div
      className={`touch-pan-y select-none ${className}`}
      style={{ transform: `translateX(${leaving ? leaving * -40 : dx}px)`, opacity: leaving ? 0.4 : 1 - Math.min(Math.abs(dx) / 600, 0.3), transition: start.current ? 'none' : 'transform 220ms ease, opacity 220ms ease' }}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse') return;
        start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s || s.id !== e.pointerId) return;
        const x = e.clientX - s.x;
        const y = e.clientY - s.y;
        if (Math.abs(x) > Math.abs(y) * 1.4) setDx(x);
      }}
      onPointerUp={(e) => {
        const s = start.current;
        if (!s) return;
        const x = e.clientX - s.x;
        const y = e.clientY - s.y;
        reset();
        if (Math.abs(x) < 70 || Math.abs(x) < Math.abs(y) * 1.4) return;
        const p = usePlayer.getState();
        const dir = x < 0 ? 1 : -1;
        setLeaving(dir as 1 | -1);
        setTimeout(() => setLeaving(0), 220);
        if (dir === 1) p.next();
        else p.prev();
      }}
      onPointerCancel={reset}
    >
      {children}
    </div>
  );
}
