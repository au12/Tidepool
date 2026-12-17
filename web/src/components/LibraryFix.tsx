import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, CircleAlert, FolderInput, Merge, Plus, Search, Sparkles, Tag, Trash2, X } from 'lucide-react';
import type { DupAlbum, GenreIdeas, LibOp, MbMatches, MbPlan, MergePlan, TagEditPlan } from '@tidepool/shared';
import { Artwork } from './Artwork';
import { Button, Chip, ErrorNote, Sheet, Spinner, Switch } from './ui';
import { errorMessage, get, post } from '../lib/api';
import { plural } from '../lib/format';
import { toast } from '../state/toast';

export const ndArt = (coverId: string) => `nd:${coverId}`;

const FIELD: Record<string, string> = {
  title: 'Title', artists: 'Artist', album: 'Album', albumArtists: 'Album artist', year: 'Year', genres: 'Genre', track: 'Track', trackCount: 'Track count',
  disc: 'Disc', discCount: 'Disc count', composers: 'Composer', comment: 'Comment', bpm: 'BPM', label: 'Label',
};

export function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return '(empty)';
  if (Array.isArray(v)) return v.length ? v.join(', ') : '(empty)';
  return String(v);
}

/**
 * Start a change to the music files, wait for it to finish, then refresh everything it touched.
 * A finished change gets a toast with Undo (it can also be undone any time from History).
 */
export function useRunner() {
  const qc = useQueryClient();
  const run = async (start: () => Promise<LibOp>, done?: string, opts: { undo?: boolean } = {}): Promise<LibOp | null> => {
    let result: LibOp | null = null;
    try {
      const op = await start();
      toast.info('Working on it. Nothing else changes until it’s done.');
      void qc.invalidateQueries({ queryKey: ['libtools', 'ops'] });
      for (let i = 0; i < 1200; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const cur = await get<LibOp>(`/api/libtools/ops/${op.id}`);
        if (cur.status === 'running') continue;
        if (cur.status === 'failed') toast.error(cur.error ?? 'That didn’t work. Everything was put back.');
        else {
          result = cur;
          const extra = cur.warnings.length ? ` ${cur.warnings[0]}` : '';
          toast.success(
            (done ?? 'Done.') + extra,
            opts.undo === false || !cur.canUndo ? {} : { duration: 10_000, action: { label: 'Undo', onClick: () => void run(() => post<LibOp>(`/api/libtools/ops/${cur.id}/undo`), 'Undone. Everything is back as it was.', { undo: false }) } },
          );
        }
        break;
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      void qc.invalidateQueries({ queryKey: ['libtools'] });
      void qc.invalidateQueries({ queryKey: ['nd'] });
    }
    return result;
  };
  return run;
}

export function Warnings({ items }: { items: string[] }) {
  return (
    <>
      {items.map((w) => (
        <p key={w} className="mt-3 flex gap-2 text-sm text-sand">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {w}
        </p>
      ))}
    </>
  );
}

function SafetyNote({ trash }: { trash?: boolean }) {
  return (
    <p className="mt-4 text-sm text-ink-3">
      Nothing has changed yet. Every file is checked after it’s written (the audio must be untouched), and you can undo this any time from Fix library → History.
      {trash ? ' Removed copies go to a hidden trash folder, not deleted.' : ''}
    </p>
  );
}

/* ------------------------------------------------------------------ merge preview */

export function AlbumRow({ album, children, active, onClick }: { album: DupAlbum; children?: ReactNode; active?: boolean; onClick?: () => void }) {
  const id = album.identity;
  const details = [
    plural(album.songCount, 'song'),
    album.quality,
    id?.releaseDate || (album.year ? String(album.year) : ''),
    id?.mbAlbumId ? 'MusicBrainz tagged' : '',
    id?.albumVersion ? `version “${id.albumVersion}”` : '',
  ].filter(Boolean);
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-2xl p-2 text-left ring-1 ring-inset transition ${active ? 'bg-glass/10 ring-glass/50' : 'ring-line'} ${onClick ? 'hover:bg-surface-2' : ''}`}
    >
      <Artwork image={ndArt(album.coverId)} size={96} className="h-12 w-12 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-1 font-semibold">{album.name}</p>
        <p className="line-clamp-1 text-sm text-ink-2">{album.artist} · {details.join(' · ')}</p>
        {album.folder && <p className="line-clamp-1 text-xs text-ink-3">{album.folder}</p>}
      </div>
      {children}
    </Tag>
  );
}

export function MergePlanView({ plan }: { plan: MergePlan }) {
  const icon = { move: <ArrowRight className="h-4 w-4 text-glass" />, replace: <Sparkles className="h-4 w-4 text-glass" />, 'remove-duplicate': <Trash2 className="h-4 w-4 text-ink-3" /> };
  const folderSteps = plan.actions.filter((a) => a.title.startsWith('Folder:') || a.note.startsWith('Folder'));
  const songSteps = plan.actions.filter((a) => !folderSteps.includes(a));
  return (
    <div>
      <div className="flex items-center gap-3">
        <Artwork image={ndArt(plan.target.coverId)} size={128} className="h-16 w-16 shrink-0" />
        <div className="min-w-0">
          <p className="line-clamp-1 font-semibold">{plan.tags.album}</p>
          <p className="line-clamp-1 text-sm text-ink-2">
            {plan.tags.albumArtist}
            {plan.tags.year ? ` · ${plan.tags.year}` : ''}
            {plan.tags.genres.length ? ` · ${plan.tags.genres.join(', ')}` : ''}
          </p>
          <p className="text-xs text-ink-3">
            One album of {plural(plan.songsAfter, 'song')} afterwards · {plural(plan.retagged, 'song')} get new tags
          </p>
        </div>
      </div>

      {plan.fields.length > 0 && (
        <section className="mt-5">
          <h3 className="mb-1.5 text-sm font-semibold text-ink-2">Why they were split, and what every song gets</h3>
          <ul className="divide-y divide-line rounded-2xl bg-surface-2">
            {plan.fields.map((f) => (
              <li key={f.label} className="grid gap-1 px-4 py-2.5 sm:grid-cols-[9rem_1fr]">
                <span className="text-sm font-semibold">{f.label}</span>
                <span className="min-w-0 text-sm">
                  <span className="text-ink-3 line-through decoration-ink-3/40">{f.values.map(show).join(' / ')}</span>
                  <ArrowRight className="mx-1.5 inline h-3.5 w-3.5 text-ink-3" />
                  <span className="font-semibold text-ink">{show(f.to)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {folderSteps.length > 0 && (
        <section className="mt-5">
          <h3 className="mb-1.5 text-sm font-semibold text-ink-2">Folder</h3>
          <ul className="divide-y divide-line rounded-2xl bg-surface-2">
            {folderSteps.map((a, i) => (
              <li key={`${a.songId}-${i}`} className="flex items-start gap-3 px-4 py-2.5">
                <FolderInput className="mt-0.5 h-4 w-4 shrink-0 text-glass" />
                <p className="min-w-0 text-sm break-words">{a.note || a.title}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {songSteps.length > 0 && (
        <section className="mt-5">
          <h3 className="mb-1.5 text-sm font-semibold text-ink-2">Songs</h3>
          <ul className="divide-y divide-line rounded-2xl bg-surface-2">
            {songSteps.map((a, i) => (
              <li key={`${a.songId}-${i}`} className="flex items-start gap-3 px-4 py-2.5">
                <span className="mt-0.5">{icon[a.kind]}</span>
                <div className="min-w-0">
                  <p className="line-clamp-1 font-semibold">{a.title}</p>
                  <p className="text-sm text-ink-2">{a.note}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Warnings items={plan.warnings} />
      <SafetyNote trash={plan.actions.some((a) => a.kind !== 'move')} />
    </div>
  );
}

/* ------------------------------------------------------------------ tag change preview */

interface AnyTagPlan {
  songs: { id: string; title: string; changes: { field: string; before: unknown; after: unknown }[]; track?: string | null }[];
  unchanged: number;
  problems: string[];
}

export function TagPlanView({ plan, limit = 60 }: { plan: AnyTagPlan; limit?: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? plan.songs : plan.songs.slice(0, limit);
  return (
    <div>
      <p className="text-sm text-ink-2">
        {plan.songs.length ? `${plural(plan.songs.length, 'song')} will change` : 'Nothing to change: the files already say this.'}
        {plan.unchanged ? ` · ${plural(plan.unchanged, 'song')} already right` : ''}
      </p>
      {plan.songs.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-2xl bg-surface-2">
          {shown.map((s) => (
            <li key={s.id} className="px-4 py-2.5">
              <p className="line-clamp-1 font-semibold">{s.title}</p>
              {s.track && <p className="text-xs text-ink-3">Matched to {s.track}</p>}
              <ul className="mt-1 space-y-0.5">
                {s.changes.map((c) => (
                  <li key={c.field} className="text-sm">
                    <span className="text-ink-2">{FIELD[c.field] ?? c.field}: </span>
                    <span className="text-ink-3 line-through decoration-ink-3/40">{show(c.before)}</span>
                    <ArrowRight className="mx-1 inline h-3.5 w-3.5 text-ink-3" />
                    <span className="font-semibold">{show(c.after)}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {!all && plan.songs.length > limit && (
        <button type="button" className="mt-2 text-sm font-semibold text-glass" onClick={() => setAll(true)}>
          Show all {plan.songs.length}
        </button>
      )}
      <Warnings items={plan.problems} />
    </div>
  );
}

/* ------------------------------------------------------------------ album page: merge with another album */

export function MergeSheet({ albumId, onClose }: { albumId: string; onClose: () => void }) {
  const navigate = useNavigate();
  const run = useRunner();
  const me = useQuery({ queryKey: ['libtools', 'album-card', albumId], queryFn: () => get<DupAlbum[]>(`/api/libtools/albums/${albumId}/merge-candidates`) });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [keep, setKeep] = useState(albumId);
  const [moveFiles, setMoveFiles] = useState(true);
  const [step, setStep] = useState<'pick' | 'preview'>('pick');
  const ids = useMemo(() => [albumId, ...picked], [albumId, picked]);
  const plan = useQuery({
    queryKey: ['libtools', 'plan', ...ids, keep, moveFiles],
    queryFn: () => post<MergePlan>('/api/libtools/merge/preview', { albumIds: ids, targetId: keep, moveFiles }),
    enabled: step === 'preview' && picked.size > 0,
  });
  const [busy, setBusy] = useState(false);
  const candidates = me.data ?? [];
  // The album itself comes back from the plan once it's loaded; for picking we show it from the candidates' perspective.
  return (
    <Sheet open onClose={onClose} title={step === 'pick' ? 'Merge with another album' : 'Merge preview'} wide>
      {step === 'pick' && (
        <div>
          <p className="text-sm text-ink-2">Pick the albums that are really this one. Most likely matches are first. You’ll see exactly what changes before anything happens.</p>
          {me.isLoading && <Spinner className="mx-auto my-10" />}
          {me.isError && <ErrorNote error={me.error} retry={() => void me.refetch()} />}
          {me.data && !candidates.length && <p className="mt-4 text-ink-2">No other albums by this artist in this library.</p>}
          <div className="mt-4 grid gap-2">
            {candidates.map((a) => {
              const on = picked.has(a.id);
              return (
                <AlbumRow
                  key={a.id}
                  album={a}
                  active={on}
                  onClick={() => {
                    const next = new Set(picked);
                    if (on) {
                      next.delete(a.id);
                      if (keep === a.id) setKeep(albumId);
                    } else next.add(a.id);
                    setPicked(next);
                  }}
                >
                  <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ring-1 ring-inset ${on ? 'bg-glass text-white ring-glass' : 'ring-line-strong'}`}>{on && <Check className="h-4 w-4" />}</span>
                </AlbumRow>
              );
            })}
          </div>
          {picked.size > 0 && (
            <div className="mt-5 rounded-2xl bg-surface-2 p-4">
              <p className="text-sm font-semibold">Keep the details of</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => setKeep(albumId)} className={`rounded-full px-3 py-1.5 text-sm ring-1 ring-inset ${keep === albumId ? 'bg-glass/15 font-semibold text-glass ring-glass/50' : 'ring-line-strong'}`}>
                  This album
                </button>
                {candidates
                  .filter((a) => picked.has(a.id))
                  .map((a) => (
                    <button key={a.id} type="button" onClick={() => setKeep(a.id)} className={`max-w-full truncate rounded-full px-3 py-1.5 text-sm ring-1 ring-inset ${keep === a.id ? 'bg-glass/15 font-semibold text-glass ring-glass/50' : 'ring-line-strong'}`}>
                      {a.name} · {plural(a.songCount, 'song')}
                    </button>
                  ))}
              </div>
              <p className="mt-2 text-xs text-ink-3">Every song gets that album’s name, artist, dates and MusicBrainz ids, so Navidrome sees one album.</p>
              <Switch checked={moveFiles} onChange={setMoveFiles} label="Put the files in one folder" description="Named just the album name, like “Random Access Memories”. Turn off to only fix the tags." />
            </div>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={!picked.size} onClick={() => setStep('preview')}>
              Preview <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
      {step === 'preview' && (
        <div>
          {plan.isLoading && <Spinner className="mx-auto my-10" />}
          {plan.isError && <ErrorNote error={plan.error} retry={() => void plan.refetch()} />}
          {plan.data && <MergePlanView plan={plan.data} />}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setStep('pick')}>Back</Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!plan.data}
              onClick={async () => {
                setBusy(true);
                onClose();
                const op = await run(() => post<LibOp>('/api/libtools/merge', { albumIds: ids, targetId: keep, moveFiles }), `Merged into “${plan.data?.tags.album ?? 'one album'}”.`);
                setBusy(false);
                if (op && keep !== albumId) navigate(`/library/album/${keep}`);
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

/* ------------------------------------------------------------------ album page: match with MusicBrainz */

export function MusicBrainzSheet({ albumId, onClose }: { albumId: string; onClose: () => void }) {
  const run = useRunner();
  const [query, setQuery] = useState<{ artist?: string; album?: string }>({});
  const [draft, setDraft] = useState<{ artist: string; album: string } | null>(null);
  const matches = useQuery({
    queryKey: ['libtools', 'mb', albumId, query],
    queryFn: () => get<MbMatches>(`/api/libtools/albums/${albumId}/musicbrainz?${new URLSearchParams(Object.entries(query).filter(([, v]) => v) as [string, string][]).toString()}`),
    staleTime: 5 * 60_000,
  });
  const [releaseId, setReleaseId] = useState<string | null>(null);
  const [titles, setTitles] = useState(false);
  const plan = useQuery({
    queryKey: ['libtools', 'mb-plan', albumId, releaseId, titles],
    queryFn: () => post<MbPlan>(`/api/libtools/albums/${albumId}/musicbrainz/preview`, { releaseId, titles }),
    enabled: !!releaseId,
  });
  const [busy, setBusy] = useState(false);
  const m = matches.data;
  return (
    <Sheet open onClose={onClose} title={releaseId ? 'MusicBrainz preview' : 'Match with MusicBrainz'} wide>
      {!releaseId && (
        <div>
          <p className="text-sm text-ink-2">
            MusicBrainz is the free, community-checked music database Picard and beets use. Matching gives every song the same release, dates and ids, which is what keeps Navidrome from splitting an album.
          </p>
          {m && (
            <form
              className="mt-4 flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (draft) setQuery({ artist: draft.artist, album: draft.album });
              }}
            >
              <input
                value={draft?.artist ?? m.album.artist}
                onChange={(e) => setDraft({ artist: e.target.value, album: draft?.album ?? m.album.name })}
                aria-label="Artist"
                className="h-10 min-w-0 flex-1 rounded-full border border-line-strong bg-surface-2 px-4 text-sm"
              />
              <input
                value={draft?.album ?? m.album.name}
                onChange={(e) => setDraft({ album: e.target.value, artist: draft?.artist ?? m.album.artist })}
                aria-label="Album"
                className="h-10 min-w-0 flex-[2] rounded-full border border-line-strong bg-surface-2 px-4 text-sm"
              />
              <Button size="sm" type="submit" disabled={!draft}>
                <Search className="h-4 w-4" /> Search
              </Button>
            </form>
          )}
          {matches.isFetching && <Spinner className="mx-auto my-8" />}
          {matches.isError && <ErrorNote error={matches.error} retry={() => void matches.refetch()} />}
          {m && !matches.isFetching && (
            <ul className="mt-4 grid gap-2">
              {!m.candidates.length && <p className="text-ink-2">No releases found. Try a shorter album name.</p>}
              {m.candidates.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => setReleaseId(c.id)} className="flex w-full items-start gap-3 rounded-2xl p-3 text-left ring-1 ring-inset ring-line hover:bg-surface-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">
                        {c.title}
                        {c.disambiguation ? <span className="font-normal text-ink-2"> ({c.disambiguation})</span> : null}
                      </p>
                      <p className="text-sm text-ink-2">{[c.artist, c.date, c.country, c.format, plural(c.trackCount, 'track'), c.label, c.catalogNumber].filter(Boolean).join(' · ')}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {c.id === m.current && <Chip tone="glass">Tagged now</Chip>}
                      {c.trackCount === m.album.songs && <Chip>{plural(m.album.songs, 'song')}, same</Chip>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-5 flex justify-end">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
          </div>
        </div>
      )}
      {releaseId && (
        <div>
          {plan.isLoading && <Spinner className="mx-auto my-10" />}
          {plan.isError && <ErrorNote error={plan.error} retry={() => void plan.refetch()} />}
          {plan.data && (
            <>
              <div className="rounded-2xl bg-surface-2 p-4">
                <p className="font-semibold">{plan.data.release.title}</p>
                <p className="text-sm text-ink-2">
                  {[plan.data.release.artist, plan.data.release.date, plan.data.release.originalDate && plan.data.release.originalDate !== plan.data.release.date ? `first out ${plan.data.release.originalDate}` : '', plan.data.release.label].filter(Boolean).join(' · ')}
                </p>
              </div>
              <Switch checked={titles} onChange={setTitles} label="Also use MusicBrainz song titles" description="Off keeps your titles as they are and only adds dates, ids and album details." />
              <div className="mt-2">
                <TagPlanView plan={plan.data} />
              </div>
              {plan.data.unmatched.length > 0 && <Warnings items={[`${plural(plan.data.unmatched.length, 'song')} didn’t match a track on this release (${plan.data.unmatched.slice(0, 3).join(', ')}${plan.data.unmatched.length > 3 ? '…' : ''}). They only get the album details.`]} />}
              <SafetyNote />
            </>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setReleaseId(null)}>Back</Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!plan.data?.songs.length}
              onClick={async () => {
                setBusy(true);
                onClose();
                await run(() => post<LibOp>(`/api/libtools/albums/${albumId}/musicbrainz`, { releaseId, titles }), 'Tagged from MusicBrainz.');
                setBusy(false);
              }}
            >
              <Check className="h-4 w-4" /> Apply
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

/* ------------------------------------------------------------------ genres for an album or an artist */

export function GenreSheet({ target, onClose }: { target: { albumId: string } | { artistId: string }; onClose: () => void }) {
  const run = useRunner();
  const key = 'albumId' in target ? `album=${target.albumId}` : `artist=${target.artistId}`;
  const ideas = useQuery({
    queryKey: ['libtools', 'genre-ideas', key],
    queryFn: () => get<GenreIdeas>(`/api/libtools/genres/ideas?${'albumId' in target ? `albumId=${encodeURIComponent(target.albumId)}` : `artistId=${encodeURIComponent(target.artistId)}`}`),
    staleTime: 5 * 60_000,
  });
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [custom, setCustom] = useState('');
  const [step, setStep] = useState<'pick' | 'preview'>('pick');
  const d = ideas.data;
  const picked = chosen ?? d?.current ?? [];
  const albumIds = (d?.albums ?? []).map((a) => a.id).filter((id) => !skip.has(id));
  const plan = useQuery({
    queryKey: ['libtools', 'genre-plan', key, picked, albumIds],
    queryFn: () => post<TagEditPlan>('/api/libtools/genres/albums/preview', { albumIds, genres: picked }),
    enabled: step === 'preview' && albumIds.length > 0,
  });
  const [busy, setBusy] = useState(false);
  const toggle = (g: string) => setChosen(picked.some((p) => p.toLowerCase() === g.toLowerCase()) ? picked.filter((p) => p.toLowerCase() !== g.toLowerCase()) : [...picked, g]);
  const addCustom = () => {
    const g = custom.trim();
    if (g && !picked.some((p) => p.toLowerCase() === g.toLowerCase())) setChosen([...picked, g]);
    setCustom('');
  };
  const listId = `genres-${key}`;
  return (
    <Sheet open onClose={onClose} title={d ? `Genres for ${d.target.name}` : 'Genres'} wide>
      {ideas.isLoading && <Spinner className="mx-auto my-10" />}
      {ideas.isError && <ErrorNote error={ideas.error} retry={() => void ideas.refetch()} />}
      {d && step === 'pick' && (
        <div>
          <p className="text-sm text-ink-2">
            Pick the genres you want. Suggestions come from MusicBrainz{d.suggestions.some((s) => s.sources.includes('Last.fm')) ? ' and Last.fm' : ''}, where listeners vote on them; nothing is guessed from the audio.
          </p>
          <section className="mt-4">
            <h3 className="mb-2 text-sm font-semibold text-ink-2">Will be set to</h3>
            <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-2xl bg-surface-2 p-2">
              {picked.length === 0 && <span className="px-2 text-sm text-ink-3">No genre (clears it)</span>}
              {picked.map((g) => (
                <button key={g} type="button" onClick={() => toggle(g)} className="flex items-center gap-1 rounded-full bg-glass/15 px-3 py-1 text-sm font-semibold text-glass">
                  {g} <X className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>
            {d.current.length > 0 && <p className="mt-1.5 text-xs text-ink-3">Now: {d.current.join(', ')}</p>}
          </section>
          <section className="mt-4">
            <h3 className="mb-2 text-sm font-semibold text-ink-2">Suggestions</h3>
            {!d.suggestions.length && <p className="text-sm text-ink-3">No suggestions found for this one. Type a genre below.</p>}
            <div className="flex flex-wrap gap-1.5">
              {d.suggestions.map((s) => {
                const on = picked.some((p) => p.toLowerCase() === s.name.toLowerCase());
                return (
                  <button
                    key={s.name}
                    type="button"
                    onClick={() => toggle(s.name)}
                    title={`${s.sources.join(', ')} · ${s.votes} votes`}
                    className={`flex items-center gap-1 rounded-full px-3 py-1 text-sm ring-1 ring-inset ${on ? 'bg-glass/15 font-semibold text-glass ring-glass/50' : 'ring-line-strong hover:bg-surface-2'}`}
                  >
                    {on ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5 text-ink-3" />}
                    {s.name}
                    {s.inLibrary && <span className="text-xs text-ink-3">· yours</span>}
                  </button>
                );
              })}
            </div>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                addCustom();
              }}
            >
              <input
                list={listId}
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                placeholder="Another genre"
                className="h-10 min-w-0 flex-1 rounded-full border border-line-strong bg-surface-2 px-4 text-sm"
              />
              <datalist id={listId}>
                {d.libraryGenres.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
              <Button size="sm" type="submit" disabled={!custom.trim()}>
                <Plus className="h-4 w-4" /> Add
              </Button>
            </form>
          </section>
          {d.target.kind === 'artist' && d.albums.length > 0 && (
            <section className="mt-5">
              <h3 className="mb-2 text-sm font-semibold text-ink-2">Albums ({albumIds.length} of {d.albums.length})</h3>
              <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-2xl bg-surface-2">
                {d.albums.map((a) => (
                  <li key={a.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2">
                      <input
                        type="checkbox"
                        checked={!skip.has(a.id)}
                        onChange={(e) => {
                          const next = new Set(skip);
                          if (e.target.checked) next.delete(a.id);
                          else next.add(a.id);
                          setSkip(next);
                        }}
                        className="h-4 w-4 accent-[var(--color-glass)]"
                      />
                      <Artwork image={ndArt(a.coverId)} size={64} className="h-9 w-9 shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-1 text-sm font-semibold">{a.name}</span>
                        <span className="line-clamp-1 text-xs text-ink-3">{a.genres.length ? a.genres.join(', ') : 'No genre'}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Warnings items={d.errors} />
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={!albumIds.length} onClick={() => setStep('preview')}>
              Preview <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
      {d && step === 'preview' && (
        <div>
          {plan.isLoading && <Spinner className="mx-auto my-10" />}
          {plan.isError && <ErrorNote error={plan.error} retry={() => void plan.refetch()} />}
          {plan.data && (
            <>
              <TagPlanView plan={plan.data} />
              <SafetyNote />
            </>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setStep('pick')}>Back</Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!plan.data?.songs.length}
              onClick={async () => {
                setBusy(true);
                onClose();
                await run(() => post<LibOp>('/api/libtools/genres/albums', { albumIds, genres: picked }), picked.length ? `Genre set to ${picked.join(', ')}.` : 'Genre cleared.');
                setBusy(false);
              }}
            >
              <Tag className="h-4 w-4" /> Apply
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
