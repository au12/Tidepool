import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, HardDriveDownload, RotateCcw, Upload } from 'lucide-react';
import type { BackupsStatus } from '@tidepool/shared';
import { Button, ErrorNote, Section, Sheet, Spinner, Switch, TextField } from '../components/ui';
import { ApiError, errorMessage, get, post, put, csrfToken } from '../lib/api';
import { relative } from '../lib/format';
import { toast } from '../state/toast';

type Status = BackupsStatus & { canRestart: boolean };

function size(n: number): string {
  if (n > 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1e3))} KB`;
}

async function fileToBase64(f: File): Promise<string> {
  const buf = new Uint8Array(await f.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Waits for Tidepool to come back after a restore, then reloads the page. */
async function waitForRestart(): Promise<void> {
  await new Promise((r) => setTimeout(r, 2500));
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch('/healthz', { cache: 'no-store' });
      if (res.ok) break;
    } catch {
      /* still restarting */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  location.reload();
}

export function Backups() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'backups'], queryFn: () => get<Status>('/api/admin/backups') });
  const [mode, setMode] = useState<null | 'download' | 'upload'>(null);
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmLocal, setConfirmLocal] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError) return <ErrorNote error={q.error} retry={() => q.refetch()} />;
  const s = q.data!;
  const refresh = (d: BackupsStatus) => qc.setQueryData(['admin', 'backups'], { ...s, ...d });
  const close = () => {
    setMode(null);
    setPass('');
    setPass2('');
    setFile(null);
  };

  const afterRestore = (r: { restarting: boolean }) => {
    if (r.restarting) {
      toast.success('Restored. Tidepool is restarting…');
      void waitForRestart();
    } else {
      toast.success('Restored. Restart Tidepool to finish.');
    }
  };

  const download = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/admin/backups/download', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken() ?? '' },
        body: JSON.stringify({ passphrase: pass }),
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new ApiError(res.status, 'error', body.message ?? 'Couldn’t make the backup.');
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'tidepool-backup.tidepool';
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      close();
      toast.success('Backup downloaded. Keep the passphrase somewhere safe.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await post<{ restarting: boolean }>('/api/admin/backups/restore', { file: await fileToBase64(file), passphrase: pass });
      close();
      afterRestore(r);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const restoreLocal = async (name: string) => {
    setBusy(true);
    try {
      afterRestore(await post<{ restarting: boolean }>('/api/admin/backups/restore', { name }));
      setConfirmLocal(null);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-6 space-y-6">
      <Section title="Backups">
        <div className="space-y-4 rounded-3xl bg-surface p-5">
          <p className="text-sm text-ink-2">
            A backup has everyone’s accounts and preferences, your settings, tidarrs, followed artists, smart playlists, genre rules and history. Your music isn’t in it.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => setMode('download')}>
              <Download className="h-4 w-4" /> Download a backup
            </Button>
            <Button variant="secondary" onClick={() => setMode('upload')}>
              <Upload className="h-4 w-4" /> Restore from a file
            </Button>
          </div>
          <Switch
            checked={s.auto}
            onChange={async (v) => refresh(await put<BackupsStatus>('/api/admin/backups/auto', { auto: v }))}
            label="Back up every night"
            description={`Keeps the last ${s.keep} nights in ${s.folder}.`}
          />
          {s.lastError && <p className="text-sm text-coral">The last nightly backup failed: {s.lastError}</p>}
        </div>
      </Section>

      <Section
        title="Saved on the server"
        action={
          <Button variant="ghost" size="sm" disabled={busy} onClick={async () => refresh(await post<BackupsStatus>('/api/admin/backups/run'))}>
            <HardDriveDownload className="h-4 w-4" /> Back up now
          </Button>
        }
      >
        <div className="divide-y divide-line overflow-hidden rounded-3xl bg-surface">
          {s.backups.length === 0 && <p className="p-5 text-sm text-ink-3">No backups yet. The first one is made tonight.</p>}
          {s.backups.map((b) => (
            <div key={b.name} className="flex items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{b.kind === 'before-restore' ? 'Before a restore' : 'Nightly'} · {relative(b.createdAt)}</p>
                <p className="truncate text-sm text-ink-3">
                  {new Date(b.createdAt).toLocaleString()} · {size(b.size)}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setConfirmLocal(b.name)}>
                <RotateCcw className="h-4 w-4" /> Restore
              </Button>
            </div>
          ))}
        </div>
      </Section>

      <Sheet open={mode === 'download'} onClose={close} title="Download a backup">
        <p className="text-sm text-ink-2">The file includes saved logins, so it’s locked with a passphrase. You’ll need it to restore. There’s no way to recover it.</p>
        <div className="mt-4 space-y-3">
          <TextField label="Passphrase" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} hint="At least 8 characters." />
          <TextField label="Type it again" type="password" autoComplete="new-password" value={pass2} onChange={(e) => setPass2(e.target.value)} />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={busy || pass.length < 8 || pass !== pass2} onClick={download}>
            {busy ? <Spinner /> : <Download className="h-4 w-4" />} Download
          </Button>
        </div>
      </Sheet>

      <Sheet open={mode === 'upload'} onClose={close} title="Restore from a file">
        <p className="text-sm text-ink-2">Everything in Tidepool goes back to how it was in the backup. A copy of how it is now is saved first, so you can go back.</p>
        <div className="mt-4 space-y-3">
          <input ref={input} type="file" accept=".tidepool" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <Button variant="secondary" onClick={() => input.current?.click()}>
            <Upload className="h-4 w-4" /> {file ? file.name : 'Choose the backup file'}
          </Button>
          <TextField label="Passphrase" type="password" autoComplete="off" value={pass} onChange={(e) => setPass(e.target.value)} />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={busy || !file || pass.length < 8} onClick={upload}>
            {busy ? <Spinner /> : <RotateCcw className="h-4 w-4" />} Restore
          </Button>
        </div>
      </Sheet>

      <Sheet open={!!confirmLocal} onClose={() => setConfirmLocal(null)} title="Restore this backup?">
        <p className="text-sm text-ink-2">Everything in Tidepool goes back to how it was then. A copy of how it is now is saved first.</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmLocal(null)}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={() => confirmLocal && restoreLocal(confirmLocal)}>
            {busy ? <Spinner /> : <RotateCcw className="h-4 w-4" />} Restore
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
