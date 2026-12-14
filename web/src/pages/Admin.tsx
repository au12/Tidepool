import { useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Wrench, Check, CircleAlert, CircleCheck, Lock, Play, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type { AdminSettings, Me, TidarrInstance } from '@tidepool/shared';
import { PageTitle } from '../components/Shell';
import { Artwork } from '../components/Artwork';
import { Button, Chip, Empty, ErrorNote, Pills, Spinner, Switch } from '../components/ui';
import { useAdminSettings, useAdminStatus, useAdminUsers, useApprovals, useAudit, useTidarrInstances } from '../lib/hooks';
import { del, errorMessage, post, put } from '../lib/api';
import { plural, relative } from '../lib/format';
import { toast } from '../state/toast';
import { Backups } from './AdminBackups';

type Tab = 'approvals' | 'status' | 'settings' | 'people' | 'backups' | 'activity';

function Approvals() {
  const q = useApprovals(true);
  const qc = useQueryClient();
  const decide = async (id: string, approve: boolean) => {
    try {
      await post(`/api/admin/approvals/${id}`, { approve });
      void qc.invalidateQueries({ queryKey: ['approvals'] });
      void qc.invalidateQueries({ queryKey: ['me'] });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const list = q.data ?? [];
  if (!list.length) return <Empty title="Nothing waiting">Big downloads that need your OK show up here. You’ll also get a notification.</Empty>;
  return (
    <div className="mt-6">
      {list.length > 1 && (
        <div className="mb-4 flex justify-end gap-2">
          <Button size="sm" variant="primary" onClick={async () => { await post('/api/admin/approvals/all', { approve: true }); void qc.invalidateQueries({ queryKey: ['approvals'] }); }}>
            Approve all {list.length}
          </Button>
        </div>
      )}
      <div className="grid gap-2">
        {list.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-3">
            <Artwork image={r.image} size={112} className="h-14 w-14" />
            <div className="min-w-0 flex-1">
              <p className="line-clamp-1 font-semibold">{r.title}</p>
              <p className="text-sm text-ink-2">
                {r.user.name} asked {relative(r.createdAt)}
                {r.trackCount ? `, ${plural(r.trackCount, 'song')}` : ''}
              </p>
              {r.reason && <p className="text-sm text-sand">{r.reason}</p>}
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="danger" onClick={() => void decide(r.id, false)}>
                <X className="h-4 w-4" /> Decline
              </Button>
              <Button size="sm" variant="primary" onClick={() => void decide(r.id, true)}>
                <Check className="h-4 w-4" /> Approve
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Health({ ok, label, message }: { ok: boolean; label: string; message: string }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl bg-surface p-4">
      {ok ? <CircleCheck className="mt-0.5 h-5 w-5 shrink-0 text-glass" /> : <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-coral" />}
      <div>
        <p className="font-semibold">{label}</p>
        <p className="text-sm text-ink-2">{message}</p>
      </div>
    </div>
  );
}

const JOB_NAMES: Record<string, string> = {
  'library-sync': 'Read the Navidrome library',
  releases: 'Check for new releases',
  foryou: 'Pick everyone’s finds',
  mirrors: 'Update kept playlists',
  'playlist-appends': 'Add songs to playlists',
  digest: 'Send weekly finds',
  housekeeping: 'Tidy up',
};

function Status() {
  const q = useAdminStatus(true);
  const qc = useQueryClient();
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const s = q.data!;
  return (
    <div className="mt-6 grid gap-6">
      <div className="grid gap-3 sm:grid-cols-2">
        {s.tidarrInstances.length === 0 && <Health ok={false} label="tidarr" message="Not set up yet. Add one under Settings." />}
        {s.tidarrInstances.map((t) => (
          <Health key={t.id} ok={t.health.ok} label={s.tidarrInstances.length > 1 ? `tidarr · ${t.name}` : 'tidarr'} message={t.health.message} />
        ))}
        <Health ok={s.navidrome.ok} label="Navidrome" message={s.navidrome.message} />
      </div>
      <div className="rounded-3xl bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold">Library index</p>
            <p className="text-sm text-ink-2">
              {s.library.tracks.toLocaleString()} songs, {s.library.albums.toLocaleString()} albums, {s.library.artists.toLocaleString()} artists. Last read {relative(s.library.lastSyncAt)}.
            </p>
          </div>
          <Button size="sm" disabled={s.library.syncing} onClick={async () => { await post('/api/admin/library/sync').catch((e) => toast.error(errorMessage(e))); void qc.invalidateQueries({ queryKey: ['admin-status'] }); }}>
            <RefreshCw className={`h-4 w-4 ${s.library.syncing ? 'animate-spin' : ''}`} /> {s.library.syncing ? 'Reading…' : 'Read again'}
          </Button>
        </div>
      </div>
      <div>
        <h2 className="mb-2 text-xl font-[720]">Background jobs</h2>
        <div className="divide-y divide-line rounded-3xl bg-surface">
          {s.jobs.map((j) => (
            <div key={j.name} className="flex items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{JOB_NAMES[j.name] ?? j.name}</p>
                <p className="text-sm text-ink-2">
                  {j.lastRunAt ? `Ran ${relative(j.lastRunAt)}${j.lastStatus ? `, ${j.lastStatus}` : ''}` : 'Hasn’t run yet'}
                  {j.nextRunAt ? `. Next ${new Date(j.nextRunAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}
                </p>
              </div>
              <Button size="sm" variant="ghost" aria-label={`Run ${j.name} now`} onClick={async () => { await post(`/api/admin/jobs/${j.name}/run`).catch((e) => toast.error(errorMessage(e))); toast.info('Started.'); }}>
                <Play className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>
      </div>
      <p className="text-xs text-ink-3">Tidepool {s.version}</p>
    </div>
  );
}

type Field = { key: keyof AdminSettings; label: string; hint?: string; type?: 'text' | 'secret' | 'number' | 'bool' | 'quality' };
const GROUPS: { title: string; note?: string; fields: Field[] }[] = [
  {
    title: 'Connections',
    fields: [
      { key: 'publicUrl', label: 'Public address', hint: 'The https address people open, e.g. https://tidepool.example.com. Needed for passkeys.' },
      { key: 'navidromeUrl', label: 'Navidrome address' },
      { key: 'navidromeServiceUser', label: 'Navidrome service user', hint: 'A Navidrome admin account that can see every library. Tidepool uses it to read the whole library and start scans. Otherwise the last Navidrome admin who signed in to Tidepool is used.' },
      { key: 'navidromeServicePassword', label: 'Service user password', type: 'secret' },
      { key: 'triggerScan', label: 'Ask Navidrome to scan after downloads', type: 'bool' },
    ],
  },
  {
    title: 'Guardrails for members',
    note: 'Admins always download instantly.',
    fields: [
      { key: 'memberMaxTracks', label: 'Ask first above this many songs', type: 'number' },
      { key: 'memberDailyRequests', label: 'Ask first after this many downloads a day', type: 'number' },
      { key: 'memberArtistNeedsApproval', label: 'Ask first for whole discographies', type: 'bool' },
    ],
  },
  {
    title: 'Previews',
    fields: [{ key: 'previewQuality', label: 'Default preview quality', type: 'quality' }],
  },
  {
    title: 'Security',
    fields: [{ key: 'adminCidrs', label: 'Home networks for admin settings', hint: 'Comma-separated, e.g. 10.0.10.0/24, 10.8.0.0/24 for your VPN. Blank means private networks.' }],
  },
  {
    title: 'Optional services',
    fields: [
      { key: 'spotifyClientId', label: 'Spotify client ID', hint: 'Improves Spotify track links. Playlist import works without it.' },
      { key: 'spotifyClientSecret', label: 'Spotify client secret', type: 'secret' },
      { key: 'lastfmApiKey', label: 'Last.fm API key', type: 'secret', hint: 'Lets people add their Last.fm history to their finds.' },
      { key: 'tidalClientId', label: 'TIDAL developer client ID', hint: 'Exact barcode and ISRC matching for imports and Discogs.' },
      { key: 'tidalClientSecret', label: 'TIDAL developer client secret', type: 'secret' },
      { key: 'discogsUserAgent', label: 'Discogs user agent', hint: 'Optional, e.g. TidepoolForAdam/1.0' },
    ],
  },
];

function SettingsForm() {
  const q = useAdminSettings(true);
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Record<string, string | number | boolean>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.data) setDraft(Object.fromEntries(Object.entries(q.data).map(([k, v]) => [k, v.value])));
  }, [q.data]);
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError) return <ErrorNote error={q.error} />;
  const s = q.data!;
  const changed = Object.entries(draft).filter(([k, v]) => s[k as keyof AdminSettings] && !s[k as keyof AdminSettings].locked && s[k as keyof AdminSettings].value !== v);
  const save = async () => {
    setBusy(true);
    try {
      const next = await put<AdminSettings>('/api/admin/settings', Object.fromEntries(changed));
      qc.setQueryData(['admin-settings'], next);
      toast.success('Settings saved.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const test = async (svc: 'navidrome') => {
    try {
      const r = await post<{ ok: boolean; message: string }>(`/api/admin/test/${svc}`);
      (r.ok ? toast.success : toast.error)(r.message);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  return (
    <div className="mt-6 max-w-2xl">
      <TidarrInstances />
      {GROUPS.map((g) => (
        <section key={g.title} className="mb-8">
          <h2 className="text-xl font-[720]">{g.title}</h2>
          {g.note && <p className="mt-1 text-sm text-ink-2">{g.note}</p>}
          <div className="mt-3 grid gap-4 rounded-3xl bg-surface p-5">
            {g.fields.map((f) => {
              const meta = s[f.key];
              const v = draft[f.key];
              const lockedNote = meta.locked && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink-3">
                  <Lock className="h-3 w-3" /> Forced by ADMIN_CIDRS on the container. Remove it there to edit this here.
                </span>
              );
              if (f.type === 'bool') {
                return (
                  <div key={f.key}>
                    <Switch checked={!!v} onChange={(val) => setDraft({ ...draft, [f.key]: val })} label={f.label} disabled={meta.locked} />
                    {lockedNote}
                  </div>
                );
              }
              if (f.type === 'quality') {
                return (
                  <div key={f.key}>
                    <p className="mb-2 text-sm font-semibold text-ink-2">{f.label}</p>
                    <div className="flex flex-wrap gap-2">
                      {(['LOW', 'HIGH', 'LOSSLESS'] as const).map((qv) => (
                        <button key={qv} type="button" disabled={meta.locked} onClick={() => setDraft({ ...draft, [f.key]: qv })} className={`h-10 rounded-full px-4 text-sm font-semibold ${v === qv ? 'bg-glass text-glass-ink' : 'bg-surface-2 text-ink-2'}`}>
                          {qv === 'LOW' ? 'Data saver (AAC 96)' : qv === 'HIGH' ? 'High (AAC 320)' : 'Lossless (FLAC)'}
                        </button>
                      ))}
                    </div>
                    {lockedNote}
                  </div>
                );
              }
              return (
                <label key={f.key} className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-ink-2">{f.label}</span>
                  <input
                    type={f.type === 'number' ? 'number' : f.type === 'secret' ? 'password' : 'text'}
                    value={String(v ?? '')}
                    disabled={meta.locked}
                    autoComplete="off"
                    onFocus={(e) => f.type === 'secret' && e.target.value === '••••••••' && setDraft({ ...draft, [f.key]: '' })}
                    onChange={(e) => setDraft({ ...draft, [f.key]: f.type === 'number' ? Number(e.target.value) : e.target.value })}
                    className="h-11 w-full rounded-2xl border border-line-strong bg-bg px-4 text-[0.95rem] outline-none focus:border-glass disabled:opacity-60"
                  />
                  {(f.hint || meta.locked) && <span className="mt-1 block text-xs text-ink-3">{meta.locked ? lockedNote : f.hint}</span>}
                </label>
              );
            })}
            {g.title === 'Connections' && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void test('navidrome')}>
                  Test Navidrome
                </Button>
              </div>
            )}
          </div>
        </section>
      ))}
      <div className="sticky bottom-24 flex justify-end lg:bottom-6">
        <Button variant="primary" size="lg" disabled={!changed.length} loading={busy} onClick={() => void save()} className="shadow-xl">
          Save {changed.length ? plural(changed.length, 'change') : 'changes'}
        </Button>
      </div>
    </div>
  );
}

const inputCls = 'h-11 w-full rounded-2xl border border-line-strong bg-bg px-4 text-[0.95rem] outline-none focus:border-glass disabled:opacity-60';

/** One tidarr: name, address, key. A blank one (no `inst`) is the “add another” form. */
function TidarrCard({ inst, only, onDone }: { inst?: TidarrInstance; only: boolean; onDone?: () => void }) {
  const qc = useQueryClient();
  const initial = { name: inst?.name ?? '', url: inst?.url ?? '', apiKey: inst?.hasApiKey ? '••••••••' : '' };
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  useEffect(() => setDraft({ name: inst?.name ?? '', url: inst?.url ?? '', apiKey: inst?.hasApiKey ? '••••••••' : '' }), [inst?.name, inst?.url, inst?.hasApiKey]);
  const dirty = !inst || draft.name !== initial.name || draft.url !== initial.url || draft.apiKey !== initial.apiKey;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin-tidarr'] });
    void qc.invalidateQueries({ queryKey: ['admin-status'] });
    void qc.invalidateQueries({ queryKey: ['admin-users'] });
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      const body = { name: draft.name, url: draft.url, ...(draft.apiKey !== '••••••••' ? { apiKey: draft.apiKey } : {}) };
      if (inst) await put(`/api/admin/tidarr/${inst.id}`, body);
      else await post('/api/admin/tidarr', body);
      toast.success(inst ? 'Saved.' : `Added ${draft.name}.`);
      refresh();
      onDone?.();
    });
  const test = () =>
    run(async () => {
      const r = await post<{ ok: boolean; message: string }>(`/api/admin/tidarr/${inst!.id}/test`);
      (r.ok ? toast.success : toast.error)(r.message);
    });
  const makeDefault = () =>
    run(async () => {
      await put(`/api/admin/tidarr/${inst!.id}`, { isDefault: true });
      refresh();
    });
  const remove = () =>
    run(async () => {
      await del(`/api/admin/tidarr/${inst!.id}`);
      toast.success(`Removed ${inst!.name}.`);
      refresh();
    });
  return (
    <div className="grid gap-3 rounded-3xl bg-surface p-5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 font-semibold">{inst ? inst.name : 'New tidarr'}</p>
        {inst?.isDefault && !only && <Chip tone="glass">Default</Chip>}
        {inst && !only && <span className="text-xs text-ink-3">{inst.isDefault ? 'Everyone not assigned elsewhere' : plural(inst.people, 'person', 'people')}</span>}
      </div>
      <label className="block">
        <span className="mb-1.5 block text-sm font-semibold text-ink-2">Name</span>
        <input value={draft.name} placeholder="e.g. Sarah’s music" onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={inputCls} />
      </label>
      <label className="block">
        <span className="mb-1.5 block text-sm font-semibold text-ink-2">Address</span>
        <input value={draft.url} placeholder="http://192.168.1.10:8484" autoComplete="off" onChange={(e) => setDraft({ ...draft, url: e.target.value })} className={inputCls} />
        <span className="mt-1 block text-xs text-ink-3">How Tidepool reaches this tidarr on your network.</span>
      </label>
      <label className="block">
        <span className="mb-1.5 block text-sm font-semibold text-ink-2">API key</span>
        <input
          type="password"
          value={draft.apiKey}
          autoComplete="off"
          onFocus={() => draft.apiKey === '••••••••' && setDraft({ ...draft, apiKey: '' })}
          onBlur={() => inst?.hasApiKey && draft.apiKey === '' && setDraft({ ...draft, apiKey: '••••••••' })}
          onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
          className={inputCls}
        />
        <span className="mt-1 block text-xs text-ink-3">docker exec &lt;tidarr container&gt; cat /shared/.tidarr-api-key</span>
      </label>
      <div className="flex flex-wrap gap-2">
        {dirty && (
          <Button size="sm" variant="primary" loading={busy} disabled={!draft.name.trim() || !draft.url.trim()} onClick={() => void save()}>
            {inst ? 'Save' : 'Add'}
          </Button>
        )}
        {!inst && onDone && (
          <Button size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
        {inst && (
          <Button size="sm" disabled={busy} onClick={() => void test()}>
            Test
          </Button>
        )}
        {inst && !inst.isDefault && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void makeDefault()}>
            Make default
          </Button>
        )}
        {inst && (
          <Button
            size="sm"
            variant="danger"
            disabled={busy}
            className="ml-auto"
            aria-label={`Remove ${inst.name}`}
            onClick={() => (confirmRemove ? void remove() : setConfirmRemove(true))}
            onBlur={() => setConfirmRemove(false)}
          >
            <Trash2 className="h-4 w-4" /> {confirmRemove ? 'Tap again to remove' : 'Remove'}
          </Button>
        )}
      </div>
    </div>
  );
}

function TidarrInstances() {
  const q = useTidarrInstances(true);
  const [adding, setAdding] = useState(false);
  if (q.isLoading) return <Spinner className="mx-auto my-6" />;
  if (q.isError) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const list = q.data ?? [];
  return (
    <section className="mb-8">
      <h2 className="text-xl font-[720]">tidarr</h2>
      <p className="mt-1 text-sm text-ink-2">
        Downloads go through tidarr. Add more than one to keep separate music folders, then pick who uses which under People. Searching and previews use the default one.
      </p>
      <div className="mt-3 grid gap-3">
        {list.map((inst) => (
          <TidarrCard key={inst.id} inst={inst} only={list.length === 1} />
        ))}
        {(adding || list.length === 0) && <TidarrCard only={false} onDone={list.length ? () => setAdding(false) : undefined} />}
        {!adding && list.length > 0 && (
          <Button variant="secondary" className="justify-self-start" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" /> Add another tidarr
          </Button>
        )}
      </div>
    </section>
  );
}

function People({ me }: { me: Me }) {
  const q = useAdminUsers(true);
  const tq = useTidarrInstances(true);
  const qc = useQueryClient();
  const instances = tq.data ?? [];
  const assign = async (userId: string, instanceId: string | null) => {
    try {
      await put(`/api/admin/users/${userId}/tidarr`, { instanceId });
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      void qc.invalidateQueries({ queryKey: ['admin-tidarr'] });
      toast.success('Saved. New downloads go there from now on.');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  const defaultName = instances.find((i) => i.isDefault)?.name ?? 'default';
  const setRole = async (userId: string, value: string) => {
    try {
      const admin = value === 'follow' ? null : value === 'admin';
      const r = await put<{ isAdmin: boolean }>(`/api/admin/users/${userId}/role`, { admin });
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      toast.success(r.isAdmin ? 'Saved. They’ll set up two-step sign-in the next time they sign in.' : 'Saved.');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError) return <ErrorNote error={q.error} />;
  return (
    <div className="mt-6 grid gap-2">
      {(q.data ?? []).map((u) => (
        <div key={u.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4">
          <div className="min-w-0 flex-1">
            <p className="font-semibold">
              {u.name} <span className="font-normal text-ink-2">({u.username})</span> {u.isAdmin && <Chip tone="glass">Admin</Chip>}
            </p>
            <p className="text-sm text-ink-2">
              Last signed in {relative(u.lastLoginAt)}. {plural(u.requests, 'download')}, {plural(u.activeSessions, 'device')}, {plural(u.passkeys, 'passkey')}
              {u.totpEnabled ? ', two-step on' : ''}.
            </p>
            {!u.credsValid && <p className="text-sm text-sand">Navidrome password changed. They’ll be asked to sign in again.</p>}
            <label className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-2">
              Tidepool role
              <select
                value={u.adminOverride === null ? 'follow' : u.adminOverride ? 'admin' : 'member'}
                disabled={u.id === me.id}
                onChange={(e) => void setRole(u.id, e.target.value)}
                aria-label={`${u.name}’s Tidepool role`}
                className="h-9 rounded-full border border-line-strong bg-bg px-3 text-sm font-semibold text-ink outline-none focus:border-glass disabled:opacity-60"
              >
                <option value="follow">Same as Navidrome ({u.navidromeAdmin ? 'admin' : 'member'})</option>
                <option value="admin">Admin</option>
                <option value="member">Member</option>
              </select>
            </label>
            {instances.length > 1 && (
              <label className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-2">
                Downloads go to
                <select
                  value={u.tidarrInstanceId && instances.some((i) => i.id === u.tidarrInstanceId) ? u.tidarrInstanceId : ''}
                  onChange={(e) => void assign(u.id, e.target.value || null)}
                  aria-label={`Which tidarr ${u.name} downloads with`}
                  className="h-9 rounded-full border border-line-strong bg-bg px-3 text-sm font-semibold text-ink outline-none focus:border-glass"
                >
                  <option value="">Default ({defaultName})</option>
                  {instances.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={async () => { await post(`/api/admin/users/${u.id}/signout`); void qc.invalidateQueries({ queryKey: ['admin-users'] }); toast.success(`Signed ${u.name} out everywhere.`); }}>
              Sign out everywhere
            </Button>
            {u.totpEnabled && u.id !== me.id && (
              <Button size="sm" variant="danger" onClick={async () => { await post(`/api/admin/users/${u.id}/reset-2fa`); void qc.invalidateQueries({ queryKey: ['admin-users'] }); toast.success('Two-step sign-in reset.'); }}>
                Reset two-step
              </Button>
            )}
          </div>
        </div>
      ))}
      <p className="mt-2 text-sm text-ink-3">People appear here after they sign in with their Navidrome account. Add or remove people in Navidrome.</p>
    </div>
  );
}

function Activity() {
  const q = useAudit(true);
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError) return <ErrorNote error={q.error} />;
  return (
    <div className="mt-6 overflow-hidden rounded-3xl bg-surface">
      <table className="w-full text-left text-sm">
        <thead className="text-ink-3">
          <tr>
            <th className="px-4 py-3 font-semibold">When</th>
            <th className="px-4 py-3 font-semibold">Who</th>
            <th className="px-4 py-3 font-semibold">What</th>
            <th className="hidden px-4 py-3 font-semibold md:table-cell">From</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {(q.data ?? []).map((a) => (
            <tr key={a.id} className="align-top">
              <td className="px-4 py-2.5 whitespace-nowrap text-ink-2">{relative(a.ts)}</td>
              <td className="px-4 py-2.5">{a.user ?? 'Someone'}</td>
              <td className="px-4 py-2.5">
                <span className="font-semibold">{a.action}</span>
                {a.detail && <span className="block max-w-md truncate text-ink-3">{a.detail}</span>}
              </td>
              <td className="hidden px-4 py-2.5 text-ink-3 md:table-cell">{a.ip}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Admin({ me }: { me: Me }) {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'approvals';
  if (!me.isAdmin) return <Empty title="Admins only">Ask an admin if you need something changed.</Empty>;
  const lanOnly: ReactNode = (
    <div className="mt-6 flex items-start gap-3 rounded-3xl bg-surface p-5">
      <Lock className="mt-0.5 h-5 w-5 shrink-0 text-sand" />
      <div>
        <p className="font-semibold">Only from home</p>
        <p className="text-sm text-ink-2">Settings, people and activity can only be opened from your home network or VPN. Approvals work from anywhere.</p>
      </div>
    </div>
  );
  return (
    <div className="pt-2 lg:pt-0">
      <PageTitle>Admin</PageTitle>
      <Pills
        value={tab}
        onChange={(t) => setParams(t === 'approvals' ? {} : { tab: t }, { replace: true })}
        options={[
          { value: 'approvals', label: 'Approvals', badge: me.pendingApprovals },
          { value: 'status', label: 'Status' },
          { value: 'settings', label: 'Settings' },
          { value: 'people', label: 'People' },
          { value: 'backups', label: 'Backups' },
          { value: 'activity', label: 'Activity' },
        ]}
      />
      <Link to="/admin/library" className="mt-4 flex items-center gap-3 rounded-3xl bg-surface p-4 hover:bg-surface-2">
        <Wrench className="h-5 w-5 text-glass" />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Fix library</span>
          <span className="block text-sm text-ink-2">Merge albums that show up twice, clean up genres, complete and upgrade albums.</span>
        </span>
      </Link>
      {tab === 'approvals' && <Approvals />}
      {tab !== 'approvals' && !me.adminNetwork && lanOnly}
      {tab === 'status' && me.adminNetwork && <Status />}
      {tab === 'settings' && me.adminNetwork && <SettingsForm />}
      {tab === 'people' && me.adminNetwork && <People me={me} />}
      {tab === 'backups' && me.adminNetwork && <Backups />}
      {tab === 'activity' && me.adminNetwork && <Activity />}
    </div>
  );
}
