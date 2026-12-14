import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pause, Play, Plus, Search, Trash2 } from 'lucide-react';
import type { RadioSearchResult, RadioStation } from '@tidepool/shared';
import { PageTitle } from '../components/Shell';
import { Artwork } from '../components/Artwork';
import { Equalizer } from '../components/PlayButton';
import { Button, Empty, ErrorNote, IconButton, Section, Sheet, Spinner, TextField } from '../components/ui';
import { del, errorMessage, get, post } from '../lib/api';
import { useMe } from '../lib/hooks';
import { radioTrack, usePlayer } from '../state/player';
import { toast } from '../state/toast';

const GENRES = ['jazz', 'classical', 'news', 'rock', 'chillout', 'pop', 'hiphop', 'country', 'ambient', 'talk'];

function useStations() {
  return useQuery({ queryKey: ['radio'], queryFn: () => get<RadioStation[]>('/api/radio') });
}

function StationRow({ s, onRemove }: { s: RadioStation; onRemove?: () => void }) {
  const playingId = usePlayer((st) => (st.current?.id === `radio:${s.id}` ? (st.isPlaying ? 'playing' : 'paused') : null));
  const play = () => {
    const p = usePlayer.getState();
    if (playingId) p.toggle();
    else p.play(radioTrack(s), { queue: [radioTrack(s)], context: 'Radio' });
  };
  return (
    <div className="group flex items-center gap-3 rounded-2xl px-2 py-2 hover:bg-surface/60">
      <button type="button" onClick={play} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`${playingId === 'playing' ? 'Pause' : 'Play'} ${s.name}`}>
        <span className="relative h-12 w-12 shrink-0">
          <Artwork image={`radio:${s.id}`} size={96} className="h-12 w-12 rounded-xl" />
          <span className={`absolute inset-0 flex items-center justify-center rounded-xl bg-black/45 ${playingId ? '' : 'opacity-0 group-hover:opacity-100'}`}>
            {playingId === 'playing' ? <Equalizer /> : <Play className="h-5 w-5 text-white" fill="currentColor" />}
          </span>
        </span>
        <span className="min-w-0">
          <span className={`line-clamp-1 font-semibold ${playingId ? 'text-glass' : ''}`}>{s.name}</span>
          <span className="line-clamp-1 text-sm text-ink-2">{[s.country, ...s.tags].filter(Boolean).join(' · ') || 'Internet radio'}{s.bitrate ? ` · ${s.codec ?? ''} ${s.bitrate} kbps` : ''}</span>
        </span>
      </button>
      {playingId === 'playing' && (
        <IconButton label="Pause" onClick={() => usePlayer.getState().pause()} className="h-9 w-9">
          <Pause className="h-5 w-5" />
        </IconButton>
      )}
      {onRemove && (
        <IconButton label={`Remove ${s.name}`} onClick={onRemove} className="h-9 w-9 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
          <Trash2 className="h-4 w-4" />
        </IconButton>
      )}
    </div>
  );
}

function FindStations({ open, onClose, saved }: { open: boolean; onClose: () => void; saved: RadioStation[] }) {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState<{ q: string; tag?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const results = useQuery({
    queryKey: ['radio', 'search', query],
    queryFn: () => get<RadioSearchResult[]>(`/api/radio/search?${new URLSearchParams({ q: query!.q, ...(query!.tag ? { tag: query!.tag } : {}) })}`),
    enabled: !!query,
  });
  const have = new Set(saved.map((s) => s.name.toLowerCase()));
  const add = async (r: RadioSearchResult) => {
    setBusy(r.uuid);
    try {
      qc.setQueryData(['radio'], await post<RadioStation[]>('/api/radio', { name: r.name, streamUrl: r.streamUrl, homePageUrl: r.homePageUrl, favicon: r.favicon, tags: r.tags, country: r.country, codec: r.codec, bitrate: r.bitrate }));
      toast.success(`Added ${r.name}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Find stations" wide>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) setQuery({ q: q.trim() });
        }}
      >
        <TextField label="Station name" placeholder="KEXP, BBC Radio 6, Jazz24…" value={q} onChange={(e) => setQ(e.target.value)} className="flex-1" />
        <Button type="submit" variant="primary" disabled={!q.trim()}>
          <Search className="h-4 w-4" /> Search
        </Button>
      </form>
      <div className="mt-3 flex flex-wrap gap-2">
        {GENRES.map((g) => (
          <button key={g} type="button" onClick={() => setQuery({ q: '', tag: g })} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${query?.tag === g ? 'bg-glass text-glass-ink' : 'bg-surface-2 text-ink-2 hover:text-ink'}`}>
            {g}
          </button>
        ))}
      </div>
      <div className="mt-4 grid gap-1">
        {results.isLoading && <Spinner className="mx-auto my-6" />}
        {results.isError && <ErrorNote error={results.error} />}
        {results.data?.length === 0 && <p className="py-6 text-center text-ink-3">No stations found.</p>}
        {results.data?.map((r) => (
          <div key={r.uuid} className="flex items-center gap-3 rounded-2xl px-2 py-2 hover:bg-surface-2/60">
            <Artwork image={r.favicon ? `radio:${r.uuid}` : null} size={80} className="h-10 w-10 shrink-0 rounded-lg" />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-1 font-semibold">{r.name}</span>
              <span className="line-clamp-1 text-sm text-ink-2">{[r.country, ...r.tags].filter(Boolean).join(' · ')}{r.bitrate ? ` · ${r.codec ?? ''} ${r.bitrate} kbps` : ''}</span>
            </span>
            {have.has(r.name.toLowerCase()) ? (
              <span className="text-sm font-semibold text-ink-3">Added</span>
            ) : (
              <Button size="sm" loading={busy === r.uuid} disabled={!!busy} onClick={() => void add(r)}>
                <Plus className="h-4 w-4" /> Add
              </Button>
            )}
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs text-ink-3">Station directory from radio-browser.info. Stations are saved in Navidrome, so other apps see them too.</p>
    </Sheet>
  );
}

export function RadioPage() {
  const q = useStations();
  const me = useMe().data;
  const qc = useQueryClient();
  const [find, setFind] = useState(false);
  const stations = q.data ?? [];
  const remove = async (s: RadioStation) => {
    try {
      qc.setQueryData(['radio'], await del<RadioStation[]>(`/api/radio/${encodeURIComponent(s.id)}`));
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  return (
    <div className="pt-2 lg:pt-0">
      <PageTitle
        action={
          <Button variant="primary" onClick={() => setFind(true)}>
            <Plus className="h-4 w-4" /> Find stations
          </Button>
        }
      >
        Radio
      </PageTitle>
      {q.isLoading && <Spinner className="mx-auto mt-10" />}
      {q.isError && <ErrorNote error={q.error} retry={() => q.refetch()} />}
      {q.data && !stations.length && (
        <Empty title="No stations yet" action={<Button variant="primary" onClick={() => setFind(true)}>Find stations</Button>}>
          Add internet radio stations from around the world. They play here and in the apps.
        </Empty>
      )}
      {stations.length > 0 && (
        <Section title="Your stations" className="mt-2">
          <div className="-mx-2 grid gap-0.5 md:grid-cols-2">
            {stations.map((s) => (
              <StationRow key={s.id} s={s} onRemove={me?.isAdmin ? () => void remove(s) : undefined} />
            ))}
          </div>
        </Section>
      )}
      <FindStations open={find} onClose={() => setFind(false)} saved={stations} />
    </div>
  );
}
