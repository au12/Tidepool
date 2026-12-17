import { useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, ChevronDown, FolderOpen, History, Merge, Music2, Redo2, RefreshCw, Sparkles, Tag, Trash2, Undo2, Wand2, X } from 'lucide-react';
import type { AlbumGenreRow, DupGroup, GenreOverview, LibOp, LibOpFile, LibToolsStatus, Me, MergePlan, PartialAlbum, TagEditPlan } from '@tidepool/shared';
import { AlbumRow, MergePlanView, show, TagPlanView, useRunner, Warnings } from '../components/LibraryFix';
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

function PlanSheet({ group, albumIds, targetId, moveFiles, onClose, onMerged }: { group: DupGroup; albumIds: string[]; targetId: string; moveFiles: boolean; onClose: () => void; onMerged: () => void }) {
  const plan = useQuery({ queryKey: ['libtools', 'plan', group.key, ...albumIds, targetId, moveFiles], queryFn: () => post<MergePlan>('/api/libtools/merge/preview', { albumIds, targetId, moveFiles }) });
  const run = useRunner();
  const [busy, setBusy] = useState(false);
  return (
    <Sheet open onClose={onClose} title="Preview: nothing has changed yet" wide>
      {plan.isLoading && <Spinner className="mx-auto my-10" />}
      {plan.isError && <ErrorNote error={plan.error} retry={() => void plan.refetch()} />}
      {plan.data && <MergePlanView plan={plan.data} />}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          loading={busy}
          disabled={!plan.data}
          onClick={async () => {
            setBusy(true);
            onClose();
            await run(() => post<LibOp>('/api/libtools/merge', { albumIds, targetId, moveFiles }), `Fixed “${group.name}”.`);
            setBusy(false);
            onMerged();
          }}
        >
          <Merge className="h-4 w-4" /> {group.albums.length === 1 ? 'Clean up' : 'Merge'}
        </Button>
      </div>
    </Sheet>
  );
}

/** The choices on one card, kept by the page so Fix all uses exactly what each card shows. */
interface Choice {
  include: string[];
  targetId: string;
}

function DupCard({ group, choice, setChoice, moveFiles, onChanged }: { group: DupGroup; choice: Choice; setChoice: (c: Choice) => void; moveFiles: boolean; onChanged: () => void }) {
  const [preview, setPreview] = useState(false);
  const single = group.albums.length === 1;
  const included = new Set(choice.include);
  const canMerge = single || included.size >= 2;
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
      {group.reasons.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-sm text-ink-2">
          {group.reasons.map((r) => (
            <li key={r} className="flex gap-1.5">
              <span className="text-ink-3">•</span> {r}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 grid gap-2">
        {group.albums.map((a) => {
          const on = single || included.has(a.id);
          const keep = choice.targetId === a.id;
          return (
            <AlbumRow key={a.id} album={a} active={on && keep}>
              {!single && (
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-2">
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={keep}
                      onChange={(e) => {
                        const next = new Set(included);
                        if (e.target.checked) next.add(a.id);
                        else next.delete(a.id);
                        setChoice({ ...choice, include: group.albums.map((x) => x.id).filter((id) => next.has(id)) });
                      }}
                      className="h-4 w-4 accent-[var(--color-glass)]"
                    />
                    Merge
                  </label>
                  {keep ? (
                    <Chip tone="glass"><Check className="h-3 w-3" /> Keep tags</Chip>
                  ) : (
                    <button
                      type="button"
                      className="text-xs font-semibold text-glass"
                      onClick={() => setChoice({ targetId: a.id, include: group.albums.map((x) => x.id).filter((id) => id === a.id || included.has(id)) })}
                    >
                      Keep these tags
                    </button>
                  )}
                </div>
              )}
            </AlbumRow>
          );
        })}
      </div>
      {group.confidence === 'edition' && <p className="mt-3 text-sm text-ink-3">The names differ by an edition note (like “Deluxe”). Those are left unticked: merge only if they’re really the same release.</p>}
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
        <Button size="sm" variant="primary" disabled={!canMerge} onClick={() => setPreview(true)}>
          <Merge className="h-4 w-4" /> Preview fix
        </Button>
      </div>
      {preview && <PlanSheet group={group} albumIds={single ? [group.albums[0]!.id] : choice.include} targetId={choice.targetId} moveFiles={moveFiles} onClose={() => setPreview(false)} onMerged={onChanged} />}
    </Card>
  );
}

function FixAllSheet({ groups, choices, moveFiles, onClose, onDone }: { groups: DupGroup[]; choices: Record<string, Choice>; moveFiles: boolean; onClose: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const ready = groups.filter((g) => g.albums.length === 1 || (choices[g.key]?.include.length ?? 0) >= 2);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const chosen = ready.filter((g) => !skip.has(g.key));
  const go = async () => {
    setBusy(true);
    try {
      const res = await post<{ batchId: string; ops: LibOp[]; errors: string[] }>('/api/libtools/merge/all', {
        moveFiles,
        groups: chosen.map((g) => ({ albumIds: g.albums.length === 1 ? [g.albums[0]!.id] : choices[g.key]!.include, targetId: choices[g.key]?.targetId ?? g.targetId })),
      });
      onClose();
      toast.info(`Fixing ${plural(res.ops.length, 'album')}, one at a time. You can leave this page.`);
      for (let i = 0; i < 2400; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const ops = await get<LibOp[]>('/api/libtools/ops');
        const mine = ops.filter((o) => o.batchId === res.batchId);
        if (mine.some((o) => o.status === 'running')) continue;
        const failed = mine.filter((o) => o.status === 'failed').length;
        toast.success(`Fixed ${plural(mine.length - failed, 'album')}${failed ? `, ${failed} didn’t work and were put back` : ''}.`, {
          duration: 12_000,
          action: { label: 'Undo all', onClick: () => void post('/api/libtools/batches/' + res.batchId + '/undo').then(() => toast.info('Undoing them all…')).catch((err) => toast.error(errorMessage(err))) },
        });
        break;
      }
      if (res.errors[0]) toast.error(res.errors[0]);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ['libtools'] });
      void qc.invalidateQueries({ queryKey: ['nd'] });
      onDone();
    }
  };
  return (
    <Sheet open onClose={onClose} title="Fix all: check the list" wide>
      <p className="text-sm text-ink-2">
        These are fixed one after another, exactly as each card is set (which albums, whose tags). Untick any you’re not sure about. Use Preview fix on a card to see every song first. They’re one batch in History, so Undo all puts every one back.
      </p>
      <ul className="mt-4 max-h-[50dvh] divide-y divide-line overflow-y-auto rounded-2xl bg-surface-2">
        {ready.map((g) => {
          const c = choices[g.key];
          const keep = g.albums.find((a) => a.id === (c?.targetId ?? g.targetId));
          return (
            <li key={g.key}>
              <label className="flex cursor-pointer items-start gap-3 px-4 py-2.5">
                <input
                  type="checkbox"
                  checked={!skip.has(g.key)}
                  onChange={(e) => {
                    const next = new Set(skip);
                    if (e.target.checked) next.delete(g.key);
                    else next.add(g.key);
                    setSkip(next);
                  }}
                  className="mt-1 h-4 w-4 accent-[var(--color-glass)]"
                />
                <span className="min-w-0">
                  <span className="line-clamp-1 font-semibold">{g.name}</span>
                  <span className="line-clamp-1 text-sm text-ink-2">
                    {g.artist} · {g.albums.length === 1 ? 'remove repeated songs' : `${c?.include.length ?? 0} copies into one, tags from ${keep?.songCount ?? '?'}-song copy`}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {ready.length < groups.length && <p className="mt-3 text-sm text-ink-3">{plural(groups.length - ready.length, 'card')} with only one album ticked are left out.</p>}
      <p className="mt-3 text-sm text-ink-3">{moveFiles ? 'Files go into one folder per album, named just the album name.' : 'Only tags change; files stay where they are.'}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={!chosen.length} onClick={() => void go()}>
          <Merge className="h-4 w-4" /> Fix {plural(chosen.length, 'album')}
        </Button>
      </div>
    </Sheet>
  );
}

function Duplicates() {
  const q = useQuery({ queryKey: ['libtools', 'duplicates'], queryFn: () => get<DupGroup[]>('/api/libtools/duplicates') });
  const [edits, setEdits] = useState<Record<string, Choice>>({});
  const [moveFiles, setMoveFiles] = useState(true);
  const [fixAll, setFixAll] = useState(false);
  const [filter, setFilter] = useState<'all' | 'same' | 'edition'>('all');
  const groups = q.data ?? [];
  const choices = useMemo(() => {
    const out: Record<string, Choice> = {};
    for (const g of groups) out[g.key] = edits[g.key] ?? { include: g.include.length ? g.include : [g.targetId], targetId: g.targetId };
    return out;
  }, [groups, edits]);
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const shown = groups.filter((g) => filter === 'all' || g.confidence === filter);
  const editions = groups.filter((g) => g.confidence === 'edition').length;
  return (
    <div>
      <Intro icon={Merge}>
        Albums Navidrome shows more than once. This is only a list: nothing changes until you press a button. Each card says why Navidrome split the album. Merging gives every song the same album details (name, album artist, dates, MusicBrainz ids), so Navidrome shows one album, and keeps the better copy of any song you have twice.
      </Intro>
      {!groups.length ? (
        <Empty title="No split albums">Every album shows up once. Use Merge with another album on an album page if you spot one.</Empty>
      ) : (
        <>
          <Card className="mt-5">
            <div className="flex flex-wrap items-center gap-3">
              <p className="min-w-0 flex-1 text-sm text-ink-2">
                {plural(groups.length, 'album')} flagged{editions ? `, ${editions} ${editions === 1 ? 'looks' : 'look'} like different editions` : ''}.
              </p>
              {editions > 0 && (
                <Pills
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: 'all', label: 'All' },
                    { value: 'same', label: 'Same name' },
                    { value: 'edition', label: 'Editions' },
                  ]}
                />
              )}
              <Button variant="primary" size="sm" onClick={() => setFixAll(true)}>
                <Merge className="h-4 w-4" /> Fix all…
              </Button>
            </div>
            <Switch checked={moveFiles} onChange={setMoveFiles} label="Put each album’s files in one folder" description="Named just the album name (no [5RA0e1] or year tags). Off: only the tags change." />
          </Card>
          <div className="mt-5 grid gap-3 lg:grid-cols-2">
            {shown.map((g) => (
              <DupCard key={g.key} group={g} choice={choices[g.key]!} setChoice={(c) => setEdits({ ...edits, [g.key]: c })} moveFiles={moveFiles} onChanged={() => void q.refetch()} />
            ))}
          </div>
          {fixAll && <FixAllSheet groups={shown} choices={choices} moveFiles={moveFiles} onClose={() => setFixAll(false)} onDone={() => void q.refetch()} />}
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
  const [remember, setRemember] = useState(false);
  const [pending, setPending] = useState<GenreChange | null>(null);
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
    setPending({ kind: 'change', from, to: target, remember: rememberIt });
  };
  const setAlbums = async (ids: string[], genres: string[]) => {
    setPending({ kind: 'albums', groups: [{ ids, genres }] });
  };
  const confirmPending = async () => {
    const p = pending;
    setPending(null);
    if (!p) return;
    if (p.kind === 'change') await run(() => post<LibOp>('/api/libtools/genres/change', { from: p.from, to: p.to, remember: p.remember }), p.to ? `Genres changed to “${p.to}”.` : 'Genre removed.');
    else for (const g of p.groups) await run(() => post<LibOp>('/api/libtools/genres/albums', { albumIds: g.ids, genres: g.genres }), `Genre set to ${g.genres.join(', ')}.`);
    refresh();
  };
  const shown = data.genres.filter((g) => g.name.toLowerCase().includes(filter.toLowerCase()));
  return (
    <div>
      <Intro icon={Tag}>
        Genres are written into the music files themselves, so they’re right in Navidrome and every app. To choose an album’s or artist’s genres from MusicBrainz suggestions, use the tag button on its page. Renames you choose to remember can be applied to new downloads (Setup, off by default).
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
                  setPending({ kind: 'albums', groups: [...bySet].map(([g, ids]) => ({ ids, genres: g.split('|') })) });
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
      {pending && <GenreConfirm change={pending} overview={data} missing={missing.data ?? []} onClose={() => setPending(null)} onConfirm={() => void confirmPending()} />}
    </div>
  );
}

type GenreChange = { kind: 'change'; from: string[]; to: string; remember: boolean } | { kind: 'albums'; groups: { ids: string[]; genres: string[] }[] };

/** The dry run for a genre change: what changes on how many songs, before anything is written. */
function GenreConfirm({ change, overview, missing, onClose, onConfirm }: { change: GenreChange; overview: GenreOverview; missing: AlbumGenreRow[]; onClose: () => void; onConfirm: () => void }) {
  const single = change.kind === 'albums' && change.groups.length === 1 ? change.groups[0]! : null;
  const plan = useQuery({
    queryKey: ['libtools', 'genre-plan', single?.ids, single?.genres],
    queryFn: () => post<TagEditPlan>('/api/libtools/genres/albums/preview', { albumIds: single!.ids, genres: single!.genres }),
    enabled: !!single,
  });
  const names = new Map(missing.map((m) => [m.id, `${m.name} · ${m.artist}`]));
  const songs = change.kind === 'change' ? overview.genres.filter((g) => change.from.includes(g.name)).reduce((n, g) => n + g.songs, 0) : 0;
  return (
    <Sheet open onClose={onClose} title="Preview: nothing has changed yet" wide>
      {change.kind === 'change' && (
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            {change.from.map((g) => (
              <Chip key={g}>{g}</Chip>
            ))}
            <ArrowRight className="h-4 w-4 text-ink-3" />
            {change.to ? <Chip tone="glass">{change.to}</Chip> : <span className="text-sm text-ink-3">removed</span>}
          </div>
          <p className="mt-3 text-sm text-ink-2">
            Changes the genre tag in {plural(songs, 'song')}. Other genres on those songs stay.{change.remember ? ' Remembered for new music (only used if that’s turned on in Setup).' : ''}
          </p>
        </div>
      )}
      {single && (
        <>
          {plan.isLoading && <Spinner className="mx-auto my-8" />}
          {plan.isError && <ErrorNote error={plan.error} retry={() => void plan.refetch()} />}
          {plan.data && <TagPlanView plan={plan.data} />}
        </>
      )}
      {change.kind === 'albums' && !single && (
        <ul className="max-h-[50dvh] divide-y divide-line overflow-y-auto rounded-2xl bg-surface-2">
          {change.groups.flatMap((g) =>
            g.ids.map((id) => (
              <li key={id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                <span className="min-w-0 truncate">{names.get(id) ?? id}</span>
                <span className="font-semibold">{g.genres.join(', ')}</span>
              </li>
            )),
          )}
        </ul>
      )}
      <p className="mt-4 text-sm text-ink-3">Every file is checked after it’s written, and you can undo this from History.</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!!single && !plan.data?.songs.length} onClick={onConfirm}>
          <Check className="h-4 w-4" /> Apply
        </Button>
      </div>
    </Sheet>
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

function OpDetails({ op }: { op: LibOp }) {
  const q = useQuery({ queryKey: ['libtools', 'op-files', op.id], queryFn: () => get<LibOpFile[]>(`/api/libtools/ops/${op.id}/files`) });
  if (q.isLoading) return <Spinner className="my-3" />;
  if (q.isError) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const files = q.data ?? [];
  if (!files.length) return <p className="mt-2 text-sm text-ink-3">No files were changed.</p>;
  const verb = { retag: 'Tags', move: 'Moved', trash: 'To trash' };
  return (
    <ul className="mt-2 max-h-80 space-y-2 overflow-y-auto rounded-2xl bg-surface-2 p-3 text-sm">
      {files.map((f, i) => (
        <li key={`${f.path}-${i}`}>
          <p className="break-all">
            <span className="font-semibold">{verb[f.action]}:</span> {f.path}
            {f.to && f.action !== 'retag' && (
              <>
                {' '}
                <ArrowRight className="inline h-3.5 w-3.5 text-ink-3" /> {f.to}
              </>
            )}
          </p>
          {f.changes.map((c) => (
            <p key={c.field} className="pl-3 text-ink-2">
              {c.field}: <span className="text-ink-3 line-through decoration-ink-3/40">{show(c.before)}</span> <ArrowRight className="inline h-3 w-3 text-ink-3" /> {show(c.after)}
            </p>
          ))}
        </li>
      ))}
    </ul>
  );
}

function HistoryTab() {
  const q = useOps();
  const run = useRunner();
  const [open, setOpen] = useState<string | null>(null);
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const ops = q.data ?? [];
  if (!ops.length) return <Empty title="No changes yet">Merges, MusicBrainz matches and genre fixes show up here, and any of them can be undone.</Empty>;
  const batches = new Map<string, LibOp[]>();
  for (const o of ops) if (o.batchId) batches.set(o.batchId, [...(batches.get(o.batchId) ?? []), o]);
  const shownBatch = new Set<string>();
  return (
    <div>
      <Intro icon={History}>Every change to your music files, newest first. Undo puts the files back exactly as they were, with no time limit. If something else changed a tag since, that tag is left alone and you’re told. An undo can be redone.</Intro>
      <ul className="mt-5 divide-y divide-line rounded-3xl bg-surface">
        {ops.map((o) => {
          const batch = o.batchId ? batches.get(o.batchId) ?? [] : [];
          const firstOfBatch = !!o.batchId && batch.length > 1 && !shownBatch.has(o.batchId);
          if (o.batchId) shownBatch.add(o.batchId);
          return (
            <li key={o.id} className="px-4 py-3">
              {firstOfBatch && (
                <div className="mb-2 flex flex-wrap items-center gap-2 rounded-2xl bg-surface-2 px-3 py-2">
                  <span className="min-w-0 flex-1 text-sm font-semibold">Fix all: {plural(batch.length, 'change')} together</span>
                  {batch.some((b) => b.canUndo && b.kind !== 'undo') && (
                    <Button size="sm" variant="ghost" onClick={async () => { try { await post(`/api/libtools/batches/${o.batchId}/undo`); toast.info('Undoing them all…'); void q.refetch(); } catch (err) { toast.error(errorMessage(err)); } }}>
                      <Undo2 className="h-4 w-4" /> Undo all
                    </Button>
                  )}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{o.summary}</p>
                  <p className="text-sm text-ink-2">
                    {relative(o.createdAt)}
                    {o.auto ? ' · automatically, after a download' : o.by ? ` · ${o.by}` : ''}
                    {o.files ? ` · ${plural(o.files, 'file change')}` : ''}
                  </p>
                  {o.error && <p className="text-sm text-coral">{o.error}</p>}
                  <Warnings items={o.warnings} />
                </div>
                {o.status === 'running' && <Chip tone="sand"><Spinner className="h-3 w-3" /> Working</Chip>}
                {o.status === 'undone' && <Chip>Undone</Chip>}
                {o.status === 'failed' && <Chip tone="coral">Didn’t finish, put back</Chip>}
                {o.files > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => setOpen(open === o.id ? null : o.id)} aria-expanded={open === o.id}>
                    <ChevronDown className={`h-4 w-4 transition ${open === o.id ? 'rotate-180' : ''}`} /> Details
                  </Button>
                )}
                {o.canUndo && (
                  <Button size="sm" variant="ghost" onClick={() => void run(() => post<LibOp>(`/api/libtools/ops/${o.id}/undo`), o.kind === 'undo' ? 'Redone.' : 'Undone. Everything is back as it was.', { undo: false })}>
                    {o.kind === 'undo' ? <Redo2 className="h-4 w-4" /> : <Undo2 className="h-4 w-4" />} {o.kind === 'undo' ? 'Redo' : 'Undo'}
                  </Button>
                )}
              </div>
              {open === o.id && <OpDetails op={o} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ setup */

function FolderRow({ f, status, canEdit, onSaved }: { f: LibToolsStatus['folders'][number]; status: LibToolsStatus; canEdit: boolean; onSaved: (s: LibToolsStatus) => void }) {
  const [value, setValue] = useState(f.folder ?? '');
  const [check, setCheck] = useState<{ folder: string; exists: boolean; writable: boolean; found: number; checked: number; examples: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const listId = `folders-${f.libraryId}`;
  const doCheck = async () => {
    setBusy(true);
    try {
      setCheck(await post('/api/libtools/folders/check', { libraryId: f.libraryId, folder: value.trim() }));
    } catch (err) {
      toast.error(errorMessage(err));
    }
    setBusy(false);
  };
  const save = async (folder: string | null) => {
    try {
      onSaved(await put<LibToolsStatus>('/api/libtools/folders', { libraryId: f.libraryId, folder }));
      toast.success(folder ? `${f.name} linked to ${folder}.` : `${f.name} unlinked.`);
      setCheck(null);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  const good = check && check.exists && check.found > 0 && check.writable;
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{f.name}</p>
          <p className="text-sm text-ink-2">Navidrome reads {f.navidromePath} · {plural(f.songs, 'song')}</p>
        </div>
        {f.folder ? (
          f.writable === false ? <Chip tone="coral">Read-only</Chip> : <Chip tone="glass"><Check className="h-3 w-3" /> {f.detected ? 'Found' : 'Linked'}</Chip>
        ) : (
          <Chip tone="coral">Needs a folder</Chip>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <input
          list={listId}
          value={value}
          disabled={!canEdit}
          onChange={(e) => {
            setValue(e.target.value);
            setCheck(null);
          }}
          placeholder="Folder inside the container, like /adam-music"
          className="h-10 min-w-0 flex-1 rounded-full border border-line-strong bg-surface-2 px-4 text-sm"
        />
        <datalist id={listId}>
          {status.candidates.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <Button size="sm" disabled={!canEdit || !value.trim()} loading={busy} onClick={() => void doCheck()}>
          Check
        </Button>
        {f.folder && (
          <Button size="sm" variant="ghost" disabled={!canEdit} onClick={() => void save(null)}>
            Unlink
          </Button>
        )}
      </div>
      {f.folder && f.writable === false && <p className="mt-2 text-sm text-coral">Tidepool can read {f.folder} but not change it. In Unraid, set that path’s Access to Read/Write.</p>}
      {check && (
        <div className={`mt-2 rounded-2xl p-3 text-sm ${good ? 'bg-glass/10' : 'bg-coral/10'}`}>
          {!check.exists ? (
            <p>There’s no folder at {check.folder} inside the container. Add the path in Unraid first (see above).</p>
          ) : !check.found ? (
            <p>{check.folder} exists, but none of {check.checked} songs from {f.name} are in it. Pick the folder that holds the same files Navidrome reads at {f.navidromePath}.</p>
          ) : (
            <>
              <p>
                Found {check.found} of {check.checked} sample songs from {f.name} in {check.folder}.
                {!check.writable && ' But Tidepool can’t write there: set the path’s Access to Read/Write.'}
              </p>
              {check.examples[0] && <p className="mt-1 truncate text-xs text-ink-3">For example {check.examples[0]}</p>}
              {check.writable && (
                <Button size="sm" variant="primary" className="mt-2" onClick={() => void save(check.folder)}>
                  <Check className="h-4 w-4" /> Use this folder
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}

function Trash({ status, save }: { status: LibToolsStatus; save: (b: Record<string, unknown>) => Promise<void> }) {
  const q = useQuery({ queryKey: ['libtools', 'trash'], queryFn: () => get<{ bytes: number; files: number; keepDays: number }>('/api/libtools/trash') });
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState('');
  const mb = (q.data?.bytes ?? 0) / 1024 / 1024;
  return (
    <Card className="mt-6">
      <p className="font-semibold">Trash</p>
      <p className="mt-1 text-sm text-ink-2">
        Song copies a merge removes go to a hidden “.tidepool-trash” folder in each library, so undo can bring them back.{' '}
        {q.data ? (q.data.files ? `${plural(q.data.files, 'file')} (${mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.ceil(mb)} MB`}) in the trash now.` : 'The trash is empty.') : ''}
      </p>
      <label className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-ink-2">Keep removed files</span>
        <select value={status.trashDays} onChange={(e) => void save({ trashDays: Number(e.target.value) })} className="h-9 rounded-full border border-line-strong bg-surface-2 px-3 text-sm">
          <option value={0}>until I empty the trash</option>
          <option value={30}>for 30 days</option>
          <option value={90}>for 90 days</option>
          <option value={365}>for a year</option>
        </select>
      </label>
      <p className="mt-1 text-xs text-ink-3">Undo still works after the trash is emptied for everything except bringing back removed copies.</p>
      {!!q.data?.files && (
        <div className="mt-3">
          {!confirm ? (
            <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
              <Trash2 className="h-4 w-4" /> Empty trash…
            </Button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-coral/10 p-3">
              <p className="w-full text-sm">This deletes those files for good. Type EMPTY to confirm.</p>
              <input value={typed} onChange={(e) => setTyped(e.target.value)} className="h-9 w-32 rounded-full border border-line-strong bg-surface px-3 text-sm" aria-label="Type EMPTY" />
              <Button
                size="sm"
                variant="danger"
                disabled={typed !== 'EMPTY'}
                onClick={async () => {
                  try {
                    await post('/api/libtools/trash/empty', { confirm: 'EMPTY' });
                    toast.success('Trash emptied.');
                  } catch (err) {
                    toast.error(errorMessage(err));
                  }
                  setConfirm(false);
                  setTyped('');
                  void q.refetch();
                }}
              >
                Delete for good
              </Button>
              <Button size="sm" variant="ghost" onClick={() => { setConfirm(false); setTyped(''); }}>Cancel</Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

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
  const canEdit = me.adminNetwork;
  return (
    <div>
      <Intro icon={FolderOpen}>Fix library edits your music files, so each Navidrome library needs to be linked to the same folder inside the Tidepool container. Any folder name works.</Intro>
      <Card className="mt-5">
        <p className="font-semibold">{status.mounted ? 'Add another music folder' : 'Add your music folders to the Tidepool container'}</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-ink-2">
          <li>In Unraid, open Docker, click Tidepool, then Edit.</li>
          <li>
            Click “Add another Path, Port, Variable…” and pick Path. For each library: Host path is its share (for example <code className="rounded bg-surface-2 px-1">/mnt/user/Media/Music</code>), Container path is any name you like (for example <code className="rounded bg-surface-2 px-1">/adam-music</code>; using the same path Navidrome uses, like <code className="rounded bg-surface-2 px-1">/music</code>, links it by itself). Access: Read/Write.
          </li>
          <li>Apply, come back here, type the container path below and press Check.</li>
        </ol>
      </Card>
      {status.folders.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-lg font-[680]">Libraries</h2>
          <ul className="divide-y divide-line rounded-3xl bg-surface">
            {status.folders.map((f) => (
              <FolderRow key={`${f.libraryId}-${f.folder ?? ''}`} f={f} status={status} canEdit={canEdit} onSaved={(n) => qc.setQueryData(['libtools', 'status'], n)} />
            ))}
          </ul>
          {!canEdit && <p className="mt-2 text-sm text-ink-3">Folders can only be changed from your home network.</p>}
        </section>
      )}
      <Card className="mt-6">
        <p className="font-semibold">Automatic fixes</p>
        <p className="mt-1 text-sm text-ink-2">All off unless you turn them on. With them off, nothing touches your files unless you press a button here or on an album page.</p>
        <Switch checked={status.autoMerge} onChange={(v) => void save({ autoMerge: v })} label="Merge split albums after downloads" description="When a download lands next to songs you already had from that album, fold them into one. Shows in History and can be undone." />
        <Switch checked={status.autoGenreRules} onChange={(v) => void save({ autoGenreRules: v })} label="Apply remembered genre fixes to new music" description="Use the genre renames you’ve chosen to remember on everything that downloads from now on." />
        <Switch checked={status.fillLyrics} onChange={(v) => void save({ fillLyrics: v })} label="Fill in missing lyrics" description="Nightly and after each download. Adds .lrc files next to songs; never changes the music files." />
      </Card>
      <Trash status={status} save={(b) => save(b)} />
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
