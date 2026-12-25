import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronRight, ListChecks, ListMinus, ListMusic, ListPlus, Plus, Users } from 'lucide-react';
import type { PlaylistMembership, PlaylistRemoval, SongPlaylist } from '@tidepool/shared';
import { errorMessage, get, post } from '../lib/api';
import { plural } from '../lib/format';
import { usePlaylistActions } from '../lib/subsonic';
import { toast } from '../state/toast';
import { Artwork } from './Artwork';
import { Button, ErrorNote, Sheet, Spinner, TextField } from './ui';

/* ------------------------------------------------------------------ which playlists a song is on */

/** Every playlist you can see with its songs, kept so a song's menu knows at once where the song is. */
export const useSongPlaylists = () =>
  useQuery({ queryKey: ['song-playlists'], queryFn: () => get<SongPlaylist[]>('/api/playlists/songs'), staleTime: 5 * 60_000 });

export function useRemoveFromPlaylists() {
  const qc = useQueryClient();
  return async (songIds: string[], playlistIds: string[]) => {
    try {
      return await post<PlaylistRemoval>('/api/playlists/remove-songs', { songIds, playlistIds });
    } finally {
      for (const queryKey of [['song-playlists'], ['playlist-membership'], ['nd', 'playlist'], ['nd', 'playlists'], ['family']]) void qc.invalidateQueries({ queryKey });
    }
  };
}

/** One line about a playlist: whose it is or what kind, and how many songs. */
function about(p: SongPlaylist): string {
  const kind = p.kind === 'family' ? 'Family playlist' : p.kind === 'smart' ? 'Smart playlist' : p.kind === 'shared' ? (p.owner ? `By ${p.owner}` : 'Shared') : null;
  return [kind, plural(p.songCount, 'song')].filter(Boolean).join(' · ');
}

function PlaylistArt({ p }: { p: SongPlaylist }) {
  if (p.coverArt || p.kind !== 'family') return <Artwork image={p.coverArt ? `nd:${p.coverArt}` : null} size={96} className="h-11 w-11 shrink-0" />;
  return (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-glass/15 text-glass">
      <Users className="h-5 w-5" />
    </span>
  );
}

const itemClass = 'flex h-12 items-center gap-3 rounded-2xl px-3 text-left font-semibold hover:bg-surface-2';

export type PlaylistView = 'add' | 'show' | 'remove' | null;

/** The song menu's playlist entries. Remove only appears when the song is on a playlist you can change. */
export function PlaylistMenuItems({ songId, onPick, hideRemove = false }: { songId: string; onPick: (v: PlaylistView) => void; hideRemove?: boolean }) {
  const lists = useSongPlaylists().data;
  const removable = !hideRemove && !!lists?.some((p) => p.removable && p.songIds.includes(songId));
  return (
    <>
      <button type="button" onClick={() => onPick('add')} className={itemClass}>
        <ListMusic className="h-5 w-5" /> Add to a playlist
      </button>
      <button type="button" onClick={() => onPick('show')} className={itemClass}>
        <ListChecks className="h-5 w-5" /> Show in playlist
      </button>
      {removable && (
        <button type="button" onClick={() => onPick('remove')} className={itemClass}>
          <ListMinus className="h-5 w-5" /> Remove from playlist
        </button>
      )}
    </>
  );
}

/** The sheets behind those entries. `view` says which one is open. */
export function PlaylistSheets({ songId, title, view, setView, onClose }: { songId: string; title: string; view: PlaylistView; setView: (v: PlaylistView) => void; onClose: () => void }) {
  return (
    <>
      <PlaylistPicker songIds={[songId]} open={view === 'add'} onClose={onClose} />
      <Sheet open={view === 'show'} onClose={onClose} title="Show in playlist">
        <ShowInPlaylists songId={songId} title={title} setView={setView} onClose={onClose} />
      </Sheet>
      <Sheet open={view === 'remove'} onClose={onClose} title="Remove from playlist">
        <RemoveFromPlaylists songId={songId} title={title} onClose={onClose} />
      </Sheet>
    </>
  );
}

/** The kept list, checked with the server each time a sheet opens. */
function useFreshSongPlaylists(songId: string) {
  const q = useSongPlaylists();
  const { refetch } = q;
  useEffect(() => void refetch(), [refetch]);
  return { q, lists: (q.data ?? []).filter((p) => p.songIds.includes(songId)) };
}

function ShowInPlaylists({ songId, title, setView, onClose }: { songId: string; title: string; setView: (v: PlaylistView) => void; onClose: () => void }) {
  const navigate = useNavigate();
  const { q, lists } = useFreshSongPlaylists(songId);
  return (
    <>
      {q.isLoading && <Spinner className="mx-auto my-6" />}
      {q.isError && !q.data && <ErrorNote error={q.error} retry={() => void q.refetch()} />}
      {q.data && (
        <p className="mb-2 px-1 text-sm text-ink-2">
          {lists.length ? `“${title}” is on ${plural(lists.length, 'playlist')}.` : `“${title}” isn’t on any playlist yet.`}
        </p>
      )}
      <div className="grid gap-1">
        {lists.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => {
              onClose();
              navigate(p.kind === 'family' ? `/family/playlist/${p.id}` : `/library/playlist/${p.id}`);
            }}
            className="flex items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-surface-2"
          >
            <PlaylistArt p={p} />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-1 font-semibold">{p.name}</span>
              <span className="line-clamp-1 text-sm text-ink-2">{about(p)}</span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-ink-3" />
          </button>
        ))}
      </div>
      <div className="mt-3 grid gap-0.5 border-t border-line pt-3">
        <button type="button" onClick={() => setView('add')} className={itemClass}>
          <ListPlus className="h-5 w-5" /> Add to {lists.length ? 'another' : 'a'} playlist
        </button>
        {lists.some((p) => p.removable) && (
          <button type="button" onClick={() => setView('remove')} className={itemClass}>
            <ListMinus className="h-5 w-5" /> Remove from a playlist
          </button>
        )}
      </div>
    </>
  );
}

/** Every playlist of yours the song is on, checked. Uncheck the ones it should leave. */
function RemoveFromPlaylists({ songId, title, onClose }: { songId: string; title: string; onClose: () => void }) {
  const { q, lists: all } = useFreshSongPlaylists(songId);
  const lists = all.filter((p) => p.removable);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const remove = useRemoveFromPlaylists();
  const chosen = lists.filter((p) => off.has(p.id));
  const save = async () => {
    setBusy(true);
    try {
      const r = await remove([songId], chosen.map((p) => p.id));
      if (r.failed.length) toast.error(`Couldn’t remove it from ${r.failed.map((p) => p.name || 'a playlist').join(', ')}.`);
      else toast.success(`Removed from ${r.removed.length === 1 ? r.removed[0]!.name : plural(r.removed.length, 'playlist')}`);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {q.isLoading && <Spinner className="mx-auto my-6" />}
      {q.isError && !q.data && <ErrorNote error={q.error} retry={() => void q.refetch()} />}
      {q.data && <p className="mb-2 px-1 text-sm text-ink-2">{lists.length ? `Uncheck the playlists “${title}” should leave.` : `“${title}” isn’t on any of your playlists.`}</p>}
      <div className="grid gap-1">
        {lists.map((p) => {
          const on = !off.has(p.id);
          return (
            <button
              key={p.id}
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={busy}
              onClick={() =>
                setOff((cur) => {
                  const next = new Set(cur);
                  if (!next.delete(p.id)) next.add(p.id);
                  return next;
                })
              }
              className="flex items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-surface-2"
            >
              <PlaylistArt p={p} />
              <span className="min-w-0 flex-1">
                <span className={`line-clamp-1 font-semibold ${on ? '' : 'text-ink-3 line-through'}`}>{p.name}</span>
                <span className="line-clamp-1 text-sm text-ink-2">{on ? about(p) : 'Will be removed'}</span>
              </span>
              <span className={`mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md ring-2 ${on ? 'bg-glass text-glass-ink ring-glass' : 'ring-line-strong'}`}>
                {on && <Check className="h-4 w-4" strokeWidth={3} />}
              </span>
            </button>
          );
        })}
      </div>
      {lists.length > 0 && (
        <Button variant="primary" className="mt-4 w-full" disabled={!chosen.length} loading={busy} onClick={() => void save()}>
          {chosen.length > 1 ? `Remove from ${chosen.length} playlists` : chosen.length ? `Remove from ${chosen[0]!.name}` : 'Remove'}
        </Button>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ add to a playlist */

/** Pick one of your Navidrome playlists (or make a new one) for these songs. Playlists that
 *  already hold them say so, and a song is never added to a playlist twice. */
export function PlaylistPicker({ songIds, open, onClose }: { songIds: string[]; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const key = songIds.join(',');
  const q = useQuery({
    queryKey: ['playlist-membership', key],
    queryFn: () => get<PlaylistMembership[]>(`/api/playlists/membership?ids=${encodeURIComponent(key)}`),
    enabled: open,
    staleTime: 10_000,
  });
  const actions = usePlaylistActions();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (open) setName('');
  }, [open]);
  const unique = [...new Set(songIds)];
  const add = async (p: PlaylistMembership) => {
    const have = new Set(p.contains);
    const fresh = unique.filter((id) => !have.has(id));
    if (!fresh.length) {
      toast.info(unique.length === 1 ? `Already in ${p.name}` : `All of these are already in ${p.name}`);
      return;
    }
    setBusy(p.id);
    try {
      await actions.add(p.id, fresh);
      const skipped = unique.length - fresh.length;
      toast.success(
        unique.length === 1
          ? `Added to ${p.name}`
          : `Added ${plural(fresh.length, 'song')} to ${p.name}${skipped ? ` (${skipped} already there)` : ''}`,
      );
      void qc.invalidateQueries({ queryKey: ['playlist-membership'] });
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };
  const create = async () => {
    const n = name.trim();
    if (!n) return;
    setBusy('new');
    try {
      await actions.create(n, unique);
      toast.success(`Made ${n}`);
      void qc.invalidateQueries({ queryKey: ['playlist-membership'] });
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };
  const lists = q.data ?? [];
  const inSome = lists.filter((p) => p.contains.length > 0);
  return (
    <Sheet open={open} onClose={onClose} title="Add to a playlist">
      <form
        className="mb-3 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <TextField label="New playlist" placeholder="Name it" value={name} onChange={(e) => setName(e.target.value)} className="flex-1" maxLength={120} />
        <Button type="submit" variant="primary" loading={busy === 'new'} disabled={!name.trim()}>
          <Plus className="h-4 w-4" />
          Make
        </Button>
      </form>
      {unique.length === 1 && inSome.length > 0 && (
        <p className="mb-2 px-1 text-sm text-ink-2">
          Already in {inSome.map((p) => p.name).join(', ')}.
        </p>
      )}
      {q.isLoading && <Spinner className="mx-auto my-6" />}
      {q.isError && <ErrorNote error={q.error} retry={() => void q.refetch()} />}
      <div className="grid gap-1">
        {lists.map((p) => {
          const all = p.contains.length >= unique.length;
          const some = p.contains.length > 0 && !all;
          return (
            <button
              key={p.id}
              type="button"
              disabled={!!busy || all}
              aria-disabled={all}
              onClick={() => void add(p)}
              className={`flex items-center gap-3 rounded-2xl px-2 py-2 text-left disabled:cursor-default ${all ? 'opacity-60' : 'hover:bg-surface-2'}`}
            >
              <Artwork image={p.coverArt ? `nd:${p.coverArt}` : null} size={96} className="h-11 w-11 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-1 font-semibold">{p.name}</span>
                <span className="line-clamp-1 text-sm text-ink-2">
                  {all ? (unique.length === 1 ? 'Already in this playlist' : 'All already in this playlist') : some ? `${p.contains.length} of ${unique.length} already here` : plural(p.songCount, 'song')}
                </span>
              </span>
              {busy === p.id ? <Spinner /> : all ? <Check className="h-5 w-5 text-glass" aria-label="Already added" /> : null}
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}
