import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Airplay, Cast, Check, RadioReceiver, RefreshCw, Smartphone, Speaker, Square, Tv, Volume1, Volume2 } from 'lucide-react';
import type { CastDevice } from '@tidepool/shared';
import { castToSpeaker, loadGoogleCast, pickChromecast, stopCasting, useCastDevices, useGoogleCast } from '../lib/cast';
import { showAirPlayPicker, usePlayer } from '../state/player';
import { useMe } from '../lib/hooks';
import { errorMessage, post } from '../lib/api';
import { toast } from '../state/toast';
import { IconButton, Sheet, Spinner } from './ui';
import { DevicesSection } from './Connect';

/** The "play on" button: lit while the music plays somewhere else. */
export function CastButton({ className = '', size = 'h-[1.1rem] w-[1.1rem]' }: { className?: string; size?: string }) {
  const target = usePlayer((s) => s.castTarget);
  const airplay = usePlayer((s) => s.airplayOn);
  const [open, setOpen] = useState(false);
  useEffect(() => loadGoogleCast(), []);
  const on = !!target || airplay;
  return (
    <>
      <IconButton label={target ? `Playing on ${target.name}` : 'Play on a speaker'} aria-pressed={on} onClick={() => setOpen(true)} className={`${on ? 'text-glass' : ''} ${className}`}>
        <Cast className={size} />
      </IconButton>
      <CastSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function Row({ icon, title, sub, on, busy, onClick, disabled }: { icon: React.ReactNode; title: string; sub?: string; on?: boolean; busy?: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition hover:bg-surface-2 disabled:opacity-50 ${on ? 'bg-surface-2' : ''}`}
    >
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${on ? 'bg-glass text-glass-ink' : 'bg-surface-2 text-ink-2'}`}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className={`line-clamp-1 font-semibold ${on ? 'text-glass' : ''}`}>{title}</span>
        {sub && <span className="line-clamp-1 text-sm text-ink-2">{sub}</span>}
      </span>
      {busy ? <Spinner /> : on ? <Check className="h-5 w-5 text-glass" /> : null}
    </button>
  );
}

/** The icon for a speaker Tidepool plays to: receiver, TV or speaker. */
export function SpeakerIcon({ icon, className = 'h-5 w-5' }: { icon: CastDevice['icon'] | undefined; className?: string }) {
  if (icon === 'receiver') return <RadioReceiver className={className} />;
  if (icon === 'tv') return <Tv className={className} />;
  return <Speaker className={className} />;
}

/**
 * While the music plays on a speaker: where, its volume, and a clear way to stop.
 * Shown in the Play on sheet and in the full-screen player.
 */
export function NowCasting({ tone = 'default', onStopped }: { tone?: 'default' | 'white'; onStopped?: () => void }) {
  const target = usePlayer((s) => s.castTarget);
  const volume = usePlayer((s) => s.volume);
  const setVolume = usePlayer((s) => s.setVolume);
  const devices = useCastDevices(!!target && target.kind === 'upnp');
  if (!target) return null;
  const device = target.kind === 'upnp' ? devices.data?.find((d) => d.id === target.id) : undefined;
  const white = tone === 'white';
  const hasVolume = target.kind !== 'upnp' || device?.hasVolume !== false;
  const icon = target.kind === 'chromecast' ? <Cast className="h-5 w-5" /> : <SpeakerIcon icon={device?.icon} />;
  return (
    <div className={`rounded-2xl p-3 ${white ? 'bg-white/12' : 'bg-surface-2/70'}`}>
      <div className="flex items-center gap-3">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${white ? 'bg-white/20 text-white' : 'bg-glass text-glass-ink'}`}>{icon}</span>
        <span className="min-w-0 flex-1">
          <span className={`block text-xs font-bold tracking-[0.1em] uppercase ${white ? 'text-white/65' : 'text-ink-3'}`}>Playing on</span>
          <span className="line-clamp-1 font-semibold">{target.name}</span>
        </span>
        <button
          type="button"
          onClick={() => {
            stopCasting();
            toast.info(device?.canPowerOff && device.powerOff !== 'never' ? `Stopped. ${target.name} will switch off.` : `Stopped playing on ${target.name}.`);
            onStopped?.();
          }}
          className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-bold ${white ? 'bg-white text-black hover:bg-white/90' : 'bg-coral text-coral-ink hover:opacity-90'}`}
        >
          <Square className="h-3.5 w-3.5" fill="currentColor" /> Stop
        </button>
      </div>
      {hasVolume && (
        <div className="mt-3 flex items-center gap-2">
          <Volume1 className={`h-4 w-4 shrink-0 ${white ? 'text-white/70' : 'text-ink-3'}`} />
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(volume * 100)}
            onChange={(e) => setVolume(Number(e.target.value) / 100)}
            aria-label={`Volume on ${target.name}`}
            className={`slider h-4 w-full ${white ? 'text-white' : 'text-ink'}`}
            style={{ ['--pct' as string]: `${volume * 100}%` }}
          />
          <Volume2 className={`h-4 w-4 shrink-0 ${white ? 'text-white/70' : 'text-ink-3'}`} />
        </div>
      )}
    </div>
  );
}

export function CastSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const target = usePlayer((s) => s.castTarget);
  const airplayAvailable = usePlayer((s) => s.airplayAvailable);
  const airplayOn = usePlayer((s) => s.airplayOn);
  const devices = useCastDevices(open);
  const gc = useGoogleCast();
  const me = useMe().data;
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);

  const scan = async () => {
    setScanning(true);
    try {
      qc.setQueryData(['cast', 'devices'], await post<CastDevice[]>('/api/cast/scan', {}));
    } catch {
      /* keep the list we have */
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void devices.refetch();
    // Look for new speakers each time the list opens (a few seconds, in the background).
    void scan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pickSpeaker = async (id: string) => {
    const d = devices.data?.find((x) => x.id === id);
    if (!d) return;
    if (target?.id === id) return onClose();
    setBusy(id);
    try {
      await castToSpeaker(d);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const sub = (d: CastDevice) => {
    if (d.busy && !d.busy.mine) return `In use by ${d.busy.username}`;
    if (busy === d.id && d.canPowerOff) return 'Switching on…';
    return [d.manufacturer, d.model].filter(Boolean).join(' ') || 'Speaker';
  };

  const list = devices.data ?? [];
  const castOk = gc === 'available' || gc === 'connected';
  const nothing = !list.length && !castOk && !(airplayAvailable && !target);
  return (
    <Sheet open={open} onClose={onClose} title="Play on">
      {target && (
        <div className="mb-3">
          <NowCasting onStopped={onClose} />
        </div>
      )}
      <div className="grid gap-1">
        <Row
          icon={<Smartphone className="h-5 w-5" />}
          title="This device"
          sub={airplayOn ? 'Through AirPlay' : !target ? 'Playing here' : undefined}
          on={!target}
          onClick={() => {
            if (target) stopCasting();
            onClose();
          }}
        />
      </div>

      <DevicesSection onDone={onClose} />

      <div className="mt-4 flex items-center justify-between px-3">
        <h3 className="text-xs font-bold tracking-[0.1em] text-ink-3 uppercase">Speakers and TVs</h3>
        <button type="button" onClick={() => void scan()} disabled={scanning} className="flex items-center gap-1.5 text-xs font-semibold text-ink-3 hover:text-glass disabled:opacity-70">
          <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} /> {scanning ? 'Looking…' : 'Look again'}
        </button>
      </div>
      <div className="mt-1 grid gap-1">
        {list.map((d) => (
          <Row
            key={d.id}
            icon={<SpeakerIcon icon={d.icon} />}
            title={d.name}
            sub={sub(d)}
            on={target?.kind === 'upnp' && target.id === d.id}
            busy={busy === d.id}
            disabled={!!busy}
            onClick={() => void pickSpeaker(d.id)}
          />
        ))}
        {castOk && (
          <Row
            icon={<Cast className="h-5 w-5" />}
            title={target?.kind === 'chromecast' ? target.name : 'Google Cast'}
            sub={target?.kind === 'chromecast' ? 'Chromecast' : 'Chromecast, Nest and Cast speakers'}
            on={target?.kind === 'chromecast'}
            onClick={() => {
              onClose();
              void pickChromecast();
            }}
          />
        )}
        {airplayAvailable && !target && (
          <Row
            icon={<Airplay className="h-5 w-5" />}
            title="AirPlay"
            sub="Apple TV, HomePod and AirPlay receivers"
            on={airplayOn}
            onClick={() => {
              onClose();
              showAirPlayPicker();
            }}
          />
        )}
        {devices.isLoading && <Spinner className="mx-auto my-4" />}
      </div>

      {nothing && !devices.isLoading && (
        <p className="mt-2 px-3 text-sm text-ink-3">
          {scanning ? 'Looking for speakers on your network…' : 'No speakers found yet. Make sure they are on and on the same network as Tidepool.'}{' '}
          {me?.isAdmin && !scanning && (
            <Link to="/admin?tab=speakers" onClick={onClose} className="font-semibold text-glass hover:underline">
              Add one by its address
            </Link>
          )}
        </p>
      )}
    </Sheet>
  );
}

/** One line that says where the music is playing, for the mini player and the full player. */
export function useCastLine(): string | null {
  const target = usePlayer((s) => s.castTarget);
  const airplay = usePlayer((s) => s.airplayOn);
  if (target) return `Playing on ${target.name}`;
  if (airplay) return 'Playing on AirPlay';
  return null;
}
