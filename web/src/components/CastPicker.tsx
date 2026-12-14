import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Airplay, Cast, Check, MonitorSpeaker, Smartphone, Speaker } from 'lucide-react';
import { castToSpeaker, loadGoogleCast, pickChromecast, stopCasting, useCastDevices, useGoogleCast } from '../lib/cast';
import { showAirPlayPicker, usePlayer } from '../state/player';
import { useMe } from '../lib/hooks';
import { errorMessage } from '../lib/api';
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

export function CastSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const target = usePlayer((s) => s.castTarget);
  const airplayAvailable = usePlayer((s) => s.airplayAvailable);
  const airplayOn = usePlayer((s) => s.airplayOn);
  const volume = usePlayer((s) => s.volume);
  const setVolume = usePlayer((s) => s.setVolume);
  const devices = useCastDevices(open);
  const gc = useGoogleCast();
  const me = useMe().data;
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (open) void devices.refetch();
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

  const list = devices.data ?? [];
  return (
    <Sheet open={open} onClose={onClose} title="Play on">
      <div className="grid gap-1">
        <Row
          icon={<Smartphone className="h-5 w-5" />}
          title="This device"
          sub={airplayOn ? 'Through AirPlay' : undefined}
          on={!target}
          onClick={() => {
            if (target) stopCasting();
            onClose();
          }}
        />
        {list.map((d) => (
          <Row
            key={d.id}
            icon={<Speaker className="h-5 w-5" />}
            title={d.name}
            sub={d.busy && !d.busy.mine ? `In use by ${d.busy.username}` : [d.manufacturer, d.model].filter(Boolean).join(' ') || 'Speaker'}
            on={target?.kind === 'upnp' && target.id === d.id}
            busy={busy === d.id}
            disabled={!!busy}
            onClick={() => void pickSpeaker(d.id)}
          />
        ))}
        {(gc === 'available' || gc === 'connected') && (
          <Row
            icon={<MonitorSpeaker className="h-5 w-5" />}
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

      {target && (
        <div className="mt-4 rounded-2xl bg-surface-2/60 p-3">
          <p className="text-sm font-semibold text-ink-2">Volume on {target.name}</p>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(volume * 100)}
            onChange={(e) => setVolume(Number(e.target.value) / 100)}
            aria-label={`Volume on ${target.name}`}
            className="slider mt-2 h-4 w-full text-ink"
            style={{ ['--pct' as string]: `${volume * 100}%` }}
          />
        </div>
      )}

      <DevicesSection onDone={onClose} />

      {!list.length && !devices.isLoading && (
        <p className="mt-3 text-sm text-ink-3">
          No speakers yet.{' '}
          {me?.isAdmin ? (
            <Link to="/admin?tab=speakers" onClick={onClose} className="font-semibold text-glass hover:underline">
              Add your receiver or speakers
            </Link>
          ) : (
            'An admin can add your receiver or speakers in Admin.'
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
