import { useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, CircleAlert, FolderOpen, History, Merge, Music2, RefreshCw, Sparkles, Tag, Trash2, Undo2, Wand2, X } from 'lucide-react';
import type { AlbumGenreRow, DupGroup, GenreOverview, LibOp, LibToolsStatus, Me, MergePlan, PartialAlbum } from '@tidepool/shared';
import { PageTitle } from '../components/Shell';
import { Artwork } from '../components/Artwork';
import { Button, Chip, Empty, ErrorNote, Pills, Sheet, Spinner, Switch } from '../components/ui';
import { errorMessage, get, post, put } from '../lib/api';
import { plural, relative } from '../lib/format';
import { toast } from '../state/toast';

type Tab = 'duplicates' | 'genres' | 'complete' | 'history' | 'setup';

const art = (coverId: string) => `nd:${coverId}`;

interface CompletionData {
  status: { checking: boolean; done: number; total: number; lastRun: string | null };
  partial: PartialAlbum[];
  lossy: (PartialAlbum & { target: string })[];
  libraries: { libraryId: number; name: string; tidarrId: string | null }[];
  tidarrs: { id: string; name: string }[];
}

const useStatus = () => useQuery({ queryKey: ['libtools', 'status'], queryFn: () => get<LibToolsStatus>('/api/libtools/status'), staleTime: 30_000 });

function useOps() {
  return useQuery({
    queryKey: ['libtools', 'ops'],
    queryFn: () => get<LibOp[]>('/api/libtools/ops'),
    refetchInterval: (q) => (q.state.data?.some((o) => o.status === 'running') ? 2000 : false),
  });
}

/** Wait for a background change to finish, then refresh everything it touched. */
function useRunner() {
  const qc = useQueryClient();
  return async (start: () => Promise<LibOp>, done?: string) => {
    try {
      const op = await start();
      toast.info('Working on it. This page updates when it’s done.');
      void qc.invalidateQueries({ queryKey: ['libtools', 'ops'] });
      for (let i = 0; i < 600; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const cur = await get<LibOp>(`/api/libtools/ops/${op.id}`);
        if (cur.status === 'running') continue;
        if (cur.status === 'failed') toast.error(cur.error ?? 'That didn’t work. Nothing was changed.');
        else toast.success(done ?? 'Done.');
        break;
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      void qc.invalidateQueries({ queryKey: ['libtools'] });
      void qc.invalidateQueries({ queryKey: ['nd'] });
    }
  };
}

function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-3xl bg-surface p-4 sm:p-5 ${className}`}>{children}</div>;
}

function Intro({ icon: Icon, children }: { icon: typeof Merge; children: ReactNode }) {
  return (
    <div className="mt-6 flex items-start gap-3 text-ink-2">
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-glass" />
      <p className="max-w-2xl text-[0.95rem]">{children}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ duplicates */

function PlanSheet({ group, targetId, onClose, onMerged }: { group: DupGroup; targetId: string; onClose: () => void; onMerged: () => void }) {
  const ids = group.albums.map((a) => a.id);
  const plan = useQuery({ queryKey: ['libtools', 'plan', group.key, targetId], queryFn: () => post<MergePlan>('/api/libtools/merge/preview', { albumIds: ids, targetId }) });
  const run = useRunner();
  const [busy, setBusy] = useState(false);
  const icon = { move: <ArrowRight className="h-4 w-4 text-glass" />, replace: <Sparkles className="h-4 w-4 text-glass" />, 'remove-duplicate': <Trash2 className="h-4 w-4 text-ink-3" /> };
  return (
    <Sheet open onClose={onClose} title="Merge preview" wide>
      {plan.isLoading && <Spinner className="mx-auto my-10" />}
      {plan.isError && <ErrorNote error={plan.error} retry={() => void plan.refetch()} />}
      {plan.data && (
        <div>
          <div className="flex items-center gap-3">
            <Artwork image={art(plan.data.target.coverId)} size={128} className="h-16 w-16 shrink-0" />
            <div className="min-w-0">
              <p className="line-clamp-1 font-semibold">{plan.data.tags.album}</p>
              <p className="line-clamp-1 text-sm text-ink-2">
                {plan.data.tags.albumArtist}
                {plan.data.tags.year ? ` · ${plan.data.tags.year}` : ''}
                {plan.data.tags.genres.length ? ` · ${plan.data.tags.genres.join(', ')}` : ''}
              </p>
              <p className="text-xs text-ink-3">Every merged song gets these album details.</p>
            </div>
          </div>
          <ul className="mt-5 divide-y divide-line rounded-2xl bg-surface-2">
            {plan.data.actions.map((a) => (
              <li key={a.songId} className="flex items-start gap-3 px-4 py-3">
                <span className="mt-0.5">{icon[a.kind]}</span>
                <div className="min-w-0">
                  <p className="line-clamp-1 font-semibold">{a.title}</p>
                  <p className="text-sm text-ink-2">{a.note}</p>
                </div>
              </li>
            ))}
          </ul>
          {plan.data.warnings.map((w) => (
            <p key={w} className="mt-3 flex gap-2 text-sm text-sand">
              <CircleAlert className="h-4 w-4 shrink-0" /> {w}
            </p>
          ))}
          <p className="mt-4 text-sm text-ink-3">Stars, ratings and playlist spots move with the songs. Removed copies stay in a hidden trash folder for 30 days, and you can undo this from History.</p>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                setBusy(true);
                onClose();
                await run(() => post<LibOp>('/api/libtools/merge', { albumIds: ids, targetId }), `Merged “${group.name}”.`);
                setBusy(false);
                onMerged();
              }}
            >
              <Merge className="h-4 w-4" /> Merge
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

function DupCard({ group, onChanged }: { group: DupGroup; onChanged: () => void }) {
  const [target, setTarget] = useState(group.targetId);
  const [preview, setPreview] = useState(false);
  const single = group.albums.length === 1;
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="line-clamp-1 text-lg font-[680]">{group.name}</p>
          <p className="line-clamp-1 text-sm text-ink-2">{group.artist}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {group.libraryName && <Chip>{group.libraryName}</Chip>}
          {single ? <Chip tone="glass">Songs listed twice</Chip> : group.confidence === 'same' ? <Chip tone="glass">Same album</Chip> : <Chip tone="sand">Different editions?</Chip>}
        </div>
      </div>
      <div className="mt-3 grid gap-2">
        {group.albums.map((a) => (
          <label key={a.id} className={`flex cursor-pointer items-center gap-3 rounded-2xl p-2 ring-1 ring-inset transition ${target === a.id ? 'bg-glass/10 ring-glass/50' : 'ring-line hover:bg-surface-2'}`}>
            {!single && <input type="radio" name={group.key} className="sr-only" checked={target === a.id} onChange={() => setTarget(a.id)} />}
            <Artwork image={art(a.coverId)} size={96} className="h-12 w-12 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="line-clamp-1 font-semibold">{a.name}</p>
              <p className="line-clamp-1 text-sm text-ink-2">
                {a.artist} · {plural(a.songCount, 'song')}
                {a.quality ? ` · ${a.quality}` : ''}
              </p>
            </div>
            {!single && target === a.id && <Chip tone="glass"><Check className="h-3 w-3" /> Keep</Chip>}
          </label>
        ))}
      </div>
      {group.confidence === 'edition' && <p className="mt-3 text-sm text-ink-3">The names differ by an edition note (like “Deluxe”). Merge only if they’re really the same release.</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={async () => {
            await post('/api/libtools/duplicates/dismiss', { key: group.key, dismissed: true });
            onChanged();
          }}
        >
          <X className="h-4 w-4" /> Not a duplicate
        </Button>
        <Button size="sm" variant="primary" onClick={() => setPreview(true)}>
          <Merge className="h-4 w-4" /> {single ? 'Clean up' : 'Preview merge'}
        </Button>
      </div>
      {preview && <PlanSheet group={group} targetId={target} onClose={() => setPreview(false)} onMerged={onChanged} />}
    </Card>
  );
}

function Duplicates() {
  const q = useQuery({ queryKey: ['libtools', 'duplicates'], queryFn: () => get<DupGroup[]>('/api/libtools/duplicates') });
  const run = useRunner();
  const [bulk, setBulk] = useState(false);
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const groups = q.data ?? [];
  const sure = groups.filter((g) => g.confidence === 'same');
  return (
    <div>
      <Intro icon={Merge}>
        Albums Navidrome shows more than once, usually because a song was downloaded before the whole album. Merging moves the stray songs into the album, gives them the album’s details, and keeps the best-quality copy of any song you have twice.
      </Intro>
      {!groups.length ? (
        <Empty title="No duplicates">Every album shows up once. New downloads are checked as they land.</Empty>
      ) : (
        <>
          {sure.length > 1 && (
            <div className="mt-5 flex justify-end">
              <Button
                variant="primary"
                loading={bulk}
                onClick={async () => {
                  setBulk(true);
                  for (const g of sure) await run(() => post<LibOp>('/api/libtools/merge', { albumIds: g.albums.map((a) => a.id), targetId: g.targetId }), `Merged “${g.name}”.`);
                  setBulk(false);
                  void q.refetch();
                }}
              >
                <Merge className="h-4 w-4" /> Merge all {sure.length} same-album pairs
              </Button>
            </div>
          )}
          <div className="mt-5 grid gap-3 lg:grid-cols-2">
            {groups.map((g) => (
              <DupCard key={g.key} group={g} onChanged={() => void q.refetch()} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ genres */

function GenreInput({ value, onChange, options, placeholder = 'Genre' }: { value: string; onChange: (v: string) => void; options: string[]; placeholder?: string }) {
  const id = useMemo(() => `g-${Math.random().toString(36).slice(2)}`, []);
  return (
    <>
      <input
        list={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-10 w-full min-w-0 rounded-full border border-line-strong bg-surface-2 px-4 text-sm text-ink placeholder:text-ink-3 focus:border-glass focus:outline-none"
      />
      <datalist id={id}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </>
  );
}

function SuggestionRow({ names, to: initial, songs, all, onRun }: { names: string[]; to: string; songs: number; all: string[]; onRun: (from: string[], to: string) => Promise<void> }) {
  const [to, setTo] = useState(initial);
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {names.map((n) => (
          <Chip key={n}>{n}</Chip>
        ))}
        <ArrowRight className="h-4 w-4 text-ink-3" />
      </div>
      <div className="flex w-full items-center gap-2 sm:w-auto">
        <div className="w-full sm:w-44">
          <GenreInput value={to} onChange={setTo} options={all} />
        </div>
        <Button size="sm" variant="primary" disabled={!to.trim()} onClick={() => void onRun(names, to.trim())}>
          Fix {plural(songs, 'song')}
        </Button>
      </div>
    </li>
  );
}

function MissingRow({ row, all, onRun }: { row: AlbumGenreRow; all: string[]; onRun: (ids: string[], genres: string[]) => Promise<void> }) {
  const [value, setValue] = useState(row.suggested.join(', '));
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <Link to={`/library/album/${row.id}`} className="flex min-w-0 flex-1 items-center gap-3">
        <Artwork image={art(row.coverId)} size={80} className="h-10 w-10 shrink-0" />
        <div className="min-w-0">
          <p className="line-clamp-1 font-semibold">{row.name}</p>
          <p className="line-clamp-1 text-sm text-ink-2">
            {row.artist}
            {row.suggestedFrom ? ` · suggested from ${row.suggestedFrom}` : ''}
          </p>
        </div>
      </Link>
      <div className="flex w-full items-center gap-2 sm:w-auto">
        <div className="w-full sm:w-52">
          <GenreInput value={value} onChange={setValue} options={all} placeholder="Genre, or two with a comma" />
        </div>
        <Button size="sm" variant="primary" disabled={!value.trim()} onClick={() => void onRun([row.id], value.split(',').map((g) => g.trim()).filter(Boolean))}>
          Set
        </Button>
      </div>
    </li>
  );
}

function Genres() {
  const qc = useQueryClient();
  const ov = useQuery({ queryKey: ['libtools', 'genres'], queryFn: () => get<GenreOverview>('/api/libtools/genres') });
  const missing = useQuery({ queryKey: ['libtools', 'genres', 'missing'], queryFn: () => get<AlbumGenreRow[]>('/api/libtools/genres/missing'), enabled: !!ov.data?.albumsWithoutGenre });
  const run = useRunner();
  const [filter, setFilter] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [to, setTo] = useState('');
  const [remember, setRemember] = useState(true);
  if (ov.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (ov.isError) return <ErrorNote error={ov.error} retry={() => void ov.refetch()} />;
  const data = ov.data!;
  const all = data.genres.map((g) => g.name);
  const refresh = () => {
    setPicked(new Set());
    setTo('');
    void qc.invalidateQueries({ queryKey: ['libtools', 'genres'] });
  };
  const change = async (from: string[], target: string, rememberIt = true) => {
    await run(() => post<LibOp>('/api/libtools/genres/change', { from, to: target, remember: rememberIt }), target ? `Genres changed to “${target}”.` : 'Genre removed.');
    refresh();
  };
  const setAlbums = async (ids: string[], genres: string[]) => {
    await run(() => post<LibOp>('/api/libtools/genres/albums', { albumIds: ids, genres }), 'Genre set.');
    refresh();
  };
  const shown = data.genres.filter((g) => g.name.toLowerCase().includes(filter.toLowerCase()));
  return (
    <div>
      <Intro icon={Tag}>
        Genres are written into the music files themselves, so they’re right in Navidrome and every app. Fixes you make here are remembered and applied to new downloads automatically.
      </Intro>

      {data.suggestions.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-lg font-[680]">Suggested clean-ups</h2>
          <ul className="divide-y divide-line rounded-3xl bg-surface">
            {data.suggestions.map((s) => (
              <SuggestionRow key={s.names.join('|')} {...s} all={all} onRun={(from, target) => change(from, target)} />
            ))}
          </ul>
        </section>
      )}

      {data.albumsWithoutGenre > 0 && (
        <section className="mt-8">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-[680]">{plural(data.albumsWithoutGenre, 'album')} without a genre</h2>
            {!!missing.data?.some((m) => m.suggested.length) && (
              <Button
                size="sm"
                onClick={async () => {
                  const withSuggestion = (missing.data ?? []).filter((m) => m.suggested.length);
                  const bySet = new Map<string, string[]>();
                  for (const m of withSuggestion) bySet.set(m.suggested.join('|'), [...(bySet.get(m.suggested.join('|')) ?? []), m.id]);
                  for (const [g, ids] of bySet) await setAlbums(ids, g.split('|'));
                }}
              >
                <Wand2 className="h-4 w-4" /> Use all suggestions
              </Button>
            )}
          </div>
          {missing.isLoading ? (
            <Spinner className="mx-auto my-6" />
          ) : (
            <ul className="divide-y divide-line rounded-3xl bg-surface">
              {(missing.data ?? []).map((m) => (
                <MissingRow key={m.id} row={m} all={all} onRun={setAlbums} />
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="mt-8">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-lg font-[680]">All genres</h2>
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter"
            className="h-10 w-48 rounded-full border border-line-strong bg-surface px-4 text-sm focus:border-glass focus:outline-none"
          />
        </div>
        {picked.size > 0 && (
          <div className="sticky top-2 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-3xl bg-surface-2 p-3 shadow-lg ring-1 ring-line-strong">
            <span className="px-1 text-sm font-semibold">{plural(picked.size, 'genre')} selected</span>
            <div className="w-full sm:w-56">
              <GenreInput value={to} onChange={setTo} options={all} placeholder={picked.size > 1 ? 'Merge into…' : 'Rename to…'} />
            </div>
            <label className="flex items-center gap-2 text-sm text-ink-2">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="accent-[var(--color-glass)]" /> Remember for new music
            </label>
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="danger" onClick={() => void change([...picked], '', remember)}>
                <Trash2 className="h-4 w-4" /> Remove
              </Button>
              <Button size="sm" variant="primary" disabled={!to.trim()} onClick={() => void change([...picked], to.trim(), remember)}>
                <Check className="h-4 w-4" /> Apply
              </Button>
            </div>
          </div>
        )}
        <ul className="divide-y divide-line rounded-3xl bg-surface">
          {shown.map((g) => (
            <li key={g.id}>
              <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-surface-2/60">
                <input
                  type="checkbox"
                  checked={picked.has(g.name)}
                  onChange={(e) => {
                    const next = new Set(picked);
                    if (e.target.checked) next.add(g.name);
                    else next.delete(g.name);
                    setPicked(next);
                  }}
                  className="h-4 w-4 accent-[var(--color-glass)]"
                />
                <span className="min-w-0 flex-1 truncate font-semibold">{g.name}</span>
                <span className="text-sm text-ink-3 numeric">
                  {plural(g.albums, 'album')} · {plural(g.songs, 'song')}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </section>

      {data.rules.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-2 text-lg font-[680]">Rules for new music</h2>
          <ul className="divide-y divide-line rounded-3xl bg-surface">
            {data.rules.map((r) => (
              <li key={r.from} className="flex items-center gap-3 px-4 py-2.5">
                <Chip>{r.from}</Chip>
                <ArrowRight className="h-4 w-4 text-ink-3" />
                {r.to ? <Chip tone="glass">{r.to}</Chip> : <span className="text-sm text-ink-3">removed</span>}
                <button
                  type="button"
                  className="ml-auto text-sm text-ink-3 hover:text-coral"
                  onClick={async () => {
                    await put('/api/libtools/genres/rules', { from: r.from, to: null });
                    void ov.refetch();
                  }}
                >
                  Forget
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ complete & upgrade */

function AlbumPickList({ items, label, action, render, onGet }: { items: PartialAlbum[]; label: string; action: string; render: (a: PartialAlbum) => ReactNode; onGet: (ids: string[]) => Promise<void> }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const open = items.filter((a) => !a.requested);
  return (
    <section className="mt-6">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-lg font-[680]">{label}</h2>
        {open.length > 0 && (
          <Button size="sm" variant={picked.size ? 'primary' : 'secondary'} onClick={() => void onGet(picked.size ? [...picked] : open.map((a) => a.albumId)).then(() => setPicked(new Set()))}>
            {action} {picked.size ? plural(picked.size, 'album') : `all ${open.length}`}
          </Button>
        )}
      </div>
      <ul className="divide-y divide-line rounded-3xl bg-surface">
        {items.map((a) => (
          <li key={a.albumId} className="flex items-center gap-3 px-4 py-2.5">
            <input
              type="checkbox"
              disabled={a.requested}
              aria-label={`Select ${a.name}`}
              checked={picked.has(a.albumId)}
              onChange={(e) => {
                const next = new Set(picked);
                if (e.target.checked) next.add(a.albumId);
                else next.delete(a.albumId);
                setPicked(next);
              }}
              className="h-4 w-4 accent-[var(--color-glass)]"
            />
            <Link to={`/library/album/${a.albumId}`} className="flex min-w-0 flex-1 items-center gap-3">
              <Artwork image={art(a.coverId)} size={80} className="h-10 w-10 shrink-0" />
              <div className="min-w-0">
                <p className="line-clamp-1 font-semibold">{a.name}</p>
                <p className="line-clamp-1 text-sm text-ink-2">{a.artist}</p>
              </div>
            </Link>
            {render(a)}
            {a.requested ? (
              <Chip tone="glass">On its way</Chip>
            ) : (
              <Button size="sm" onClick={() => void onGet([a.albumId])}>
                {action}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Complete({ status }: { status: LibToolsStatus }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['libtools', 'completion'],
    queryFn: () => get<CompletionData>('/api/libtools/completion'),
    refetchInterval: (s) => (s.state.data?.status.checking ? 3000 : false),
  });
  const lyrics = useQuery({ queryKey: ['libtools', 'lyrics'], queryFn: () => get<{ running: boolean; done: number; found: number; total: number; lastRun: string | null; enabled: boolean }>('/api/libtools/lyrics'), refetchInterval: (s) => (s.state.data?.running ? 3000 : false) });
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const d = q.data!;
  const getAlbums = async (ids: string[]) => {
    try {
      const r = await post<{ requested: number; errors: string[] }>('/api/libtools/completion/get', { albumIds: ids });
      if (r.requested) toast.success(`${plural(r.requested, 'album')} on the way. They’ll be merged in when they land.`);
      if (r.errors[0]) toast.error(r.errors[0]);
    } catch (err) {
      toast.error(errorMessage(err));
    }
    void qc.invalidateQueries({ queryKey: ['libtools', 'completion'] });
  };
  return (
    <div>
      <Intro icon={Sparkles}>
        Tidepool matches your albums to Tidal to find ones you only have part of, and ones that are only in lossy quality (MP3 or AAC). Getting them downloads the full album; when it lands, it’s merged in and the better copy of each song is kept.
      </Intro>
      <Card className="mt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink-2">
            {d.status.checking ? `Checking albums against Tidal… ${d.status.done} of ${d.status.total}` : d.status.lastRun ? `Last checked ${relative(d.status.lastRun)}. A few hundred albums are checked each night.` : 'Not checked yet.'}
          </p>
          <Button size="sm" loading={d.status.checking} onClick={async () => { await post('/api/libtools/completion/check'); void q.refetch(); }}>
            <RefreshCw className="h-4 w-4" /> Check now
          </Button>
        </div>
        {d.libraries.length > 1 && d.tidarrs.length > 1 && (
          <div className="mt-4 grid gap-2">
            {d.libraries.map((l) => (
              <label key={l.libraryId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-ink-2">Downloads for {l.name} go through</span>
                <select
                  value={l.tidarrId ?? ''}
                  onChange={async (e) => { await put('/api/libtools/completion/tidarr', { libraryId: l.libraryId, tidarrId: e.target.value || null }); void q.refetch(); }}
                  className="h-9 rounded-full border border-line-strong bg-surface-2 px-3 text-sm"
                >
                  {d.tidarrs.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}
      </Card>
      {d.partial.length > 0 ? (
        <AlbumPickList items={d.partial} label="Albums you only have part of" action="Get the rest" onGet={getAlbums} render={(a) => <span className="hidden text-sm text-ink-3 numeric sm:inline">{a.have} of {a.total}</span>} />
      ) : (
        <p className="mt-6 text-ink-2">No partial albums found{d.status.lastRun ? '' : ' yet'}.</p>
      )}
      {d.lossy.length > 0 && <AlbumPickList items={d.lossy} label="Albums to upgrade to lossless" action="Upgrade" onGet={getAlbums} render={(a) => <Chip tone="sand">{a.quality}</Chip>} />}

      <section className="mt-8">
        <h2 className="mb-2 text-lg font-[680]">Missing lyrics</h2>
        <Card>
          <p className="text-sm text-ink-2">
            Lyrics come from LRCLIB (free) and are saved next to each song as a .lrc file, synced when available.{' '}
            {lyrics.data?.running ? `Looking… ${lyrics.data.done} of ${lyrics.data.total}, ${lyrics.data.found} found.` : lyrics.data?.lastRun ? `Last run ${relative(lyrics.data.lastRun)}.` : ''}
          </p>
          <div className="mt-3 flex justify-end">
            <Button size="sm" disabled={!status.fillLyrics} loading={lyrics.data?.running} onClick={async () => { await post('/api/libtools/lyrics/run'); void lyrics.refetch(); }}>
              <Music2 className="h-4 w-4" /> Find missing lyrics now
            </Button>
          </div>
        </Card>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ history */

function HistoryTab() {
  const q = useOps();
  const run = useRunner();
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const ops = q.data ?? [];
  if (!ops.length) return <Empty title="No changes yet">Merges and genre fixes show up here, and you can undo any of them for 30 days.</Empty>;
  return (
    <div>
      <Intro icon={History}>Every change to your music files, newest first. Undo puts the files back exactly as they were.</Intro>
      <ul className="mt-5 divide-y divide-line rounded-3xl bg-surface">
        {ops.map((o) => (
          <li key={o.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{o.summary}</p>
              <p className="text-sm text-ink-2">
                {relative(o.createdAt)}
                {o.auto ? ' · automatically, after a download' : o.by ? ` · ${o.by}` : ''}
                {o.files ? ` · ${plural(o.files, 'file change')}` : ''}
              </p>
              {o.error && <p className="text-sm text-coral">{o.error}</p>}
            </div>
            {o.status === 'running' && <Chip tone="sand"><Spinner className="h-3 w-3" /> Working</Chip>}
            {o.status === 'undone' && <Chip>Undone</Chip>}
            {o.status === 'failed' && <Chip tone="coral">Didn’t finish, rolled back</Chip>}
            {o.canUndo && (
              <Button size="sm" variant="ghost" onClick={() => void run(() => post<LibOp>(`/api/libtools/ops/${o.id}/undo`), 'Undone.')}>
                <Undo2 className="h-4 w-4" /> Undo
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ setup */

function Setup({ status, me }: { status: LibToolsStatus; me: Me }) {
  const qc = useQueryClient();
  const save = async (body: Record<string, unknown>, path = '/api/libtools/options') => {
    try {
      const next = await put<LibToolsStatus>(path, body);
      qc.setQueryData(['libtools', 'status'], next);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  return (
    <div>
      <Intro icon={FolderOpen}>Library tools edit your music files, so Tidepool needs to see the same folders Navidrome reads.</Intro>
      {!status.mounted && (
        <Card className="mt-5">
          <p className="font-semibold">Add your music folder to the Tidepool container</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-ink-2">
            <li>In Unraid, open Docker, click Tidepool, then Edit.</li>
            <li>Click “Add another Path”. Container path: <code className="rounded bg-surface-2 px-1">{status.mediaDir}</code>. Host path: the share that holds all your music folders (for example <code className="rounded bg-surface-2 px-1">/mnt/user/Media</code>). Access: Read/Write.</li>
            <li>Apply, then come back here. Tidepool works out which folder belongs to which library.</li>
          </ol>
        </Card>
      )}
      {status.folders.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-lg font-[680]">Libraries</h2>
          <ul className="divide-y divide-line rounded-3xl bg-surface">
            {status.folders.map((f) => (
              <li key={f.libraryId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{f.name}</p>
                  <p className="text-sm text-ink-2">Navidrome reads {f.navidromePath} · {plural(f.songs, 'song')}</p>
                </div>
                <select
                  value={f.folder ?? ''}
                  disabled={!me.adminNetwork || !status.mounted}
                  onChange={(e) => void save({ libraryId: f.libraryId, folder: e.target.value || null }, '/api/libtools/folders')}
                  className="h-10 max-w-full rounded-full border border-line-strong bg-surface-2 px-3 text-sm"
                >
                  <option value="">Not linked</option>
                  {status.candidates.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                {f.folder ? <Chip tone="glass"><Check className="h-3 w-3" /> {f.detected ? 'Found' : 'Linked'}</Chip> : <Chip tone="coral">Needs a folder</Chip>}
              </li>
            ))}
          </ul>
          {!me.adminNetwork && <p className="mt-2 text-sm text-ink-3">Folders can only be changed from your home network.</p>}
        </section>
      )}
      <Card className="mt-6">
        <Switch checked={status.autoMerge} onChange={(v) => void save({ autoMerge: v })} label="Merge split albums after downloads" description="When a download lands next to songs you already had from that album, fold them into one album automatically. Every merge can be undone." />
        <Switch checked={status.autoGenreRules} onChange={(v) => void save({ autoGenreRules: v })} label="Apply genre rules to new music" description="Use the genre fixes you’ve made on everything that downloads from now on." />
        <Switch checked={status.fillLyrics} onChange={(v) => void save({ fillLyrics: v })} label="Fill in missing lyrics" description="Nightly, and right after each download." />
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ page */

export function LibraryTools({ me }: { me: Me }) {
  const [params, setParams] = useSearchParams();
  const st = useStatus();
  const ready = !!st.data?.ready;
  const tab = (params.get('tab') as Tab) || (ready || st.isLoading ? 'duplicates' : 'setup');
  if (!me.isAdmin) return <Empty title="Admins only">Ask an admin to tidy the library.</Empty>;
  return (
    <div className="pt-2 lg:pt-0">
      <PageTitle>Fix library</PageTitle>
      <Pills
        value={tab}
        onChange={(t) => setParams(t === 'duplicates' ? {} : { tab: t }, { replace: true })}
        options={[
          { value: 'duplicates', label: 'Duplicates' },
          { value: 'genres', label: 'Genres' },
          { value: 'complete', label: 'Complete & upgrade' },
          { value: 'history', label: 'History' },
          { value: 'setup', label: 'Setup' },
        ]}
      />
      {st.isLoading && <Spinner className="mx-auto mt-10" />}
      {st.isError && <ErrorNote error={st.error} retry={() => void st.refetch()} />}
      {st.data && !ready && tab !== 'setup' && tab !== 'history' && (
        <Card className="mt-6">
          <p className="font-semibold">One step first</p>
          <p className="mt-1 text-sm text-ink-2">{st.data.message}</p>
          <Button size="sm" className="mt-3" onClick={() => setParams({ tab: 'setup' })}>
            Open setup
          </Button>
        </Card>
      )}
      {st.data && (ready || tab === 'setup' || tab === 'history') && (
        <>
          {tab === 'duplicates' && <Duplicates />}
          {tab === 'genres' && <Genres />}
          {tab === 'complete' && <Complete status={st.data} />}
          {tab === 'history' && <HistoryTab />}
          {tab === 'setup' && <Setup status={st.data} me={me} />}
        </>
      )}
    </div>
  );
}
