import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bug, ClipboardCopy, Download, Flag, Send, Trash2 } from 'lucide-react';
import type { AdminSettings, DiagServerSummary } from '@tidepool/shared';
import { Button, Chip, ErrorNote, Spinner, Switch } from './ui';
import { del, errorMessage, get, post, put } from '../lib/api';
import { APP_VERSION, eventCount, sendDiagnostics } from '../lib/diagnostics';
import { plural, relative } from '../lib/format';
import { toast } from '../state/toast';

/** Settings: send what this browser has seen (errors, failed requests, songs that wouldn't play). */
export function SendDiagnostics() {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="py-4">
      <p className="text-[0.95rem] text-ink-2">
        If something isn’t working, describe it and send. Tidepool sends this browser’s recent errors, what was playing and device details (no passwords) to your Tidepool server, where your admin can download them.
      </p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        placeholder="What happened? (optional)"
        className="mt-3 w-full rounded-2xl border border-line-strong bg-surface-2 px-4 py-3 text-sm text-ink placeholder:text-ink-3 focus:border-glass focus:outline-none"
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-ink-3">
          Tidepool {APP_VERSION} · {eventCount()} things noted on this device
        </span>
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await sendDiagnostics(text, post);
              setText('');
              toast.success('Sent. Thanks, that helps.');
            } catch (err) {
              toast.error(errorMessage(err));
            }
            setBusy(false);
          }}
        >
          <Send className="h-4 w-4" /> Send diagnostics
        </Button>
      </div>
    </div>
  );
}

const fmtBytes = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const platformName: Record<string, string> = { web: 'Web', ios: 'iPhone', android: 'Android', mac: 'Mac' };

/** Admin → Diagnostics: the server's own picture, packets from the apps, and one report file. */
export function AdminDiagnostics({ settings }: { settings: AdminSettings | undefined }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'diagnostics'], queryFn: () => get<DiagServerSummary>('/api/admin/diagnostics'), refetchInterval: 15_000 });
  const [days, setDays] = useState(7);
  const [moment, setMoment] = useState('');
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const s = q.data!;
  const debug = settings?.debugMode.value ?? s.debugMode;
  return (
    <div className="mt-6 space-y-6">
      <section className="rounded-3xl bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-semibold">Report for fixing problems</p>
            <p className="mt-1 text-sm text-ink-2">
              One file with the server’s health, recent warnings and errors, slow or failing requests, crashes, moments you marked, and every packet the apps sent. Passwords, tokens and keys are left out; song and folder names are in it.
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="h-10 rounded-full border border-line-strong bg-surface-2 px-3 text-sm" aria-label="How many days">
            <option value={1}>Last day</option>
            <option value={3}>Last 3 days</option>
            <option value={7}>Last week</option>
            <option value={30}>Last 30 days</option>
          </select>
          <a href={`/api/admin/diagnostics/report?days=${days}`} download className="inline-flex h-10 items-center gap-2 rounded-full bg-glass px-4 text-sm font-semibold text-glass-ink hover:brightness-105">
            <Download className="h-4 w-4" /> Download report
          </a>
          <Button
            size="sm"
            onClick={async () => {
              try {
                const res = await fetch('/api/admin/diagnostics/summary', { credentials: 'same-origin' });
                await navigator.clipboard.writeText(await res.text());
                toast.success('Summary copied.');
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
          >
            <ClipboardCopy className="h-4 w-4" /> Copy summary
          </Button>
        </div>
        <form
          className="mt-4 flex flex-wrap gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!moment.trim()) return;
            try {
              await post('/api/diagnostics/moment', { note: moment.trim(), where: location.pathname });
              setMoment('');
              toast.success('Marked. It’s in the report with the time.');
              void q.refetch();
            } catch (err) {
              toast.error(errorMessage(err));
            }
          }}
        >
          <input
            value={moment}
            onChange={(e) => setMoment(e.target.value)}
            placeholder="Mark a moment: what did you just see?"
            className="h-10 min-w-0 flex-1 rounded-full border border-line-strong bg-surface-2 px-4 text-sm"
          />
          <Button size="sm" type="submit" disabled={!moment.trim()}>
            <Flag className="h-4 w-4" /> Mark
          </Button>
        </form>
        <div className="mt-2 border-t border-line">
          <Switch
            checked={debug}
            onChange={async (v) => {
              try {
                await put('/api/admin/settings', { debugMode: v });
                void qc.invalidateQueries({ queryKey: ['admin-settings'] });
                void qc.invalidateQueries({ queryKey: ['admin', 'diagnostics'] });
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
            label="Debug mode"
            description="Adds step-by-step detail to the server log and the report. Turn on before trying to repeat a problem, off afterwards."
          />
        </div>
      </section>

      <section className="rounded-3xl bg-surface p-5">
        <p className="font-semibold">Server</p>
        <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
          <Fact label="Version">{s.version}</Fact>
          <Fact label="Running for">{relative(s.startedAt).replace(/ ago$/, '')}</Fact>
          <Fact label="Memory">
            {s.memory.rssMb} MB{s.memory.containerLimitMb ? ` of ${s.memory.containerLimitMb} MB allowed` : ''}
          </Fact>
          <Fact label="Busy">
            load {s.cpu.load[0]} on {s.cpu.cores} cores · delay {s.eventLoop.lagMs} ms (worst {s.eventLoop.maxLagMs})
          </Fact>
          <Fact label="Since start">
            {plural(s.logCounts.errors, 'error')}, {plural(s.logCounts.warnings, 'warning')}
          </Fact>
          <Fact label="Crashes">{s.crashes.length ? `${s.crashes.length}, last ${relative(s.crashes[0]!.lastAlive)}` : 'None recorded'}</Fact>
        </div>
        {s.problems.length > 0 && (
          <ul className="mt-4 divide-y divide-line rounded-2xl bg-surface-2">
            {s.problems.slice(0, 12).map((p) => (
              <li key={`${p.level}${p.message}`} className="flex items-start gap-3 px-4 py-2.5 text-sm">
                <Chip tone={p.level === 'error' ? 'coral' : 'sand'}>{p.level === 'error' ? 'Error' : 'Warning'}</Chip>
                <span className="min-w-0 flex-1 break-words">{p.message}</span>
                <span className="shrink-0 text-xs text-ink-3">
                  ×{p.count} · {relative(p.last)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-3xl bg-surface p-5">
        <p className="font-semibold">Sent from the apps</p>
        <p className="mt-1 text-sm text-ink-2">Anyone can send from Settings → Send diagnostics in the web app, iPhone, Android or Mac app. They’re in the report too.</p>
        {s.packets.length === 0 ? (
          <p className="mt-3 text-sm text-ink-3">Nothing sent yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line rounded-2xl bg-surface-2">
            {s.packets.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <Bug className="h-4 w-4 shrink-0 text-glass" />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">
                    {platformName[p.platform] ?? p.platform} {p.appVersion ?? ''} · {p.by ?? 'someone'}
                  </span>
                  <span className="block text-ink-2">
                    {relative(p.createdAt)}
                    {p.device ? ` · ${p.device}` : ''} · {fmtBytes(p.size)}
                  </span>
                  {p.note && <span className="mt-0.5 block text-ink">“{p.note}”</span>}
                </span>
                <a href={`/api/admin/diagnostics/packets/${p.id}`} download className="text-sm font-semibold text-glass">
                  Download
                </a>
                <button
                  type="button"
                  aria-label="Delete"
                  className="text-ink-3 hover:text-coral"
                  onClick={async () => {
                    await del(`/api/admin/diagnostics/packets/${p.id}`).catch(() => {});
                    void q.refetch();
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-surface-2 px-4 py-3">
      <p className="text-xs text-ink-3">{label}</p>
      <p className="font-semibold">{children}</p>
    </div>
  );
}
