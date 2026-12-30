import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Check, ChevronRight, ListChecks, ListMinus, ListMusic, Lock, Minus, Plus, Search, Sparkles, Users } from 'lucide-react';
import type { FamilyPlaylist, PlaylistChange, SongPlaylist } from '@tidepool/shared';
import { errorMessage, get, post } from '../lib/api';
import { plural } from '../lib/format';
import { usePlaylistActions } from '../lib/subsonic';
import { toast } from '../state/toast';
import { Artwork } from './Artwork';
import { Button, ErrorNote, Sheet, Spinner, Switch, TextField } from './ui';

/* ------------------------------------------------------------------ which playlists a song is on */

/** Every playlist you can see with its songs, kept so a song's menu knows at once where the song is. */
export const useSongPlaylists = () =>
  useQuery({ queryKey: ['song-playlists'], queryFn: () => get<SongPlaylist[]>('/api/playlists/songs'), staleTime: 5 * 60_000 });

function refresh(qc: QueryClient): void {
  for (const queryKey of [['song-playlists'], ['nd', 'playlist'], ['nd', 'playlists'], ['family']]) void qc.invalidateQueries({ queryKey });
}

/** Changes to what's on a playlist. A removal says so with an Undo. */
export function usePlaylistChanges() {
  const qc = useQueryClient();
  const done = <T,>(r: Promise<T>): Promise<T> => r.finally(() => refresh(qc));
  const undo = (id: string) => done(post<PlaylistChange>('/api/playlists/undo', { undo: id }));
  return {
    change: (songIds: string[], add: string[], remove: string[]) => done(post<PlaylistChange>('/api/playlists/change', { songIds, add, remove })),
    undo,
    /** Takes songs out of the playlist on screen by their place in it, so another copy of a song stays. */
    removeAt: async (playlist: { id: string; name: string }, items: { index: number; songId: string }[]) => {
      const r = await done(post<PlaylistChange>(`/api/playlists/${encodeURIComponent(playlist.id)}/remove`, { items }));
      const n = r.removed[0]?.count ?? 0;
      const u = r.undo;
      toast.success(n > 1 ? `Removed ${n} songs from ${playlist.name}` : `Removed from ${playlist.name}`, {
        duration: 7000,
        ...(u ? { action: { label: 'Undo', onClick: () => void undo(u).catch((err) => toast.error(errorMessage(err))) } } : {}),
      });
    },
  };
}

/** Where a playlist's page is, opened at one of its songs. */
const playlistHref = (p: SongPlaylist, songId: string) =>
  `${p.kind === 'family' ? '/family/playlist' : '/library/playlist'}/${encodeURIComponent(p.id)}?song=${encodeURIComponent(p.copies[songId] ?? songId)}`;

/** One line about a playlist: whose it is or what kind, and how many songs. */
function about(p: SongPlaylist): string {
  const kind = p.kind === 'family' ? 'Family playlist' : p.kind === 'smart' ? 'Smart playlist' : p.kind === 'shared' ? (p.owner ? `By ${p.owner}` : 'Shared') : null;
  return [kind, plural(p.songCount, 'song')].filter(Boolean).join(' · ');
}

/* ------------------------------------------------------------------ the song menu */

function MenuEntry({ icon, label, hint, onClick }: { icon: ReactNode; label: string; hint?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex h-12 items-center gap-3 rounded-2xl px-3 text-left font-semibold hover:bg-surface-2">
      {icon}
      <span className="shrink-0">{label}</span>
      {hint && <span className="ml-auto truncate pl-3 text-sm font-normal text-ink-3">{hint}</span>}
    </button>
  );
}

/**
 * The song menu's playlist entries. They all open the same Playlists sheet; Show says where the
 * song already is. Remove is only there when the song is on a playlist you can change, and not
 * inside a playlist, where the menu has Remove from this playlist.
 */
export function PlaylistMenuItems({ songId, onOpen, inPlaylist = false }: { songId: string; onOpen: () => void; inPlaylist?: boolean }) {
  const lists = useSongPlaylists().data;
  const on = lists?.filter((p) => p.songIds.includes(songId));
  return (
    <>
      <MenuEntry icon={<ListMusic className="h-5 w-5" />} label="Add to a playlist" onClick={onOpen} />
      <MenuEntry icon={<ListChecks className="h-5 w-5" />} label="Show in playlist" hint={on && (on.length === 1 ? on[0]!.name : on.length ? plural(on.length, 'playlist') : 'Not on any yet')} onClick={onOpen} />
      {!inPlaylist && on?.some((p) => p.removable) && <MenuEntry icon={<ListMinus className="h-5 w-5" />} label="Remove from playlist" onClick={onOpen} />}
    </>
  );
}

/* ------------------------------------------------------------------ the Playlists sheet */

/**
 * Everything about these songs and your playlists in one place: the playlists they're on (tap one
 * to open it at the song), the ones they could go on, and a check that adds or removes right away.
 */
export function PlaylistsSheet({ songIds, title, open, onClose }: { songIds: string[]; title?: string; open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Playlists">
      <Playlists songIds={songIds} title={title} onClose={onClose} />
    </Sheet>
  );
}

type Held = 'all' | 'some' | 'none';

function held(p: SongPlaylist, songs: string[]): Held {
  const has = new Set(p.songIds);
  const n = songs.filter((s) => has.has(s)).length;
  return n === 0 ? 'none' : n === songs.length ? 'all' : 'some';
}

function Playlists({ songIds, title, onClose }: { songIds: string[]; title?: string; onClose: () => void }) {
  const navigate = useNavigate();
  const q = useSongPlaylists();
  const { refetch } = q;
  useEffect(() => void refetch(), [refetch]);
  const songs = useMemo(() => [...new Set(songIds)], [songIds]);
  const { change, undo } = usePlaylistChanges();
  const [find, setFind] = useState('');
  const [making, setMaking] = useState(false);

  // What each tapped playlist should be. It shows at once; the server follows, one tap after another.
  const [wanted, setWanted] = useState<Record<string, boolean>>({});
  const [made, setMade] = useState<string[]>([]);
  const jobs = useRef(new Map<string, { want: boolean; is: boolean; undo: string | null; running: boolean }>());
  // Rows keep their place while you tap, so nothing jumps away from under a finger.
  const places = useRef<{ on: Set<string>; recent: string[] }>({ on: new Set(), recent: [] });
  const lists = q.data ?? [];
  if (q.data && !Object.keys(wanted).length && !made.length) {
    places.current = {
      on: new Set(lists.filter((p) => held(p, songs) !== 'none').map((p) => p.id)),
      recent: [...lists].sort((a, b) => (b.changed ?? '').localeCompare(a.changed ?? '') || a.name.localeCompare(b.name)).map((p) => p.id),
    };
  }

  const state = (p: SongPlaylist): Held => (p.id in wanted ? (wanted[p.id] ? 'all' : 'none') : held(p, songs));

  const set = async (p: SongPlaylist, want: boolean) => {
    setWanted((w) => ({ ...w, [p.id]: want }));
    const job = jobs.current.get(p.id) ?? { want, is: !want, undo: null, running: false };
    job.want = want;
    jobs.current.set(p.id, job);
    if (job.running) return;
    job.running = true;
    try {
      while (job.want !== job.is) {
        const to = job.want;
        if (!to) job.undo = (await change(songs, [], [p.id])).undo;
        // Checked again: back to where it was, not to the end.
        else if (job.undo) {
          const u = job.undo;
          job.undo = null;
          await undo(u).catch(() => change(songs, [p.id], []));
        } else await change(songs, [p.id], []);
        job.is = to;
      }
    } catch (err) {
      setWanted((w) => ({ ...w, [p.id]: job.is }));
      toast.error(`Couldn’t change ${p.name}. ${errorMessage(err)}`);
    } finally {
      job.running = false;
    }
  };

  const match = (p: SongPlaylist) => p.name.toLowerCase().includes(find.trim().toLowerCase());
  const on = lists.filter((p) => places.current.on.has(p.id) && match(p));
  // The ones just made first, then the ones used last.
  const rank = (p: SongPlaylist) => places.current.recent.indexOf(p.id);
  const others = lists.filter((p) => !places.current.on.has(p.id) && p.removable && match(p)).sort((a, b) => rank(a) - rank(b));
  const one = songs.length === 1;
  const now = lists.filter((p) => state(p) !== 'none').length;
  const row = (p: SongPlaylist) => (
    <Row
      key={p.id}
      p={p}
      state={state(p)}
      note={
        state(p) === 'some' ? `${songs.filter((s) => p.songIds.includes(s)).length} of these ${songs.length} songs · ${about(p)}` : p.id in wanted ? (wanted[p.id] ? 'Added' : 'Removed') : about(p)
      }
      onToggle={p.removable ? () => void set(p, state(p) !== 'all') : undefined}
      onOpen={() => {
        onClose();
        const has = new Set(p.songIds);
        navigate(playlistHref(p, songs.find((s) => has.has(s)) ?? songs[0]!));
      }}
    />
  );

  return (
    <>
      <p className="-mt-2 mb-3 line-clamp-1 text-ink-2">{one ? title : plural(songs.length, 'song')}</p>
      {q.isLoading && <Spinner className="mx-auto my-6" />}
      {q.isError && !q.data && <ErrorNote error={q.error} retry={() => void q.refetch()} />}
      {q.data && (
        <>
          {lists.length > 8 && (
            <label className="mb-3 flex h-11 items-center gap-2 rounded-full bg-surface-2 px-4">
              <Search className="h-4 w-4 shrink-0 text-ink-3" />
              <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a playlist" aria-label="Find a playlist" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-3" />
            </label>
          )}
          {on.length > 0 ? (
            <Group title={one ? 'On these playlists' : 'Some are on these playlists'}>{on.map(row)}</Group>
          ) : (
            !find && <p className="mb-2 px-1 text-sm text-ink-2">{now ? `Now on ${plural(now, 'playlist')}.` : one ? 'Not on any playlist yet.' : 'None of these are on a playlist yet.'}</p>
          )}
          <Group title={places.current.on.size ? 'Add to another playlist' : 'Add to a playlist'}>
            {making ? (
              <NewPlaylist
                songs={songs}
                onDone={(id) => {
                  setMaking(false);
                  if (id) setMade((m) => [...m, id]);
                }}
              />
            ) : (
              !find && (
                <button type="button" onClick={() => setMaking(true)} className="flex w-full items-center gap-3 rounded-2xl py-1.5 pr-2 pl-1 text-left font-semibold hover:bg-surface-2">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center text-glass">
                    <Plus className="h-6 w-6" />
                  </span>
                  New playlist
                </button>
              )
            )}
            {others.map(row)}
            {find && !on.length && !others.length && <p className="px-1 py-3 text-sm text-ink-2">No playlist called “{find.trim()}”.</p>}
          </Group>
        </>
      )}
      <div className="sticky -bottom-[max(env(safe-area-inset-bottom),1.25rem)] -mx-5 mt-2 -mb-[max(env(safe-area-inset-bottom),1.25rem)] bg-surface px-5 pt-3 pb-[max(env(safe-area-inset-bottom),1.25rem)] sm:-bottom-6 sm:-mb-6 sm:pb-6">
        <Button variant="primary" className="w-full" onClick={onClose}>
          Done
        </Button>
      </div>
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-4" aria-label={title}>
      <h3 className="mb-1 px-1 text-sm font-bold text-ink-3">{title}</h3>
      <div className="grid gap-0.5">{children}</div>
    </section>
  );
}

/** The check adds or removes. The rest of the row opens a playlist the song is on, or adds it to one it isn't. */
function Row({ p, state, note, onToggle, onOpen }: { p: SongPlaylist; state: Held; note: string; onToggle?: () => void; onOpen: () => void }) {
  const on = state !== 'none';
  return (
    <div className="flex items-center rounded-2xl hover:bg-surface-2">
      {onToggle ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={state === 'all' ? true : state === 'some' ? 'mixed' : false}
          aria-label={state === 'all' ? `Remove from ${p.name}` : `Add to ${p.name}`}
          onClick={onToggle}
          className="flex h-14 w-12 shrink-0 items-center justify-center"
        >
          <span className={`flex h-6 w-6 items-center justify-center rounded-full ring-2 transition ${on ? 'bg-glass text-glass-ink ring-glass' : 'ring-line-strong'}`}>
            {state === 'all' ? <Check className="h-4 w-4" strokeWidth={3} /> : state === 'some' ? <Minus className="h-4 w-4" strokeWidth={3} /> : null}
          </span>
        </button>
      ) : (
        <span className="flex h-14 w-12 shrink-0 items-center justify-center text-ink-3" title={p.kind === 'smart' ? 'Fills itself from rules' : 'Only its owner can change it'}>
          {p.kind === 'smart' ? <Sparkles className="h-5 w-5" /> : <Lock className="h-4 w-4" />}
        </span>
      )}
      <button type="button" onClick={on || !onToggle ? onOpen : onToggle} aria-label={on || !onToggle ? `Open ${p.name}` : `Add to ${p.name}`} className="flex min-w-0 flex-1 items-center gap-3 py-1.5 pr-2 text-left">
        {p.coverArt || p.kind !== 'family' ? (
          <Artwork image={p.coverArt ? `nd:${p.coverArt}` : null} size={96} className="h-11 w-11 shrink-0" />
        ) : (
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-glass/15 text-glass">
            <Users className="h-5 w-5" />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="line-clamp-1 font-semibold">{p.name}</span>
          <span className="line-clamp-1 text-sm text-ink-2">{note}</span>
        </span>
        {on && <ChevronRight className="h-5 w-5 shrink-0 text-ink-3" />}
      </button>
    </div>
  );
}

function NewPlaylist({ songs, onDone }: { songs: string[]; onDone: (id: string | null) => void }) {
  const qc = useQueryClient();
  const actions = usePlaylistActions();
  const [name, setName] = useState('');
  const [family, setFamily] = useState(false);
  const [busy, setBusy] = useState(false);
  const make = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    try {
      const id = family ? (await post<FamilyPlaylist>('/api/household/playlists', { name: n, songIds: songs })).id : ((await actions.create(n, songs))?.id ?? null);
      toast.success(`Made ${n}`);
      await qc.refetchQueries({ queryKey: ['song-playlists'] });
      refresh(qc);
      onDone(id);
    } catch (err) {
      toast.error(errorMessage(err));
      setBusy(false);
    }
  };
  return (
    <form className="my-1 grid gap-3 rounded-2xl bg-surface-2 p-3" onSubmit={(e) => void make(e)}>
      <TextField label="New playlist" placeholder="Name it" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />
      <Switch checked={family} onChange={setFamily} label="Family playlist" description="Everyone in the family can play it and add songs." />
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy} disabled={!name.trim()}>
          Make
        </Button>
        <Button variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
