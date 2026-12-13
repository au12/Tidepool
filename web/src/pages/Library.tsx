import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CircleAlert, Disc3, ExternalLink, Link2, ListMusic, RefreshCw, Search, Trash2 } from 'lucide-react';
import type { CollectionItem, DownloadRequest, ImportDetail, ImportItem, ImportSummary, Me, SearchResults } from '@tidepool/shared';
import { ACTIVE_REQUEST_STATUSES, artistNames } from '@tidepool/shared';
import { PageTitle } from '../components/Shell';
import { Artwork } from '../components/Artwork';
import { GetButton } from '../components/GetButton';
import { TrackRow } from '../components/TrackRow';
import { Button, Chip, Empty, ErrorNote, Pills, Section, Sheet, Spinner, Switch, TextField } from '../components/ui';
import { useAppends, useCollection, useFollows, useImport, useImports, useMirrors, useRequests, useSaved } from '../lib/hooks';
import { appendSummary } from '../components/AddToPlaylist';
import { del, errorMessage, get, patch, post, put } from '../lib/api';
import { plural, relative } from '../lib/format';
import { toast } from '../state/toast';

type Tab = 'requests' | 'saved' | 'following' | 'playlists' | 'imports' | 'shelf';

/* ------------------------------------------------------------------ requests */

function statusLine(r: DownloadRequest): { text: string; tone: 'plain' | 'glass' | 'sand' | 'coral' } {
  switch (r.status) {
    case 'pending_approval':
      return { text: r.reason ?? 'Waiting for an OK', tone: 'sand' };
    case 'queued':
      return { text: 'Waiting its turn', tone: 'plain' };
    case 'downloading':
      return { text: r.progress?.total ? `Getting it, ${r.progress.current} of ${r.progress.total}` : 'Getting it', tone: 'glass' };
    case 'processing':
    case 'importing':
      return { text: 'Almost there', tone: 'glass' };
    case 'available':
      return { text: r.reason ?? `Ready ${relative(r.completedAt)}`, tone: 'glass' };
    case 'failed':
      return { text: r.error ?? 'Didn’t finish', tone: 'coral' };
    case 'denied':
      return { text: r.reason ? `Not approved: ${r.reason}` : 'Not approved', tone: 'coral' };
    case 'canceled':
      return { text: 'Canceled', tone: 'plain' };
  }
}

function RequestRow({ r }: { r: DownloadRequest }) {
  const qc = useQueryClient();
  const s = statusLine(r);
  const href = r.kind === 'track' ? null : `/${r.kind}/${r.tidalId}`;
  const act = async (what: 'cancel' | 'retry') => {
    try {
      await post(`/api/requests/${r.id}/${what}`);
      void qc.invalidateQueries({ queryKey: ['requests'] });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  const pct = r.progress?.total ? (r.progress.current / r.progress.total) * 100 : r.status === 'importing' || r.status === 'processing' ? 100 : 0;
  return (
    <div className="flex items-center gap-3 rounded-2xl px-2 py-2 hover:bg-surface/50">
      <Artwork image={r.image} size={112} className="h-14 w-14 shrink-0" />
      <div className="min-w-0 flex-1">
        {href ? (
          <Link to={href} className="line-clamp-1 font-semibold hover:underline">
            {r.title}
          </Link>
        ) : (
          <p className="line-clamp-1 font-semibold">{r.title}</p>
        )}
        <p className="line-clamp-1 text-sm text-ink-2">{r.subtitle}</p>
        <p className={`mt-0.5 line-clamp-1 text-sm font-semibold ${s.tone === 'glass' ? 'text-glass' : s.tone === 'sand' ? 'text-sand' : s.tone === 'coral' ? 'text-coral' : 'text-ink-3'}`}>{s.text}</p>
        {ACTIVE_REQUEST_STATUSES.includes(r.status) && r.status !== 'pending_approval' && (
          <div className="mt-1.5 h-1 max-w-xs overflow-hidden rounded-full bg-ink/10">
            <div className="h-full rounded-full bg-glass transition-[width] duration-700" style={{ width: `${Math.max(4, pct)}%` }} />
          </div>
        )}
      </div>
      {r.status === 'available' && r.listenUrl && (
        <a href={r.listenUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center gap-1.5 rounded-full bg-glass px-4 text-sm font-bold text-glass-ink">
          Listen <ExternalLink className="h-3.5 w-3.5" />
        </a>
      )}
      {(r.status === 'pending_approval' || r.status === 'queued') && (
        <Button size="sm" variant="ghost" onClick={() => void act('cancel')}>
          Cancel
        </Button>
      )}
      {r.status === 'failed' && (
        <Button size="sm" onClick={() => void act('retry')}>
          Try again
        </Button>
      )}
    </div>
  );
}

function Requests() {
  const q = useRequests();
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const all = q.data ?? [];
  const active = all.filter((r) => ACTIVE_REQUEST_STATUSES.includes(r.status));
  const done = all.filter((r) => !ACTIVE_REQUEST_STATUSES.includes(r.status));
  if (!all.length)
    return (
      <Empty title="Nothing on its way" action={<Link to="/discover"><Button variant="primary">Find something new</Button></Link>}>
        When you get a song or album, you can follow it here until it’s ready to play.
      </Empty>
    );
  return (
    <>
      {active.length > 0 && (
        <Section title="On its way" className="mt-6">
          <div className="-mx-2 grid gap-1">
            {active.map((r) => (
              <RequestRow key={r.id} r={r} />
            ))}
          </div>
        </Section>
      )}
      {done.length > 0 && (
        <Section title="Recently" className={active.length ? '' : 'mt-6'}>
          <div className="-mx-2 grid gap-1">
            {done.map((r) => (
              <RequestRow key={r.id} r={r} />
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ saved / following / playlists */

function Saved() {
  const q = useSaved();
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  const tracks = q.data ?? [];
  if (!tracks.length)
    return (
      <Empty title="No loves yet" action={<Link to="/discover"><Button variant="primary">Start swiping</Button></Link>}>
        Swipe right in Discover or tap the heart on any song, and it lands here.
      </Empty>
    );
  return (
    <div className="-mx-2 mt-6 grid gap-0.5">
      {tracks.map((t) => (
        <TrackRow key={t.id} track={t} queue={tracks} context="Your loves" />
      ))}
    </div>
  );
}

function Following() {
  const q = useFollows();
  const qc = useQueryClient();
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  const list = q.data ?? [];
  if (!list.length)
    return (
      <Empty title="You’re not following anyone yet">
        Follow an artist from their page to hear about new releases first. You can even have new music added automatically.
      </Empty>
    );
  return (
    <div className="mt-6 grid gap-2">
      {list.map((f) => (
        <div key={f.artistId} className="flex items-center gap-3 rounded-2xl bg-surface p-3">
          <Link to={`/artist/${f.artistId}`}>
            <Artwork image={f.picture} size={112} round className="h-14 w-14" />
          </Link>
          <div className="min-w-0 flex-1">
            <Link to={`/artist/${f.artistId}`} className="line-clamp-1 font-semibold hover:underline">
              {f.name}
            </Link>
            <p className="text-sm text-ink-2">{f.autoGrab ? 'New releases are added for you' : 'You’ll get a heads-up for new releases'}</p>
          </div>
          <div className="w-14">
            <Switch
              checked={f.autoGrab}
              label={`Auto-add ${f.name}`}
              onChange={async (v) => {
                await patch(`/api/follows/${f.artistId}`, { autoGrab: v }).catch((e) => toast.error(errorMessage(e)));
                void qc.invalidateQueries({ queryKey: ['follows'] });
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function Appends() {
  const q = useAppends();
  const qc = useQueryClient();
  const list = q.data ?? [];
  if (!list.length) return null;
  return (
    <Section title="Added to your playlists">
      <div className="grid gap-2">
        {list.map((a) => (
          <div key={a.id} className="flex items-center gap-3 rounded-2xl bg-surface p-3">
            <Artwork image={a.image} size={112} className="h-14 w-14" />
            <div className="min-w-0 flex-1">
              <Link to={`/playlist/${a.playlistId}`} className="line-clamp-1 font-semibold hover:underline">
                {a.title}
              </Link>
              <p className={`text-sm ${a.status === 'error' ? 'text-coral' : 'text-ink-2'}`}>{appendSummary(a)}</p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Check again"
              onClick={async () => {
                await post(`/api/appends/${a.id}/sync`).catch((e) => toast.error(errorMessage(e)));
                void qc.invalidateQueries({ queryKey: ['appends'] });
              }}
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Remove from this list"
              onClick={async () => {
                await del(`/api/appends/${a.id}`).catch((e) => toast.error(errorMessage(e)));
                void qc.invalidateQueries({ queryKey: ['appends'] });
              }}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
      </div>
      <p className="mt-2 text-sm text-ink-3">Removing one here doesn’t touch your Navidrome playlist; Tidepool just stops adding to it.</p>
    </Section>
  );
}

function Playlists() {
  const mirrors = useMirrors();
  const appends = useAppends();
  if (mirrors.isLoading || appends.isLoading) return <Spinner className="mx-auto mt-10" />;
  const none = !mirrors.data?.length && !appends.data?.length;
  return (
    <>
      {(none || !!mirrors.data?.length) && <KeptPlaylists />}
      <Appends />
    </>
  );
}

function KeptPlaylists() {
  const q = useMirrors();
  const qc = useQueryClient();
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  const list = q.data ?? [];
  if (!list.length)
    return (
      <Empty title="No playlists kept in Navidrome yet">
        Open any Tidal playlist and choose “Keep it in Navidrome” for a new playlist, or “Add to a playlist” to add its songs to one you already have. You can also import one from Spotify or Apple Music.
      </Empty>
    );
  return (
    <div className="mt-6 grid gap-2">
      {list.map((m) => (
        <div key={m.id} className="flex items-center gap-3 rounded-2xl bg-surface p-3">
          <Artwork image={m.image} size={112} className="h-14 w-14" />
          <div className="min-w-0 flex-1">
            {m.kind === 'tidal' ? (
              <Link to={`/playlist/${m.playlistId}`} className="line-clamp-1 font-semibold hover:underline">
                {m.title}
              </Link>
            ) : (
              <Link to={`/library/import/${m.playlistId}`} className="line-clamp-1 font-semibold hover:underline">
                {m.title}
              </Link>
            )}
            <p className={`text-sm ${m.status === 'error' ? 'text-coral' : 'text-ink-2'}`}>
              {m.status === 'error' ? m.error : m.status === 'synced' ? `All ${m.trackCount} songs in Navidrome` : `${m.availableCount} of ${m.trackCount} songs in Navidrome so far`}
            </p>
          </div>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Update now"
            onClick={async () => {
              await post(`/api/mirrors/${m.id}/sync`).catch((e) => toast.error(errorMessage(e)));
              void qc.invalidateQueries({ queryKey: ['mirrors'] });
            }}
          >
            <RefreshCw className="h-4 w-4" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Stop keeping this playlist"
            onClick={async () => {
              await del(`/api/mirrors/${m.id}`).catch((e) => toast.error(errorMessage(e)));
              void qc.invalidateQueries({ queryKey: ['mirrors'] });
            }}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <p className="mt-2 text-sm text-ink-3">Stopping keeps the playlist in Navidrome; Tidepool just stops updating it.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ imports */

function Imports() {
  const q = useImports();
  const [params, setParams] = useSearchParams();
  const [url, setUrl] = useState(params.get('url') ?? '');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const start = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    try {
      const imp = await post<ImportSummary>('/api/imports', { url: url.trim() });
      void qc.invalidateQueries({ queryKey: ['imports'] });
      setParams({ tab: 'imports' }, { replace: true });
      navigate(`/library/import/${imp.id}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-6">
      <form onSubmit={start} className="rounded-3xl bg-surface p-5">
        <h2 className="text-xl font-[700]">Bring a playlist over</h2>
        <p className="mt-1 text-ink-2">Paste a public Spotify or Apple Music playlist link. Tidepool finds each song on Tidal, gets what you’re missing, and builds the playlist in Navidrome.</p>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://open.spotify.com/playlist/…"
            inputMode="url"
            autoCapitalize="none"
            aria-label="Playlist link"
            className="h-12 min-w-0 flex-1 rounded-2xl border border-line-strong bg-bg px-4 text-base outline-none focus:border-glass"
          />
          <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!url.trim()}>
            <Link2 className="h-5 w-5" />
            Import
          </Button>
        </div>
      </form>
      {(q.data ?? []).length > 0 && (
        <Section title="Your imports">
          <div className="grid gap-2">
            {(q.data ?? []).map((i) => (
              <Link key={i.id} to={`/library/import/${i.id}`} className="flex items-center gap-3 rounded-2xl bg-surface p-3 transition hover:bg-surface-2">
                <Artwork image={i.image} size={112} className="h-14 w-14" />
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-1 font-semibold">{i.title}</p>
                  <p className="text-sm text-ink-2">
                    {i.status === 'fetching' || i.status === 'matching'
                      ? `Matching songs… ${i.matched + i.review + i.missing} of ${i.total || '?'}`
                      : i.status === 'failed'
                        ? i.error
                        : `${i.matched} of ${i.total} songs found${i.status === 'committed' ? ', added' : ''}`}
                  </p>
                </div>
                <Chip tone={i.source === 'spotify' ? 'glass' : 'coral'}>{i.source === 'spotify' ? 'Spotify' : 'Apple Music'}</Chip>
              </Link>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}

function FixMatch({ item, importId, onClose }: { item: ImportItem | null; importId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResults | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (item) {
      const query = `${item.source.artists[0] ?? ''} ${item.source.title}`.trim();
      setQ(query);
      setResults(null);
      void get<SearchResults>(`/api/search?q=${encodeURIComponent(query)}`).then(setResults).catch(() => {});
    }
  }, [item]);
  const choose = async (trackId: string | null) => {
    if (!item) return;
    setBusy(true);
    try {
      const d = await patch<ImportDetail>(`/api/imports/${importId}/items/${item.index}`, { trackId });
      qc.setQueryData(['import', importId], d);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={!!item} onClose={onClose} title="Pick the right song" wide>
      {item && (
        <>
          <p className="-mt-1 text-ink-2">
            Looking for <span className="font-semibold text-ink">{item.source.title}</span> by {item.source.artists.join(', ') || 'unknown artist'}
          </p>
          <form
            className="mt-4 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void get<SearchResults>(`/api/search?q=${encodeURIComponent(q)}`).then(setResults);
            }}
          >
            <input value={q} onChange={(e) => setQ(e.target.value)} className="h-11 min-w-0 flex-1 rounded-2xl border border-line-strong bg-bg px-4 outline-none focus:border-glass" aria-label="Search Tidal" />
            <Button type="submit">
              <Search className="h-4 w-4" />
            </Button>
          </form>
          <div className="mt-3 grid gap-1">
            {!results && <Spinner className="mx-auto my-6" />}
            {results?.tracks.slice(0, 8).map((t) => (
              <button key={t.id} type="button" disabled={busy} onClick={() => void choose(t.id)} className="flex items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-surface-2">
                <Artwork image={t.album?.cover} size={96} className="h-11 w-11" />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-1 font-semibold">{t.title}</span>
                  <span className="line-clamp-1 text-sm text-ink-2">
                    {artistNames(t.artists)}
                    {t.album ? `, ${t.album.title}` : ''}
                  </span>
                </span>
              </button>
            ))}
          </div>
          <Button variant="ghost" className="mt-3" onClick={() => void choose(null)} disabled={busy}>
            Skip this song
          </Button>
        </>
      )}
    </Sheet>
  );
}

export function ImportPage() {
  const { id = '' } = useParams();
  const q = useImport(id);
  const qc = useQueryClient();
  const [fixing, setFixing] = useState<ImportItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [includeReview, setIncludeReview] = useState(true);
  if (q.isLoading) return <Spinner className="mx-auto mt-16" />;
  if (q.isError || !q.data) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const d = q.data;
  const working = d.status === 'fetching' || d.status === 'matching';
  const done = d.matched + d.review + d.missing;
  const commit = async () => {
    setBusy(true);
    try {
      const r = await post<ImportDetail>(`/api/imports/${id}/commit`, { includeReview });
      qc.setQueryData(['import', id], r);
      void qc.invalidateQueries({ queryKey: ['requests'] });
      void qc.invalidateQueries({ queryKey: ['mirrors'] });
      toast.success('On its way. The playlist will appear in Navidrome as songs arrive.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="pt-4 lg:pt-0">
      <Link to="/library?tab=imports" className="-ml-1 inline-flex h-10 items-center gap-1.5 text-sm font-semibold text-ink-2 hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Imports
      </Link>
      <h1 className="mt-2 text-[2.25rem] font-[760] leading-tight">{d.title}</h1>
      <p className="mt-1 text-ink-2">
        {working
          ? `Finding songs on Tidal… ${done} of ${d.total || '?'}`
          : d.status === 'failed'
            ? d.error
            : `${d.matched} found, ${d.review} to double-check, ${d.missing} not on Tidal`}
      </p>
      {d.error && d.status !== 'failed' && <p className="mt-1 text-sm text-sand">{d.error}</p>}
      {working && (
        <div className="mt-4 h-1.5 max-w-md overflow-hidden rounded-full bg-ink/10">
          <div className="h-full rounded-full bg-glass transition-[width] duration-500" style={{ width: `${d.total ? (done / d.total) * 100 : 5}%` }} />
        </div>
      )}
      {(d.status === 'ready' || d.status === 'committed') && (
        <div className="mt-5 flex flex-wrap items-center gap-4 rounded-3xl bg-surface p-4">
          <Button variant="primary" size="lg" loading={busy} onClick={() => void commit()}>
            <ListMusic className="h-5 w-5" />
            {d.status === 'committed' ? 'Update playlist' : 'Get the songs and build the playlist'}
          </Button>
          {d.review > 0 && (
            <div className="min-w-[14rem] flex-1">
              <Switch checked={includeReview} onChange={setIncludeReview} label="Include close matches" description={`${d.review} songs look right but aren’t certain.`} />
            </div>
          )}
        </div>
      )}
      <div className="mt-6 grid gap-1">
        {d.items.map((it) => (
          <div key={it.index} className="flex items-center gap-3 rounded-2xl px-2 py-2 hover:bg-surface/50">
            <span className="w-6 text-center text-sm text-ink-3 numeric">{it.index + 1}</span>
            {it.match ? <Artwork image={it.match.album?.cover} size={96} className="h-11 w-11 shrink-0" /> : <div className="h-11 w-11 shrink-0 rounded-[var(--radius-art)] bg-surface" />}
            <div className="min-w-0 flex-1">
              <p className="line-clamp-1 font-semibold">{it.source.title}</p>
              <p className="line-clamp-1 text-sm text-ink-2">
                {it.match && it.status !== 'skipped' ? (
                  <>
                    {artistNames(it.match.artists)}
                    {it.match.album ? `, ${it.match.album.title}` : ''}
                  </>
                ) : (
                  it.source.artists.join(', ')
                )}
              </p>
            </div>
            {it.status === 'matched' && <Check className="h-5 w-5 text-glass" aria-label="Found" />}
            {it.status === 'review' && <Chip tone="sand">Check</Chip>}
            {it.status === 'missing' && <Chip tone="coral">Not found</Chip>}
            {it.status === 'skipped' && <Chip>Skipped</Chip>}
            {!working && d.status !== 'committed' && (
              <Button size="sm" variant="ghost" onClick={() => setFixing(it)}>
                Fix
              </Button>
            )}
          </div>
        ))}
      </div>
      <FixMatch item={fixing} importId={id} onClose={() => setFixing(null)} />
    </div>
  );
}

/* ------------------------------------------------------------------ shelf (Discogs) */

function ShelfItem({ it, onFix }: { it: CollectionItem; onFix: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl px-2 py-2 hover:bg-surface/50">
      <Artwork image={it.match?.cover ?? it.cover} size={112} className="h-14 w-14 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-1 font-semibold">{it.title}</p>
        <p className="line-clamp-1 text-sm text-ink-2">
          {it.artist}
          {it.year ? `, ${it.year}` : ''}
          {it.format ? `, ${it.format.split(' · ')[0]}` : ''}
        </p>
      </div>
      {it.status === 'in-library' && <Chip tone="glass">In your library</Chip>}
      {it.status === 'requested' && <Chip tone="glass">On its way</Chip>}
      {it.status === 'pending' && <Chip>Matching…</Chip>}
      {it.status === 'not-on-tidal' && (
        <button type="button" onClick={onFix} className="text-sm font-semibold text-ink-3 hover:text-ink-2">
          Not on Tidal
        </button>
      )}
      {it.status === 'review' && (
        <Button size="sm" variant="ghost" onClick={onFix}>
          Check match
        </Button>
      )}
      {it.status === 'ready' && it.match && <GetButton kind="album" id={it.match.id} lib={it.match.lib} req={it.match.req} variant="icon" />}
    </div>
  );
}

function Shelf({ me }: { me: Me }) {
  const q = useCollection();
  const qc = useQueryClient();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<'missing' | 'all'>('missing');
  const [fixing, setFixing] = useState<CollectionItem | null>(null);
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError || !q.data) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const d = q.data;
  if (!d.account) {
    return (
      <form
        className="mt-6 rounded-3xl bg-surface p-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            qc.setQueryData(['collection'], await put('/api/collection/account', { token: token.trim() }));
            toast.success('Connected to Discogs. Matching your shelf now.');
          } catch (err) {
            toast.error(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Disc3 className="h-8 w-8 text-glass" />
        <h2 className="mt-3 text-xl font-[700]">Your records and CDs, on tap</h2>
        <p className="mt-1 text-ink-2">
          Connect your Discogs collection and Tidepool matches every release to Tidal by its barcode. Then you can get anything you own that isn’t in your library yet, in one tap.
        </p>
        <TextField
          className="mt-4"
          label="Discogs personal access token"
          hint={
            <>
              Create one at discogs.com → Settings → Developers → “Generate new token”. {me.isAdmin ? '' : 'Only you can see your shelf.'}
            </>
          }
          value={token}
          onChange={(e) => setToken(e.target.value)}
          autoCapitalize="none"
          autoCorrect="off"
        />
        <Button type="submit" variant="primary" size="lg" className="mt-4" loading={busy} disabled={token.trim().length < 20}>
          Connect Discogs
        </Button>
      </form>
    );
  }
  const items = filter === 'missing' ? d.items.filter((i) => i.status === 'ready' || i.status === 'review' || i.status === 'pending') : d.items;
  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-surface p-4">
        <div>
          <p className="font-semibold">Discogs: {d.account.username}</p>
          <p className="text-sm text-ink-2">
            {d.syncing
              ? `Matching your shelf… ${d.progress?.current ?? 0} of ${d.progress?.total || '?'}`
              : `${plural(d.items.length, 'release')}. ${d.counts['in-library']} in your library, ${d.counts.ready} ready to get.`}
          </p>
          {d.account.error && <p className="mt-1 flex items-center gap-1 text-sm text-coral"><CircleAlert className="h-4 w-4" /> {d.account.error}</p>}
        </div>
        <div className="flex gap-2">
          {d.counts.ready > 0 && (
            <Button
              variant="primary"
              onClick={async () => {
                try {
                  const r = await post<{ queued: number }>('/api/collection/grab', { allReady: true });
                  toast.success(`${plural(r.queued, 'album')} on the way.`);
                  void qc.invalidateQueries({ queryKey: ['collection'] });
                  void qc.invalidateQueries({ queryKey: ['requests'] });
                } catch (err) {
                  toast.error(errorMessage(err));
                }
              }}
            >
              Get all {d.counts.ready}
            </Button>
          )}
          <Button
            disabled={d.syncing}
            onClick={async () => {
              await post('/api/collection/sync').catch((e) => toast.error(errorMessage(e)));
              void qc.invalidateQueries({ queryKey: ['collection'] });
            }}
          >
            <RefreshCw className={`h-4 w-4 ${d.syncing ? 'animate-spin' : ''}`} />
            Sync
          </Button>
        </div>
      </div>
      <Pills
        className="mt-5"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'missing', label: 'Not in your library yet', badge: d.counts.ready },
          { value: 'all', label: 'Everything' },
        ]}
      />
      <div className="-mx-2 mt-3 grid gap-0.5">
        {items.map((it) => (
          <ShelfItem key={it.releaseId} it={it} onFix={() => setFixing(it)} />
        ))}
        {!items.length && <p className="py-10 text-center text-ink-2">Everything on your shelf is already in your library.</p>}
      </div>
      <ShelfFix item={fixing} onClose={() => setFixing(null)} />
    </div>
  );
}

function ShelfFix({ item, onClose }: { item: CollectionItem | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [results, setResults] = useState<SearchResults | null>(null);
  useEffect(() => {
    if (item) {
      setResults(null);
      void get<SearchResults>(`/api/search?q=${encodeURIComponent(`${item.artist} ${item.title}`)}`).then(setResults).catch(() => {});
    }
  }, [item]);
  const choose = async (albumId: string | null) => {
    if (!item) return;
    try {
      await patch(`/api/collection/items/${item.releaseId}`, { albumId });
      void qc.invalidateQueries({ queryKey: ['collection'] });
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  return (
    <Sheet open={!!item} onClose={onClose} title="Which one is it?" wide>
      {item && (
        <>
          <p className="-mt-1 text-ink-2">
            {item.artist}, {item.title}
            {item.year ? ` (${item.year})` : ''}
          </p>
          <div className="mt-3 grid gap-1">
            {!results && <Spinner className="mx-auto my-6" />}
            {results?.albums.slice(0, 8).map((a) => (
              <button key={a.id} type="button" onClick={() => void choose(a.id)} className="flex items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-surface-2">
                <Artwork image={a.cover} size={96} className="h-12 w-12" />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-1 font-semibold">{a.title}</span>
                  <span className="line-clamp-1 text-sm text-ink-2">
                    {artistNames(a.artists)}, {a.releaseDate?.slice(0, 4)}, {plural(a.numberOfTracks, 'song')}
                  </span>
                </span>
              </button>
            ))}
            {results && !results.albums.length && <p className="py-6 text-center text-ink-2">No albums found on Tidal.</p>}
          </div>
          <Button variant="ghost" className="mt-3" onClick={() => void choose(null)}>
            It’s not on Tidal
          </Button>
        </>
      )}
    </Sheet>
  );
}

/* ------------------------------------------------------------------ page */

export function Library({ me }: { me: Me }) {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'requests';
  const requests = useRequests();
  const activeCount = (requests.data ?? []).filter((r) => ACTIVE_REQUEST_STATUSES.includes(r.status)).length;
  const set = (t: Tab) => setParams(t === 'requests' ? {} : { tab: t }, { replace: true });
  return (
    <div className="pt-2 lg:pt-0">
      <PageTitle>Library</PageTitle>
      <Pills
        value={tab}
        onChange={set}
        options={[
          { value: 'requests', label: 'On its way', badge: activeCount },
          { value: 'saved', label: 'Loves' },
          { value: 'following', label: 'Following' },
          { value: 'playlists', label: 'Playlists' },
          { value: 'imports', label: 'Imports' },
          { value: 'shelf', label: 'My shelf' },
        ]}
      />
      {tab === 'requests' && <Requests />}
      {tab === 'saved' && <Saved />}
      {tab === 'following' && <Following />}
      {tab === 'playlists' && <Playlists />}
      {tab === 'imports' && <Imports />}
      {tab === 'shelf' && <Shelf me={me} />}
    </div>
  );
}
