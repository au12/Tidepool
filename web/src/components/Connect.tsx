import { useEffect, useMemo, useState } from 'react';
import { Laptop, Monitor, Pause, Play, Smartphone, SkipBack, SkipForward, X } from 'lucide-react';
import type { ConnectDevice } from '@tidepool/shared';
import { command, deviceId, fromSubsonic, livePosition, transfer, useConnect } from '../lib/connect';
import { errorMessage } from '../lib/api';
import { duration } from '../lib/format';
import { primeAudio, usePlayer } from '../state/player';
import { toast } from '../state/toast';
import { Artwork } from './Artwork';
import { Button, IconButton } from './ui';

function KindIcon({ d, className = 'h-5 w-5' }: { d: ConnectDevice; className?: string }) {
  if (d.kind === 'ios' || d.kind === 'android') return <Smartphone className={className} />;
  if (d.kind === 'mac') return <Laptop className={className} />;
  return <Monitor className={className} />;
}

/** Ticks once a second so live positions move. */
function useTick(on: boolean): void {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [on]);
}

/** One of your other players: what it's playing, with controls and hand-off. */
export function DeviceCard({ d, onDone }: { d: ConnectDevice; onDone?: () => void }) {
  const s = d.state;
  const song = s?.song ? fromSubsonic(s.song) : null;
  const here = usePlayer((st) => !!st.current);
  const [busy, setBusy] = useState(false);
  useTick(!!s?.playing);
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) toast.success(done);
      onDone?.();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const pos = livePosition(d);
  return (
    <div className="rounded-2xl bg-surface-2/60 p-3">
      <div className="flex items-center gap-3">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${s?.playing ? 'bg-glass text-glass-ink' : 'bg-surface text-ink-2'}`}>
          <KindIcon d={d} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-1 font-semibold">{d.name}</span>
          <span className="line-clamp-1 text-sm text-ink-2">{song ? `${s?.playing ? 'Playing' : 'Paused'} · ${song.title}` : d.online ? 'Nothing playing' : 'Offline'}</span>
        </span>
      </div>
      {song && (
        <>
          <div className="mt-3 flex items-center gap-3">
            <Artwork image={song.album?.cover} size={96} className="h-12 w-12 shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1">
              <p className="line-clamp-1 text-sm font-semibold">{song.title}</p>
              <p className="line-clamp-1 text-sm text-ink-2">{song.artists.map((a) => a.name).join(', ')}</p>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-line">
                <div className="h-full bg-glass" style={{ width: `${s?.durationMs ? Math.min(100, (pos * 100000) / s.durationMs) : 0}%` }} />
              </div>
              <p className="mt-0.5 text-xs text-ink-3 numeric">
                {duration(pos)} / {duration((s?.durationMs ?? 0) / 1000)}
              </p>
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="flex items-center">
              <IconButton label={`Previous on ${d.name}`} onClick={() => void command(d.id, { action: 'previous' })} className="h-9 w-9">
                <SkipBack className="h-4 w-4" fill="currentColor" />
              </IconButton>
              <IconButton label={s?.playing ? `Pause ${d.name}` : `Play on ${d.name}`} onClick={() => void command(d.id, { action: s?.playing ? 'pause' : 'play' })} className="h-10 w-10 text-ink">
                {s?.playing ? <Pause className="h-5 w-5" fill="currentColor" /> : <Play className="h-5 w-5" fill="currentColor" />}
              </IconButton>
              <IconButton label={`Next on ${d.name}`} onClick={() => void command(d.id, { action: 'next' })} className="h-9 w-9">
                <SkipForward className="h-4 w-4" fill="currentColor" />
              </IconButton>
              <input
                type="range"
                min={0}
                max={100}
                defaultValue={Math.round((s?.volume ?? 1) * 100)}
                onChange={(e) => void command(d.id, { action: 'volume', volume: Number(e.target.value) / 100 })}
                aria-label={`Volume on ${d.name}`}
                className="slider ml-2 h-4 w-24 text-ink"
              />
            </div>
            <Button size="sm" variant="primary" loading={busy} onClick={() => {
                primeAudio();
                void run(() => transfer(d.id, deviceId), 'Playing here now');
              }}>
              Play here
            </Button>
          </div>
        </>
      )}
      {here && d.online && (
        <button type="button" disabled={busy} onClick={() => void run(() => transfer(deviceId, d.id), `Moved to ${d.name}`)} className="mt-2 text-sm font-semibold text-glass hover:underline disabled:opacity-50">
          Move what’s playing here to {d.name}
        </button>
      )}
    </div>
  );
}

/** "Your devices" inside the Play on sheet. */
export function DevicesSection({ onDone }: { onDone?: () => void }) {
  // Select the array itself: a filtered copy is a new value every render, which loops in zustand 5.
  const devices = useConnect((s) => s.devices);
  const others = useMemo(() => devices.filter((d) => d.id !== deviceId && d.online), [devices]);
  if (!others.length) return null;
  return (
    <div className="mt-4">
      <p className="mb-2 px-1 text-xs font-bold tracking-[0.08em] text-ink-3 uppercase">Your other devices</p>
      <div className="grid gap-2">
        {others.map((d) => (
          <DeviceCard key={d.id} d={d} onDone={onDone} />
        ))}
      </div>
    </div>
  );
}

/** A small note when another of your devices is playing and this one isn't. */
export function ConnectBanner() {
  const here = usePlayer((s) => s.isPlaying || !!s.castTarget);
  const playing = useConnect((s) => s.devices.find((d) => d.id !== deviceId && d.state?.playing && d.state.song));
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (here || !playing?.state?.song) return null;
  const key = `${playing.id}:${playing.state.song.id}`;
  if (dismissed === key) return null;
  const song = fromSubsonic(playing.state.song);
  return (
    <div className="fixed inset-x-3 bottom-[calc(9.5rem+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-surface p-2 pr-1 shadow-[0_16px_40px_-16px_rgba(0,0,0,0.6)] ring-1 ring-line-strong lg:right-6 lg:bottom-[6.5rem] lg:left-auto lg:mx-0 lg:w-[24rem]">
      <Artwork image={song.album?.cover} size={80} className="h-10 w-10 shrink-0 rounded-lg" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-1 text-xs font-semibold text-glass">Playing on {playing.name}</span>
        <span className="line-clamp-1 text-sm font-semibold">{song.title}</span>
      </span>
      <Button
        size="sm"
        variant="primary"
        loading={busy}
        onClick={async () => {
          primeAudio();
          setBusy(true);
          try {
            await transfer(playing.id, deviceId);
          } catch (err) {
            toast.error(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        Play here
      </Button>
      <IconButton label="Hide" onClick={() => setDismissed(key)} className="h-8 w-8">
        <X className="h-4 w-4" />
      </IconButton>
    </div>
  );
}
