import { useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { startRegistration, browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { Bell, Fingerprint, KeyRound, LogOut, Monitor, Plus, Smartphone, Trash2 } from 'lucide-react';
import type { Me, UserPrefs } from '@tidepool/shared';
import { PageTitle } from '../components/Shell';
import { Button, Chip, Sheet, Switch, TextField } from '../components/ui';
import { setWarnOnReplace, songsAheadChanged, warnOnReplace } from '../state/player';
import { AHEAD_CHOICES, setSongsAhead, songsAhead } from '../lib/songsAhead';
import { ApiError, del, errorMessage, post } from '../lib/api';
import { useAuthConfig, useMe, useSecurity, useUpdatePrefs } from '../lib/hooks';
import { useNdPlaylists } from '../lib/subsonic';
import { currentSubscription, disablePush, enablePush, isIOS, isStandalone, pushSupported } from '../lib/push';
import { relative } from '../lib/format';
import { toast } from '../state/toast';
import { SendDiagnostics } from '../components/Diagnostics';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function Group({ title, children, note }: { title: string; children: ReactNode; note?: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="mb-2 text-xl font-[720]">{title}</h2>
      {note && <p className="mb-3 text-sm text-ink-2">{note}</p>}
      <div className="divide-y divide-line rounded-3xl bg-surface px-5">{children}</div>
    </section>
  );
}

const THEME_CHOICES: { value: UserPrefs['theme']; label: string; note: string; bg: string; swatch: string[] }[] = [
  { value: 'system', label: 'Match my device', note: 'Samurai or Steel', bg: 'linear-gradient(135deg, #0a1744 50%, #f3f5f8 50%)', swatch: ['#9fd2ff', '#1d47c8'] },
  { value: 'samurai', label: 'Samurai', note: 'Cobalt and lume', bg: 'radial-gradient(120% 140% at 15% 0%, #3f6cf5 0%, #1534b8 45%, #0a1b6b 100%)', swatch: ['#e6fbef', '#9fd2ff'] },
  { value: 'midnight', label: 'Midnight', note: 'Near-black', bg: '#0d0e11', swatch: ['#a6f0cd', '#22252c'] },
  { value: 'steel', label: 'Steel', note: 'Light', bg: '#f3f5f8', swatch: ['#1d47c8', '#0d1b3e'] },
  { value: 'classic', label: 'Tidepool classic', note: 'The original teal', bg: '#06222b', swatch: ['#86ebd4', '#ff7a70'] },
];

const STREAM_CHOICES: { value: UserPrefs['streamQuality']; label: string }[] = [
  { value: 'original', label: 'Original' },
  { value: '320', label: 'MP3 320' },
  { value: '192', label: 'MP3 192' },
  { value: '128', label: 'MP3 128' },
];

function Choice<T extends string>({ label, description, value, options, onChange }: { label: string; description?: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="py-3">
      <p className="font-semibold">{label}</p>
      {description && <p className="mt-0.5 text-sm text-ink-2">{description}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            aria-pressed={value === o.value}
            className={`h-10 rounded-full px-4 text-sm font-semibold transition ${value === o.value ? 'bg-glass text-glass-ink' : 'bg-surface-2 text-ink-2 hover:text-ink'}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Confirms the password for sensitive changes (adding a passkey, 2FA). */
function useReauth() {
  const [pending, setPending] = useState<null | (() => Promise<void>)>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const guard = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'reauth_required') setPending(() => fn);
      else toast.error(errorMessage(err));
    }
  };
  const sheet = (
    <Sheet open={!!pending} onClose={() => setPending(null)} title="Confirm it’s you">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await post('/api/auth/reauth', { password });
            const fn = pending;
            setPending(null);
            setPassword('');
            if (fn) await fn().catch((err) => toast.error(errorMessage(err)));
          } catch (err) {
            toast.error(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <p className="-mt-1 mb-4 text-ink-2">Enter your Navidrome password to change sign-in settings.</p>
        <TextField label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        <Button type="submit" variant="primary" size="lg" className="mt-4 w-full" loading={busy} disabled={!password}>
          Continue
        </Button>
      </form>
    </Sheet>
  );
  return { guard, sheet };
}

function Security({ me }: { me: Me }) {
  const q = useSecurity();
  const qc = useQueryClient();
  const config = useAuthConfig();
  const { guard, sheet } = useReauth();
  const [setup, setSetup] = useState<{ token: string; secret: string; qrSvg: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['security'] });
    void qc.invalidateQueries({ queryKey: ['me'] });
  };

  const addPasskey = () =>
    guard(async () => {
      const { challengeId, options } = await post<{ challengeId: string; options: Parameters<typeof startRegistration>[0]['optionsJSON'] }>('/api/me/passkeys/options');
      let response;
      try {
        response = await startRegistration({ optionsJSON: options });
      } catch {
        throw new Error('Passkey setup was canceled.');
      }
      const name = isIOS() ? 'iPhone or iPad' : /Mac/.test(navigator.userAgent) ? 'Mac' : /Android/.test(navigator.userAgent) ? 'Android phone' : 'This device';
      await post('/api/me/passkeys', { challengeId, response, name });
      toast.success('Passkey added. Next time, sign in with Face ID or your fingerprint.');
      refresh();
    });

  const data = q.data;
  const canPasskey = config.data?.passkeys && browserSupportsWebAuthn();
  return (
    <Group title="Sign-in and security" note="Your password always comes from Navidrome. Change it there.">
      <div className="py-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 font-semibold">
              <Fingerprint className="h-5 w-5 text-glass" /> Passkeys
            </p>
            <p className="mt-0.5 text-sm text-ink-2">Sign in with Face ID, Touch ID or your phone’s screen lock. Nothing to type, nothing to phish.</p>
          </div>
          {canPasskey ? (
            <Button size="sm" variant="primary" onClick={() => void addPasskey()}>
              <Plus className="h-4 w-4" /> Add
            </Button>
          ) : (
            <Chip>{config.data?.passkeys ? 'Not supported here' : 'Needs HTTPS'}</Chip>
          )}
        </div>
        <div className="mt-3 grid gap-2">
          {data?.passkeys.map((p) => (
            <div key={p.id} className="flex items-center justify-between rounded-2xl bg-surface-2 px-3 py-2">
              <div>
                <p className="font-semibold">{p.name}</p>
                <p className="text-xs text-ink-3">Added {relative(p.createdAt)}{p.lastUsedAt ? `, last used ${relative(p.lastUsedAt)}` : ''}</p>
              </div>
              <Button size="sm" variant="ghost" aria-label={`Remove ${p.name}`} onClick={() => void guard(async () => { await del(`/api/me/passkeys/${encodeURIComponent(p.id)}`); refresh(); })}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>
      </div>

      <div className="py-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 font-semibold">
              <KeyRound className="h-5 w-5 text-glass" /> Two-step sign-in
            </p>
            <p className="mt-0.5 text-sm text-ink-2">
              {data?.totp.enabled
                ? `On. ${data.totp.recoveryRemaining} recovery codes left.`
                : 'A code from an authenticator app, in addition to your password.'}
              {data?.totp.required ? ' Required for admins.' : ''}
            </p>
          </div>
          {data && !data.totp.enabled && (
            <Button
              size="sm"
              variant="primary"
              onClick={() =>
                void guard(async () => {
                  setSetup(await post('/api/me/totp/setup'));
                  setCode('');
                })
              }
            >
              Turn on
            </Button>
          )}
        </div>
        {data?.totp.enabled && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void guard(async () => setCodes((await post<{ recoveryCodes: string[] }>('/api/me/totp/recovery')).recoveryCodes))}>
              New recovery codes
            </Button>
            {!data.totp.required && (
              <Button size="sm" variant="danger" onClick={() => void guard(async () => { await del('/api/me/totp'); refresh(); })}>
                Turn off
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="py-4">
        <div className="flex items-center justify-between gap-4">
          <p className="font-semibold">Signed-in devices</p>
          {(data?.sessions.length ?? 0) > 1 && (
            <Button size="sm" variant="ghost" onClick={async () => { await post('/api/me/sessions/revoke-others'); refresh(); toast.success('Signed out everywhere else.'); }}>
              Sign out others
            </Button>
          )}
        </div>
        <div className="mt-3 grid gap-2">
          {data?.sessions.map((s) => (
            <div key={s.id} className="flex items-center gap-3 rounded-2xl bg-surface-2 px-3 py-2">
              {/iPhone|Android/.test(s.device) ? <Smartphone className="h-5 w-5 text-ink-3" /> : <Monitor className="h-5 w-5 text-ink-3" />}
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {s.device} {s.current && <span className="text-sm font-semibold text-glass">(this one)</span>}
                </p>
                <p className="text-xs text-ink-3">Active {relative(s.lastSeenAt)}{s.ip ? `, ${s.ip}` : ''}</p>
              </div>
              {!s.current && (
                <Button size="sm" variant="ghost" aria-label="Sign out this device" onClick={async () => { await del(`/api/me/sessions/${s.id}`); refresh(); }}>
                  <LogOut className="h-4 w-4" />
                </Button>
              )}
            </div>
          ))}
        </div>
      </div>
      {sheet}

      <Sheet open={!!setup} onClose={() => setSetup(null)} title="Turn on two-step sign-in">
        {setup && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const r = await post<{ recoveryCodes: string[] }>('/api/me/totp/confirm', { token: setup.token, code });
                setSetup(null);
                setCodes(r.recoveryCodes);
                refresh();
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
          >
            <p className="-mt-1 text-ink-2">Scan this with your authenticator app, then enter the code it shows.</p>
            <div className="mx-auto mt-4 w-fit rounded-3xl bg-white p-3">
              <img src={`data:image/svg+xml;utf8,${encodeURIComponent(setup.qrSvg)}`} alt="QR code" className="h-44 w-44" />
            </div>
            <p className="mt-3 text-center text-sm text-ink-2 break-all">Key: <span className="font-semibold text-ink numeric">{setup.secret.match(/.{1,4}/g)?.join(' ')}</span></p>
            <TextField className="mt-4" label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            <Button type="submit" variant="primary" size="lg" className="mt-4 w-full" disabled={code.length !== 6}>
              Turn it on
            </Button>
          </form>
        )}
      </Sheet>
      <Sheet open={!!codes} onClose={() => setCodes(null)} title="Your recovery codes">
        <p className="-mt-1 text-ink-2">Each code works once. Save them somewhere safe.</p>
        <ol className="mt-4 grid grid-cols-2 gap-2 numeric">
          {codes?.map((c) => (
            <li key={c} className="rounded-xl bg-surface-2 px-3 py-2 text-center font-semibold tracking-wide">
              {c}
            </li>
          ))}
        </ol>
        <Button className="mt-4 w-full" onClick={() => void navigator.clipboard?.writeText(codes?.join('\n') ?? '')}>
          Copy codes
        </Button>
      </Sheet>
    </Group>
  );
}

function Notifications({ me, prefs, set }: { me: Me; prefs: UserPrefs; set: (p: Partial<UserPrefs>) => void }) {
  const [state, setState] = useState<'unknown' | 'on' | 'off'>('unknown');
  useEffect(() => {
    void currentSubscription().then((s) => setState(s ? 'on' : 'off'));
  }, []);
  const turnOn = async () => {
    const r = await enablePush().catch(() => 'unsupported' as const);
    if (r === 'on') {
      setState('on');
      toast.success('Notifications are on for this device.');
    } else if (r === 'install-first') toast.info('On iPhone, add Tidepool to your Home Screen first (Share → Add to Home Screen), then turn this on from there.');
    else if (r === 'denied') toast.error('Notifications are blocked. Allow them for Tidepool in your phone’s settings.');
    else toast.error('This browser can’t show notifications.');
  };
  return (
    <Group title="Notifications">
      <div className="flex items-center justify-between gap-4 py-4">
        <div>
          <p className="flex items-center gap-2 font-semibold">
            <Bell className="h-5 w-5 text-glass" /> This device
          </p>
          <p className="mt-0.5 text-sm text-ink-2">
            {!me.features.push
              ? 'Notifications aren’t set up on this server.'
              : state === 'on'
                ? 'You’ll get notifications here.'
                : isIOS() && !isStandalone()
                  ? 'Add Tidepool to your Home Screen to get notifications on iPhone.'
                  : pushSupported()
                    ? 'Get a nudge when your finds are ready or a download finishes.'
                    : 'This browser can’t show notifications.'}
          </p>
        </div>
        {me.features.push &&
          (state === 'on' ? (
            <Button size="sm" variant="ghost" onClick={async () => { await disablePush(); setState('off'); }}>
              Turn off
            </Button>
          ) : (
            <Button size="sm" variant="primary" onClick={() => void turnOn()}>
              Turn on
            </Button>
          ))}
      </div>
      <Switch checked={prefs.notify.digest} onChange={(v) => set({ notify: { ...prefs.notify, digest: v } })} label="Today’s finds" description="A weekly roundup of songs picked for you." />
      {prefs.notify.digest && (
        <div className="flex flex-wrap items-center gap-2 pb-4 text-sm">
          <span className="text-ink-2">Every</span>
          <select value={prefs.digestDay} onChange={(e) => set({ digestDay: Number(e.target.value) })} className="h-10 rounded-full bg-surface-2 px-3 font-semibold" aria-label="Day">
            {DAYS.map((d, i) => (
              <option key={d} value={i}>
                {d}
              </option>
            ))}
          </select>
          <span className="text-ink-2">at</span>
          <select value={prefs.digestHour} onChange={(e) => set({ digestHour: Number(e.target.value) })} className="h-10 rounded-full bg-surface-2 px-3 font-semibold" aria-label="Time">
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {new Date(2026, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' })}
              </option>
            ))}
          </select>
        </div>
      )}
      <Switch checked={prefs.notify.ready} onChange={(v) => set({ notify: { ...prefs.notify, ready: v } })} label="Ready to play" description="When something you asked for lands in your library." />
      <Switch checked={prefs.notify.releases} onChange={(v) => set({ notify: { ...prefs.notify, releases: v } })} label="New releases" description="When an artist you follow puts out something new." />
      {me.isAdmin && <Switch checked={prefs.notify.approvals} onChange={(v) => set({ notify: { ...prefs.notify, approvals: v } })} label="Approval requests" description="When someone asks for a big download." />}
    </Group>
  );
}

export function Settings({ me }: { me: Me }) {
  const update = useUpdatePrefs();
  const prefs = me.prefs;
  const set = (p: Partial<UserPrefs>) => update.mutate(p);
  const [lb, setLb] = useState(prefs.listenbrainzUser ?? '');
  const [lfm, setLfm] = useState(prefs.lastfmUser ?? '');

  useEffect(() => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && prefs.timezone !== tz) set({ timezone: tz });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="mx-auto max-w-2xl pt-2 lg:pt-0">
      <PageTitle>Settings</PageTitle>
      <p className="-mt-3 text-ink-2">
        Signed in as <span className="font-semibold text-ink">{me.name}</span> ({me.username}){me.isAdmin ? ', admin' : ''}.
      </p>

      <Group title="Listening">
        <Switch checked={prefs.skipIntro} onChange={(v) => set({ skipIntro: v })} label="Start songs at the good part" description="When you’re swiping, previews jump ahead past the intro." />
        <Switch checked={prefs.downloadOnLove} onChange={(v) => set({ downloadOnLove: v })} label="Get the songs I love" description="Swiping right also adds the song to your library." />
        <Choice
          label="Preview quality"
          description={prefs.previewQuality === 'lossless' ? 'Lossless uses a lot of data on cellular.' : 'Auto keeps data use friendly on your phone.'}
          value={prefs.previewQuality}
          onChange={(v) => set({ previewQuality: v })}
          options={[
            { value: 'auto', label: 'Auto' },
            { value: 'data-saver', label: 'Data saver' },
            { value: 'high', label: 'High' },
            { value: 'lossless', label: 'Lossless' },
          ]}
        />
      </Group>

      <Notifications me={me} prefs={prefs} set={set} />

      <Group title="Your taste" note="Optional. Tidepool already learns from what you play in Navidrome and what you love here.">
        <form
          className="py-4"
          onSubmit={(e) => {
            e.preventDefault();
            set({ listenbrainzUser: lb.trim() || null, lastfmUser: lfm.trim() || null });
            toast.success('Saved. Your finds will refresh tonight.');
          }}
        >
          <TextField label="ListenBrainz username" value={lb} onChange={(e) => setLb(e.target.value)} autoCapitalize="none" autoCorrect="off" placeholder="Leave blank if you don’t use it" />
          {me.features.lastfm && (
            <TextField className="mt-3" label="Last.fm username" value={lfm} onChange={(e) => setLfm(e.target.value)} autoCapitalize="none" autoCorrect="off" placeholder="Leave blank if you don’t use it" />
          )}
          <Button type="submit" className="mt-4">
            Save
          </Button>
        </form>
      </Group>

      <Security me={me} />

      <Group title="Appearance">
        <div className="py-3">
          <p className="font-semibold">Theme</p>
          <p className="mt-0.5 text-sm text-ink-2">Just for you, on every device you sign in on.</p>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {THEME_CHOICES.map((t) => (
              <button
                key={t.value}
                type="button"
                onClick={() => set({ theme: t.value })}
                aria-pressed={prefs.theme === t.value}
                className={`overflow-hidden rounded-2xl text-left ring-2 transition ${prefs.theme === t.value ? 'ring-glass' : 'ring-line hover:ring-line-strong'}`}
              >
                <span className="flex h-16 items-end gap-1.5 p-2.5" style={{ background: t.bg }}>
                  {t.swatch.map((c) => (
                    <span key={c} className="h-5 w-5 rounded-full ring-1 ring-black/10" style={{ background: c }} />
                  ))}
                </span>
                <span className="block bg-surface-2 px-3 py-2">
                  <span className="block text-sm font-bold">{t.label}</span>
                  <span className="block text-xs text-ink-2">{t.note}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
        <Switch checked={prefs.reduceMotion} onChange={(v) => set({ reduceMotion: v })} label="Reduce motion" description="Turns off ripples, swipes and other animation." />
      </Group>

      <Group title="Playback">
        <Choice
          label="Streaming quality on Wi-Fi"
          description="Original plays the file as it is in your library. The others convert to MP3 on the way, which saves data."
          value={prefs.streamQuality}
          onChange={(v) => set({ streamQuality: v })}
          options={STREAM_CHOICES}
        />
        <Choice
          label="Streaming quality on mobile data"
          description="Used when your browser says you’re on mobile data (Android). iPhones don’t say, so they use the Wi-Fi setting."
          value={prefs.streamQualityCellular}
          onChange={(v) => set({ streamQualityCellular: v })}
          options={STREAM_CHOICES}
        />
        <SongsAhead />
        <Choice
          label="Volume leveling (ReplayGain)"
          description="Evens out loud and quiet songs using the levels in your files. iPhones keep volume on the hardware buttons, so this works on computers and Android."
          value={prefs.replayGain}
          onChange={(v) => set({ replayGain: v })}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'track', label: 'By song' },
            { value: 'album', label: 'By album' },
          ]}
        />
        <Choice
          label="Shuffle"
          description="Classic mixes songs exactly the way the original iPod did, and Shuffle all mixes your whole library. Modern is the shuffle Tidepool had before."
          value={prefs.shuffleStyle}
          onChange={(v) => set({ shuffleStyle: v })}
          options={[
            { value: 'classic', label: 'Classic' },
            { value: 'modern', label: 'Modern' },
          ]}
        />
        <Switch
          checked={prefs.gapless}
          onChange={(v) => set({ gapless: v })}
          label="Gapless playback"
          description="Starts the next song the moment this one ends, so live albums and DJ mixes flow without a break. The next song loads in the background near the end of each one."
        />
        <Switch
          checked={prefs.autoplay}
          onChange={(v) => set({ autoplay: v })}
          label="Autoplay"
          description="When the queue runs out, keep going with songs like the last one."
        />
        <ReplaceWarning />
        <CarPlaylist value={prefs.carPlaylistId} onChange={(v) => set({ carPlaylistId: v })} />
        <Switch
          checked={prefs.shareListening}
          onChange={(v) => set({ shareListening: v })}
          label="Share my listening with the family"
          description="Lets family members see what you’re playing and mix your favorites into Blend (Family page)."
        />
        <Switch
          checked={prefs.followStarred}
          onChange={(v) => set({ followStarred: v })}
          label="Follow artists I favorite"
          description="Artists you star in your library are followed automatically, so you hear about their new music."
        />
        <Switch
          checked={prefs.scrobble}
          onChange={(v) => set({ scrobble: v })}
          label="Count my plays"
          description="Tells Navidrome what you played, for Recently played, Most played and any Last.fm or ListenBrainz link set up there."
        />
      </Group>

      <Group title="Share songs from other apps">
        <div className="py-4 text-[0.95rem] text-ink-2">
          {isIOS() ? (
            <ol className="list-decimal space-y-1.5 pl-5">
              <li>Open the Shortcuts app and tap + to make a new shortcut.</li>
              <li>Turn on “Show in Share Sheet” and set it to receive URLs.</li>
              <li>Add the “Open URLs” action with: {window.location.origin}/share?url=[Shortcut Input]</li>
              <li>Name it “Find in Tidepool”. Now share any song from Spotify, Apple Music, YouTube or TikTok and pick it.</li>
            </ol>
          ) : (
            <p>Once Tidepool is installed, it shows up in your share menu. Share a song link from Spotify, Apple Music or YouTube and Tidepool finds it on Tidal.</p>
          )}
          <p className="mt-3">You can also paste a link into Search anytime.</p>
        </div>
      </Group>
      <Group title="Help fix a problem">
        <SendDiagnostics />
      </Group>
      <p className="mt-10 text-center text-xs text-ink-3">Tidepool runs on your server, for your music.</p>
    </div>
  );
}

/** Kept on this device only: a phone on mobile data and a computer at home want different answers. */
function SongsAhead() {
  const [n, setN] = useState(String(songsAhead()));
  return (
    <Choice
      label="Songs to keep ready ahead"
      description="While a song plays, the next ones in your queue are saved on this device, so the music goes on where there’s no signal and skipping starts right away. More songs use more data."
      value={n}
      onChange={(v) => {
        setSongsAhead(Number(v));
        setN(v);
        songsAheadChanged();
      }}
      options={AHEAD_CHOICES.map((c) => ({ value: String(c), label: c === 0 ? 'Off' : String(c) }))}
    />
  );
}

/** Kept on this device only, since it's about how you use this browser. */
function ReplaceWarning() {
  const [on, setOn] = useState(warnOnReplace());
  return (
    <Switch
      checked={on}
      onChange={(v) => {
        setWarnOnReplace(v);
        setOn(v);
      }}
      label="Ask before replacing my queue"
      description="When you’ve lined songs up by hand, playing an album or playlist asks first."
    />
  );
}

/** The car playlist: Android Auto's Add to playlist button fills it; songs leave it once filed elsewhere. */
function CarPlaylist({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const lists = useNdPlaylists();
  const me = useMe().data;
  const mine = (lists.data ?? []).filter((p) => (!p.owner || p.owner === me?.username) && !p.readonly && !p.validUntil && !p.name.startsWith('⏳'));
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <span>
        <span className="block font-semibold text-ink">Car playlist</span>
        <span className="mt-0.5 block text-sm text-ink-2">
          Android Auto’s Add to playlist button puts the song playing here. When you add one of its songs to another playlist, it leaves the car playlist.
        </span>
      </span>
      <select
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value || null)}
        className="h-10 max-w-[12rem] shrink-0 rounded-full bg-surface-2 px-3 font-semibold"
        aria-label="Car playlist"
      >
        <option value="">Make one when needed</option>
        {mine.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}
