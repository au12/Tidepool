import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronRight, CircleAlert, ListPlus, RefreshCw } from 'lucide-react';
import type { NavidromePlaylistOption, PlaylistAppendInfo, PlaylistDetail } from '@tidepool/shared';
import { errorMessage, get, post } from '../lib/api';
import { plural } from '../lib/format';
import { toast } from '../state/toast';
import { Button, ErrorNote, Sheet, Spinner } from './ui';

/** One plain sentence about where an "add to my playlist" job stands. */
export function appendSummary(a: PlaylistAppendInfo): string {
  const name = `“${a.navidromePlaylistName}”`;
  if (a.status === 'error') return a.error ?? `Couldn’t add songs to ${name}.`;
  if (a.status === 'waiting') {
    const done = a.addedCount ? `${plural(a.addedCount, 'song')} added so far` : 'Getting the songs';
    return `Adding to ${name}: ${done}${a.missingCount ? `, ${a.missingCount} on the way` : ''}.`;
  }
  const parts = [a.addedCount ? `Added ${plural(a.addedCount, 'song')} to ${name}` : `Nothing new to add to ${name}`];
  if (a.alreadyThereCount) parts.push(`${a.alreadyThereCount} ${a.alreadyThereCount === 1 ? 'was' : 'were'} already there`);
  if (a.missingCount) parts.push(`${a.missingCount} couldn’t be found`);
  return `${parts.join(', ')}.`;
}

function AppendLine({ a, onRetry }: { a: PlaylistAppendInfo; onRetry: () => void }) {
  const [busy, setBusy] = useState(false);
  const icon =
    a.status === 'done' ? (
      <Check className="mt-0.5 h-4 w-4 shrink-0 text-glass" />
    ) : a.status === 'error' ? (
      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-coral" />
    ) : (
      <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-glass [animation-duration:3s]" />
    );
  return (
    <li className="flex items-start gap-2 text-left text-sm font-semibold text-ink-2">
      {icon}
      <span className={`min-w-0 ${a.status === 'error' ? 'text-coral' : ''}`}>
        {appendSummary(a)}
        {a.status !== 'waiting' && (
          <button
            type="button"
            disabled={busy}
            className="ml-1.5 text-glass underline-offset-2 hover:underline disabled:opacity-50"
            onClick={async () => {
              setBusy(true);
              try {
                await post(`/api/appends/${a.id}/sync`);
                onRetry();
              } catch (err) {
                toast.error(errorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            {a.status === 'error' ? 'Try again' : 'Check again'}
          </button>
        )}
      </span>
    </li>
  );
}

/** Status lines under the playlist header, one per playlist it's being added to. */
export function AppendStatus({ appends, onChange }: { appends: PlaylistAppendInfo[] | undefined; onChange: () => void }) {
  if (!appends?.length) return null;
  return (
    <ul className="mx-auto mt-4 grid w-fit max-w-[60ch] gap-1.5 md:mx-0">
      {appends.map((a) => (
        <AppendLine key={a.id} a={a} onRetry={onChange} />
      ))}
    </ul>
  );
}

/** "Add to a playlist": pick one of your Navidrome playlists and this playlist's songs join it. */
export function AddToPlaylistButton({ detail }: { detail: PlaylistDetail }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const lists = useQuery({
    queryKey: ['navidrome-playlists'],
    queryFn: () => get<NavidromePlaylistOption[]>('/api/navidrome/playlists'),
    enabled: open,
    staleTime: 30_000,
  });
  const pid = detail.playlist.id;

  const choose = async (p: NavidromePlaylistOption) => {
    setBusyId(p.id);
    try {
      const a = await post<PlaylistAppendInfo>('/api/appends', { playlistId: pid, navidromePlaylistId: p.id });
      qc.setQueryData<PlaylistDetail>(['playlist', pid], (d) => (d ? { ...d, appends: [a, ...(d.appends ?? []).filter((x) => x.id !== a.id)] } : d));
      void qc.invalidateQueries({ queryKey: ['appends'] });
      void qc.invalidateQueries({ queryKey: ['navidrome-playlists'] });
      setOpen(false);
      toast.success(a.status === 'done' ? appendSummary(a) : `Adding these songs to “${p.name}”. New ones join as they finish downloading.`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <Button variant="secondary" size="lg" onClick={() => setOpen(true)}>
        <ListPlus className="h-5 w-5" />
        Add to a playlist
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Add these songs to…">
        <p className="mb-4 text-sm text-ink-2">
          Pick one of your playlists. Tidepool gets any songs you don’t have yet, then adds them to the end. Songs already in it are skipped.
        </p>
        {lists.isLoading && <Spinner className="mx-auto my-8" />}
        {lists.isError && <ErrorNote error={lists.error} retry={() => void lists.refetch()} />}
        {lists.data && !lists.data.length && (
          <p className="rounded-2xl bg-surface-2 p-4 text-sm text-ink-2">
            You don’t have any playlists in Navidrome yet. Choose “Keep it in Navidrome” instead to make a new one from this playlist.
          </p>
        )}
        {!!lists.data?.length && (
          <ul className="-mx-2 grid gap-0.5">
            {lists.data.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  disabled={!!busyId}
                  onClick={() => void choose(p)}
                  className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left transition hover:bg-surface-2 active:scale-[0.99] disabled:opacity-60"
                >
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-1 font-semibold text-ink">{p.name}</span>
                    <span className="text-sm text-ink-2">{plural(p.songCount, 'song')}</span>
                  </span>
                  {busyId === p.id ? <Spinner className="h-5 w-5" /> : <ChevronRight className="h-5 w-5 text-ink-3" />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Sheet>
    </>
  );
}
