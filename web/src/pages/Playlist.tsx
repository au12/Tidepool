import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Check, ListMusic, RefreshCw } from 'lucide-react';
import type { MirrorInfo, PlaylistDetail, Track } from '@tidepool/shared';
import { AddToPlaylistButton, AppendStatus } from '../components/AddToPlaylist';
import { DetailHero } from '../components/DetailHero';
import { GetButton } from '../components/GetButton';
import { PlayButton } from '../components/PlayButton';
import { TrackRow } from '../components/TrackRow';
import { Button, ErrorNote } from '../components/ui';
import { useMix, usePlaylist } from '../lib/hooks';
import { errorMessage, post } from '../lib/api';
import { longDuration, plural, relative } from '../lib/format';
import { toast } from '../state/toast';

function Coverage({ tracks }: { tracks: Track[] }) {
  const have = tracks.filter((t) => t.lib?.state === 'full').length;
  if (!tracks.length) return null;
  return (
    <p className="mt-3 text-sm font-semibold text-ink-2">
      {have === tracks.length ? 'Every song is already in your library.' : have ? `You already have ${have} of ${tracks.length} songs.` : 'None of these are in your library yet.'}
    </p>
  );
}

function MirrorButton({ detail }: { detail: PlaylistDetail }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const m = detail.mirror;
  if (m) {
    return (
      <span className="inline-flex h-12 items-center gap-2 rounded-full px-3 text-sm font-semibold text-glass" title={m.lastSyncedAt ? `Updated ${relative(m.lastSyncedAt)}` : undefined}>
        {m.status === 'synced' ? <Check className="h-5 w-5" /> : <RefreshCw className="h-4 w-4 animate-spin [animation-duration:3s]" />}
        {m.status === 'synced' ? 'Kept in Navidrome' : `In Navidrome, ${m.availableCount} of ${m.trackCount} so far`}
      </span>
    );
  }
  return (
    <Button
      variant="secondary"
      size="lg"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const mirror = await post<MirrorInfo>('/api/mirrors', { playlistId: detail.playlist.id });
          qc.setQueryData<PlaylistDetail>(['playlist', detail.playlist.id], (d) => (d ? { ...d, mirror } : d));
          void qc.invalidateQueries({ queryKey: ['mirrors'] });
          toast.success('This playlist will show up in Navidrome and stay up to date.');
        } catch (err) {
          toast.error(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <ListMusic className="h-5 w-5" />
      Keep it in Navidrome
    </Button>
  );
}

export function Playlist() {
  const { id = '' } = useParams();
  const q = usePlaylist(id);
  const waiting = !!q.data?.appends?.some((a) => a.status === 'waiting');
  const refetch = q.refetch;
  // Songs join the chosen playlist as downloads land; keep the status line fresh meanwhile.
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void refetch(), 20_000);
    return () => clearInterval(t);
  }, [waiting, refetch]);
  if (q.isLoading) return <div className="skeleton mx-auto mt-12 aspect-square w-64 rounded-[1.1rem]" />;
  if (q.isError || !q.data) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const { playlist: p, tracks } = q.data;
  return (
    <div>
      <DetailHero
        image={p.image}
        kicker={p.editorial ? 'Playlist by TIDAL' : p.creator ? `Playlist by ${p.creator}` : 'Playlist'}
        title={p.title}
        meta={`${plural(tracks.length, 'song')}${p.duration ? `, ${longDuration(p.duration)}` : ''}`}
        actions={
          <>
            <PlayButton track={tracks.find((t) => t.streamable)} queue={tracks} context={p.title} size="lg" label={`Play ${p.title}`} />
            <GetButton kind="playlist" id={p.id} req={p.req} />
            <MirrorButton detail={q.data} />
            <AddToPlaylistButton detail={q.data} />
          </>
        }
      >
        <AppendStatus appends={q.data.appends} onChange={() => void refetch()} />
        {p.description && <p className="mx-auto mt-3 line-clamp-3 max-w-[60ch] text-ink-2 md:mx-0">{p.description}</p>}
        <Coverage tracks={tracks} />
      </DetailHero>
      <div className="-mx-2 mt-4 grid gap-0.5">
        {tracks.map((t) => (
          <TrackRow key={t.id} track={t} queue={tracks} context={p.title} />
        ))}
      </div>
    </div>
  );
}

export function Mix() {
  const { id = '' } = useParams();
  const q = useMix(id);
  if (q.isLoading) return <div className="skeleton mx-auto mt-12 aspect-square w-64 rounded-[1.1rem]" />;
  if (q.isError || !q.data) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const { mix, tracks } = q.data;
  return (
    <div>
      <DetailHero
        image={mix.image}
        kicker="Mix"
        title={mix.title}
        meta={mix.subtitle ?? plural(tracks.length, 'song')}
        actions={
          <>
            <PlayButton track={tracks[0]} queue={tracks} context={mix.title} size="lg" label={`Play ${mix.title}`} />
            <GetButton kind="mix" id={mix.id} label="Get the mix" />
          </>
        }
      >
        <Coverage tracks={tracks} />
      </DetailHero>
      <div className="-mx-2 mt-4 grid gap-0.5">
        {tracks.map((t) => (
          <TrackRow key={t.id} track={t} queue={tracks} context={mix.title} />
        ))}
      </div>
    </div>
  );
}
