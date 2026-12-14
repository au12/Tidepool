import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderPlus, Plus, Shuffle, Sparkles, X } from 'lucide-react';
import type { SmartPlaylist as Smart, SmartPreview } from '@tidepool/shared';
import { PageTitle } from '../components/Shell';
import { Grip, moved, useReorder } from '../components/Reorder';
import { SongList, Stars } from '../components/Songs';
import { Button, ErrorNote, IconButton, Spinner, Switch, TextField } from '../components/ui';
import { del, errorMessage, get, post, put } from '../lib/api';
import { longDuration, plural } from '../lib/format';
import {
  FIELDS,
  OPS,
  PRESETS,
  blankDraft,
  defaultValue,
  field,
  fromRules,
  newGroup,
  newRule,
  toRules,
  uid,
  type Draft,
  type Group,
  type Rule,
  type Value,
} from '../lib/smartRules';
import { songsToTracks, useGenres, useMusicFolders, useNdPlaylists, type NdSong } from '../lib/subsonic';
import { toast } from '../state/toast';

const inputCls = 'h-10 min-w-0 rounded-xl border border-line-strong bg-bg px-3 text-[0.95rem] text-ink outline-none focus:border-glass disabled:opacity-60';
const MAX_DEPTH = 3;

/* ------------------------------------------------------------------ tree edits */

type Node = Rule | Group;

function mapTree(g: Group, key: string, fn: (n: Node) => Node | null): Group {
  const items: Node[] = [];
  for (const it of g.items) {
    if (it.key === key) {
      const n = fn(it);
      if (n) items.push(n);
    } else items.push(it.type === 'group' ? mapTree(it, key, fn) : it);
  }
  return { ...g, items };
}

/* ------------------------------------------------------------------ value editors */

function DaysInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const units = [
    { n: 365, label: 'years' },
    { n: 30, label: 'months' },
    { n: 7, label: 'weeks' },
    { n: 1, label: 'days' },
  ];
  const unit = units.find((u) => value > 0 && value % u.n === 0) ?? units[3]!;
  return (
    <span className="flex min-w-0 gap-2">
      <input
        type="number"
        min={1}
        className={`${inputCls} w-20`}
        value={value ? value / unit.n : ''}
        onChange={(e) => onChange(Math.max(0, Math.round(Number(e.target.value) * unit.n)))}
        aria-label="How many"
      />
      <select className={inputCls} value={unit.n} onChange={(e) => onChange(Math.max(1, Math.round((value / unit.n) * Number(e.target.value))))} aria-label="Unit">
        {units.map((u) => (
          <option key={u.n} value={u.n}>
            {u.label}
          </option>
        ))}
      </select>
    </span>
  );
}

function ValueInput({ rule, onChange, selfId }: { rule: Rule; onChange: (v: Value) => void; selfId?: string }) {
  const f = field(rule.field);
  const genres = useGenres();
  const playlists = useNdPlaylists();
  const folders = useMusicFolders();
  const v = rule.value;
  if (rule.op === 'inTheRange') {
    const pair = (Array.isArray(v) ? v : ['', '']) as [string | number, string | number];
    const type = f.kind === 'date' ? 'date' : 'number';
    const set = (i: 0 | 1, x: string) => onChange(i === 0 ? [x, pair[1]] : [pair[0], x]);
    return (
      <span className="flex min-w-0 items-center gap-2">
        <input type={type} className={`${inputCls} w-full`} value={pair[0]} onChange={(e) => set(0, e.target.value)} aria-label="From" />
        <span className="text-sm text-ink-3">and</span>
        <input type={type} className={`${inputCls} w-full`} value={pair[1]} onChange={(e) => set(1, e.target.value)} aria-label="To" />
        {f.kind === 'duration' && <span className="text-sm text-ink-3">min</span>}
      </span>
    );
  }
  switch (f.kind) {
    case 'bool':
      return (
        <select className={inputCls} value={v ? 'yes' : 'no'} onChange={(e) => onChange(e.target.value === 'yes')} aria-label="Value">
          <option value="yes">yes</option>
          <option value="no">no</option>
        </select>
      );
    case 'rating':
      return (
        <span className="flex h-10 items-center">
          <Stars value={Number(v) || 0} onChange={(n) => onChange(n)} />
          {!Number(v) && <span className="ml-2 text-sm text-ink-3">unrated</span>}
        </span>
      );
    case 'date':
      return rule.op === 'inTheLast' || rule.op === 'notInTheLast' ? (
        <DaysInput value={Number(v) || 0} onChange={onChange} />
      ) : (
        <input type="date" className={inputCls} value={String(v ?? '')} onChange={(e) => onChange(e.target.value)} aria-label="Date" />
      );
    case 'playlist':
      return (
        <select className={inputCls} value={String(v ?? '')} onChange={(e) => onChange(e.target.value)} aria-label="Playlist">
          <option value="">Pick a playlist…</option>
          {(playlists.data ?? [])
            .filter((p) => p.id !== selfId)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
      );
    case 'library':
      return (
        <select className={inputCls} value={String(v ?? '')} onChange={(e) => onChange(e.target.value)} aria-label="Library">
          <option value="">Pick a library…</option>
          {(folders.data ?? []).map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      );
    case 'number':
    case 'duration':
      return (
        <span className="flex items-center gap-2">
          <input type="number" step="any" className={`${inputCls} w-28`} value={v === null ? '' : String(v)} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} aria-label="Value" />
          {f.kind === 'duration' && <span className="text-sm text-ink-3">min</span>}
        </span>
      );
    default:
      return (
        <>
          <input
            className={`${inputCls} w-full`}
            value={String(v ?? '')}
            onChange={(e) => onChange(e.target.value)}
            list={f.key === 'genre' ? 'smart-genres' : undefined}
            placeholder={f.key === 'filetype' ? 'flac' : ''}
            aria-label="Value"
          />
          {f.key === 'genre' && (
            <datalist id="smart-genres">
              {(genres.data ?? []).slice(0, 300).map((g) => (
                <option key={g.value} value={g.value} />
              ))}
            </datalist>
          )}
        </>
      );
  }
}

/* ------------------------------------------------------------------ rules */

function FieldSelect({ value, onChange, sortOnly = false, label, className = '' }: { value: string; onChange: (v: string) => void; sortOnly?: boolean; label: string; className?: string }) {
  const groups = ['Song', 'Listening', 'File'] as const;
  const known = FIELDS.some((f) => f.key === value);
  return (
    <select className={`${inputCls} ${className}`} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      {!known && <option value={value}>{value}</option>}
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {FIELDS.filter((f) => f.group === g && (!sortOnly || f.sort)).map((f) => (
            <option key={f.key} value={f.key}>
              {f.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

function RuleRow({ rule, onChange, onRemove, selfId }: { rule: Rule; onChange: (r: Rule) => void; onRemove: () => void; selfId?: string }) {
  const f = field(rule.field);
  const ops = OPS[f.kind];
  const setField = (key: string) => {
    const nf = field(key);
    const keepOp = OPS[nf.kind].some((o) => o.op === rule.op) && nf.kind === f.kind;
    const op = keepOp ? rule.op : OPS[nf.kind][0]!.op;
    onChange({ ...rule, field: key, op, value: keepOp ? rule.value : defaultValue(nf.kind, op) });
  };
  const setOp = (op: string) => {
    const shape = (o: string) => (o === 'inTheRange' ? 'range' : o === 'inTheLast' || o === 'notInTheLast' ? 'days' : 'one');
    onChange({ ...rule, op, value: shape(op) !== shape(rule.op) ? defaultValue(f.kind, op) : rule.value });
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded-2xl bg-surface/60 p-2 @lg:grid-cols-[10rem_10rem_minmax(0,1fr)_auto] @lg:bg-transparent @lg:p-0">
      <div className="col-span-1 grid grid-cols-2 gap-2 @lg:contents">
        <FieldSelect value={rule.field} onChange={setField} label="Field" />
        {ops.length > 1 ? (
          <select className={inputCls} value={rule.op} onChange={(e) => setOp(e.target.value)} aria-label="Condition">
            {!ops.some((o) => o.op === rule.op) && <option value={rule.op}>{rule.op}</option>}
            {ops.map((o) => (
              <option key={o.op} value={o.op}>
                {o.label}
              </option>
            ))}
          </select>
        ) : (
          <span className="flex h-10 items-center px-1 text-ink-2">{ops[0]!.label}</span>
        )}
      </div>
      <IconButton label="Remove rule" onClick={onRemove} className="h-10 w-10 @lg:order-last">
        <X className="h-4 w-4" />
      </IconButton>
      <div className="col-span-2 min-w-0 @lg:col-span-1">
        <ValueInput rule={rule} onChange={(value) => onChange({ ...rule, value })} selfId={selfId} />
      </div>
    </div>
  );
}

function MatchSelect({ value, onChange, top }: { value: 'all' | 'any'; onChange: (v: 'all' | 'any') => void; top: boolean }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-[0.95rem] text-ink-2">
      {top ? 'Songs that match' : 'Match'}
      <select className={`${inputCls} h-9 font-semibold`} value={value} onChange={(e) => onChange(e.target.value as 'all' | 'any')} aria-label="Match all or any">
        <option value="all">all</option>
        <option value="any">any</option>
      </select>
      of these
    </p>
  );
}

function GroupBox({ group, depth, onChange, onRemove, selfId }: { group: Group; depth: number; onChange: (g: Group) => void; onRemove?: () => void; selfId?: string }) {
  const top = depth === 0;
  const edit = (key: string, fn: (n: Node) => Node | null) => onChange(mapTree(group, key, fn));
  return (
    <div className={top ? '' : '@container rounded-2xl border border-line-strong p-3 sm:p-4'}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <MatchSelect value={group.match} onChange={(match) => onChange({ ...group, match })} top={top} />
        {onRemove && (
          <IconButton label="Remove group" onClick={onRemove} className="h-9 w-9">
            <X className="h-4 w-4" />
          </IconButton>
        )}
      </div>
      <div className="grid gap-2">
        {group.items.map((it) =>
          it.type === 'group' ? (
            <GroupBox key={it.key} group={it} depth={depth + 1} selfId={selfId} onChange={(g) => edit(it.key, () => g)} onRemove={() => edit(it.key, () => null)} />
          ) : (
            <RuleRow key={it.key} rule={it} selfId={selfId} onChange={(r) => edit(it.key, () => r)} onRemove={() => edit(it.key, () => null)} />
          ),
        )}
        {!group.items.length && <p className="py-2 text-sm text-ink-3">No rules yet. Add one below.</p>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" onClick={() => onChange({ ...group, items: [...group.items, newRule()] })}>
          <Plus className="h-4 w-4" /> Rule
        </Button>
        {depth < MAX_DEPTH && (
          <Button size="sm" variant="ghost" onClick={() => onChange({ ...group, items: [...group.items, newGroup(group.match === 'all' ? 'any' : 'all', [newRule(), newRule('artist')])] })}>
            <FolderPlus className="h-4 w-4" /> Group
          </Button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ order + limit */

function SortList({ draft, set }: { draft: Draft; set: (d: Draft) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const reorder = useReorder(ref, draft.sort.length, (from, to) => set({ ...draft, sort: moved(draft.sort, from, to) }));
  const used = new Set(draft.sort.map((s) => s.field));
  const nextField = FIELDS.find((f) => f.sort && !used.has(f.key))?.key ?? 'title';
  return (
    <div>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Order">
        <Button size="sm" variant={!draft.random ? 'primary' : 'secondary'} onClick={() => set({ ...draft, random: false, sort: draft.sort.length ? draft.sort : [{ key: uid(), field: 'dateadded', desc: true }] })}>
          Sorted
        </Button>
        <Button size="sm" variant={draft.random ? 'primary' : 'secondary'} onClick={() => set({ ...draft, random: true })}>
          <Shuffle className="h-4 w-4" /> Shuffled
        </Button>
      </div>
      {!draft.random && (
        <div className="mt-3">
          <div ref={ref} className="grid gap-2">
            {draft.sort.map((s, i) => (
              <div key={s.key} data-reorder-row="" style={reorder.rowStyle(i)} className={`flex items-center gap-2 rounded-2xl ${reorder.dragging === i ? 'bg-surface shadow-lg' : ''}`}>
                {draft.sort.length > 1 && <Grip props={reorder.handleProps(i, `Drag to change the order of ${field(s.field).label}`)} />}
                <span className="hidden w-16 shrink-0 text-sm text-ink-3 @lg:block">{i === 0 ? 'Sort by' : 'then by'}</span>
                <FieldSelect sortOnly className="min-w-0 flex-1 @lg:flex-none" value={s.field} label="Sort by" onChange={(f) => set({ ...draft, sort: draft.sort.map((x) => (x.key === s.key ? { ...x, field: f } : x)) })} />
                <select className={`${inputCls} min-w-0 flex-1 @lg:flex-none`} value={s.desc ? 'desc' : 'asc'} aria-label="Direction" onChange={(e) => set({ ...draft, sort: draft.sort.map((x) => (x.key === s.key ? { ...x, desc: e.target.value === 'desc' } : x)) })}>
                  <option value="asc">{dirLabel(s.field, false)}</option>
                  <option value="desc">{dirLabel(s.field, true)}</option>
                </select>
                <IconButton label="Remove" className="h-9 w-9" onClick={() => set({ ...draft, sort: draft.sort.filter((x) => x.key !== s.key) })}>
                  <X className="h-4 w-4" />
                </IconButton>
              </div>
            ))}
          </div>
          {draft.sort.length < 4 && (
            <Button size="sm" variant="ghost" className="mt-2" onClick={() => set({ ...draft, sort: [...draft.sort, { key: uid(), field: nextField, desc: false }] })}>
              <Plus className="h-4 w-4" /> {draft.sort.length ? 'Then by' : 'Sort by'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function dirLabel(fieldKey: string, desc: boolean): string {
  const k = field(fieldKey).kind;
  if (k === 'date') return desc ? 'newest first' : 'oldest first';
  if (k === 'text') return desc ? 'Z to A' : 'A to Z';
  if (k === 'duration') return desc ? 'longest first' : 'shortest first';
  return desc ? 'highest first' : 'lowest first';
}

function Card({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="@container rounded-3xl bg-surface-2/60 p-4 ring-1 ring-inset ring-line sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ preview */

function usePreview(rules: ReturnType<typeof toRules>) {
  const key = rules ? JSON.stringify(rules) : '';
  const [debounced, setDebounced] = useState(key);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(key), 600);
    return () => clearTimeout(t);
  }, [key]);
  // Leaving the editor drops the scratch playlist straight away (it also expires by itself).
  useEffect(() => () => void del('/api/smart-playlists/preview').catch(() => {}), []);
  return useQuery({
    queryKey: ['smart-preview', debounced],
    queryFn: () => post<SmartPreview>('/api/smart-playlists/preview', { rules: JSON.parse(debounced) }),
    enabled: !!debounced,
    placeholderData: (prev) => prev,
    staleTime: 15_000,
    retry: false,
  });
}

function Preview({ q, rulesReady, name }: { q: ReturnType<typeof usePreview>; rulesReady: boolean; name: string }) {
  const tracks = useMemo(() => songsToTracks((q.data?.songs ?? []) as unknown as NdSong[]), [q.data]);
  return (
    <section className="rounded-3xl bg-surface-2/60 p-4 ring-1 ring-inset ring-line sm:p-5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold">Preview</h2>
        {q.isFetching && <Spinner className="h-4 w-4" />}
      </div>
      {!rulesReady ? (
        <p className="text-sm text-ink-3">Finish the rules to see which songs they pick.</p>
      ) : q.isError ? (
        <ErrorNote error={q.error} retry={() => void q.refetch()} />
      ) : q.data ? (
        <>
          <p className="numeric text-[0.95rem] text-ink-2">
            <span className="text-2xl font-bold text-ink">{q.data.count.toLocaleString()}</span> {q.data.count === 1 ? 'song' : 'songs'}
            {q.data.duration > 0 && ` · ${longDuration(q.data.duration)}`}
          </p>
          <div className="mt-3 max-h-[60vh] overflow-y-auto @4xl:max-h-[calc(100vh-22rem)]">
            <SongList tracks={tracks} context={name || 'Smart playlist'} empty={<p className="py-6 text-center text-sm text-ink-3">No songs match yet.</p>} />
            {q.data.count > tracks.length && <p className="py-3 text-center text-xs text-ink-3">Showing the first {tracks.length} of {plural(q.data.count, 'song')}.</p>}
          </div>
        </>
      ) : (
        <Spinner />
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ page */

export function SmartPlaylistEditor() {
  const { id } = useParams();
  const editing = !!id && id !== 'new';
  const existing = useQuery({ queryKey: ['smart', id], queryFn: () => get<Smart>(`/api/smart-playlists/${id}`), enabled: editing, staleTime: 0 });
  if (editing && existing.isLoading) return <Spinner className="mx-auto mt-24" />;
  if (editing && (existing.isError || !existing.data)) return <ErrorNote error={existing.error} retry={() => void existing.refetch()} />;
  return <Editor key={id ?? 'new'} existing={editing ? existing.data! : null} />;
}

function Editor({ existing }: { existing: Smart | null }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState(existing?.name ?? '');
  const [comment, setComment] = useState(existing?.comment ?? '');
  const [pub, setPub] = useState(existing?.public ?? false);
  const [draft, setDraft] = useState<Draft>(() => (existing ? fromRules(existing.rules) : blankDraft()));
  const [preset, setPreset] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rules = toRules(draft);
  const preview = usePreview(rules);

  const applyPreset = (pid: string) => {
    const p = PRESETS.find((x) => x.id === pid);
    setPreset(pid);
    if (!p) {
      setDraft(blankDraft());
      return;
    }
    setDraft(fromRules(p.rules));
    if (!name.trim() || PRESETS.some((x) => x.name === name)) setName(p.name);
  };

  const save = async () => {
    if (!rules || !name.trim()) return;
    setBusy(true);
    try {
      const body = { name: name.trim(), comment, public: pub, rules };
      const saved = existing ? await put<Smart>(`/api/smart-playlists/${existing.id}`, body) : await post<Smart>('/api/smart-playlists', body);
      await qc.invalidateQueries({ queryKey: ['nd', 'playlists'] });
      await qc.invalidateQueries({ queryKey: ['nd', 'playlist', saved.id] });
      qc.removeQueries({ queryKey: ['smart'] });
      toast.success(existing ? 'Saved' : `Made ${saved.name}`);
      navigate(`/library/playlist/${saved.id}`, { replace: !!existing });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pb-8">
      <PageTitle
        action={
          <>
            <Button variant="ghost" onClick={() => navigate(-1)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void save()} loading={busy} disabled={!rules || !name.trim()}>
              {existing ? 'Save' : 'Make it'}
            </Button>
          </>
        }
      >
        {existing ? 'Edit smart playlist' : 'New smart playlist'}
      </PageTitle>

      <div className="@container">
      <div className="grid grid-cols-1 items-start gap-5 @4xl:grid-cols-[minmax(0,1fr)_22rem] @6xl:grid-cols-[minmax(0,1fr)_30rem]">
        <div className="flex min-w-0 flex-col gap-5">
          {!existing && (
            <div>
              <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-ink-2">
                <Sparkles className="h-4 w-4" /> Start from
              </p>
              <div className="scroll-x -mx-4 flex gap-2 px-4 sm:mx-0 sm:flex-wrap sm:px-0">
                {PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    title={p.hint}
                    onClick={() => applyPreset(p.id)}
                    className={`shrink-0 rounded-2xl px-3.5 py-2 text-left transition ${preset === p.id ? 'bg-ink text-bg' : 'bg-surface text-ink hover:bg-surface-2'}`}
                  >
                    <span className="block text-sm font-semibold">{p.label}</span>
                    <span className={`block max-w-[13rem] truncate text-xs ${preset === p.id ? 'text-bg/70' : 'text-ink-3'}`}>{p.hint}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Friday night" autoFocus={!existing} />
            <TextField label="Description (optional)" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} />
          </div>

          <Card
            title="Rules"
            action={
              rules && preview.data ? (
                <span className="numeric text-sm text-ink-2 @4xl:hidden">{plural(preview.data.count, 'song')} match</span>
              ) : undefined
            }
          >
            <GroupBox group={draft.root} depth={0} selfId={existing?.id} onChange={(root) => setDraft({ ...draft, root })} />
          </Card>

          <Card title="Order and size">
            <SortList draft={draft} set={setDraft} />
            <div className="mt-4 border-t border-line pt-1">
              <Switch checked={draft.limit.on} onChange={(on) => setDraft({ ...draft, limit: { ...draft.limit, on } })} label="Limit the playlist" description="Keep only the first songs after sorting." />
              {draft.limit.on && (
                <div className="flex items-center gap-2 pb-2">
                  <input
                    type="number"
                    min={1}
                    max={draft.limit.unit === 'percent' ? 100 : 100000}
                    className={`${inputCls} w-28`}
                    value={draft.limit.n || ''}
                    onChange={(e) => setDraft({ ...draft, limit: { ...draft.limit, n: Number(e.target.value) } })}
                    aria-label="Limit"
                  />
                  <select className={inputCls} value={draft.limit.unit} onChange={(e) => setDraft({ ...draft, limit: { ...draft.limit, unit: e.target.value as 'songs' | 'percent' } })} aria-label="Limit unit">
                    <option value="songs">songs</option>
                    <option value="percent">% of the matches</option>
                  </select>
                </div>
              )}
            </div>
            <div className="border-t border-line pt-1">
              <Switch checked={pub} onChange={setPub} label="Share with everyone on this Navidrome" description="Others can play it. It still fills from your plays, ratings and loves." />
            </div>
          </Card>
          <p className="text-sm text-ink-3">Navidrome keeps the playlist up to date by itself, so it works in every app that uses your Navidrome, not just Tidepool.</p>
        </div>

        <div className="min-w-0 @4xl:sticky @4xl:top-4">
          <Preview q={preview} rulesReady={!!rules} name={name} />
        </div>
      </div>
      </div>
    </div>
  );
}
