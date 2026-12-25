import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Disc3, Heart, MoreHorizontal, Radio, UserRound } from 'lucide-react';
import type { Track } from '@tidepool/shared';
import { Artwork } from './Artwork';
import { GetButton } from './GetButton';
import { Equalizer } from './PlayButton';
import { IconButton, Sheet } from './ui';
import { PlaylistMenuItems, PlaylistSheets, type PlaylistView } from './SongPlaylists';
import { navidromeSongId, useIsCurrent, usePlayer } from '../state/player';
import { duration } from '../lib/format';
import { useFeedback } from '../lib/hooks';
import { toast } from '../state/toast';

interface Props {
  track: Track;
  queue?: Track[];
  context?: string;
  index?: number;
  showArt?: boolean;
  subtitle?: string;
}

/** A song: tap to preview, the button on the right gets it. */
export function TrackRow({ track, queue, context, index, showArt = true, subtitle }: Props) {
  const { current, playing } = useIsCurrent(track.id);
  const play = usePlayer((s) => s.toggle);
  const [menu, setMenu] = useState(false);
  const title = track.version ? `${track.title} (${track.version})` : track.title;
  return (
    <div className={`group flex items-center gap-3 rounded-2xl px-2 py-1.5 transition ${current ? 'bg-surface/80' : 'hover:bg-surface/50'}`}>
      <button
        type="button"
        onClick={() => play(track, { queue, context })}
        disabled={!track.streamable}
        className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:opacity-50"
        aria-label={`${playing ? 'Pause' : 'Play'} ${title}`}
      >
        {showArt ? (
          <div className="relative h-12 w-12 shrink-0">
            <Artwork image={track.album?.cover} size={96} className="h-12 w-12" />
            {current && (
              <span className="absolute inset-0 flex items-center justify-center rounded-[var(--radius-art)] bg-black/45">
                {playing ? <Equalizer /> : <span className="h-2.5 w-2.5 rounded-full bg-glass" />}
              </span>
            )}
          </div>
        ) : (
          <span className="w-7 shrink-0 text-center text-sm text-ink-3 numeric">{current && playing ? <Equalizer /> : (index ?? track.trackNumber ?? '')}</span>
        )}
        <span className="min-w-0 flex-1">
          <span className={`line-clamp-1 font-semibold ${current ? 'text-glass' : 'text-ink'}`}>
            {title}
            {track.explicit && <span className="ml-1.5 inline-block translate-y-[-1px] rounded bg-ink-3/30 px-1 text-[0.65rem] font-bold text-ink-2">E</span>}
          </span>
          <span className="line-clamp-1 text-sm text-ink-2">{subtitle ?? track.artists.map((a) => a.name).join(', ')}</span>
        </span>
      </button>
      <span className="hidden w-12 shrink-0 text-right text-sm text-ink-3 numeric sm:block">{duration(track.duration)}</span>
      <GetButton kind="track" id={track.id} lib={track.lib} req={track.req} variant="icon" />
      <IconButton label="More" onClick={() => setMenu(true)} className="-ml-1">
        <MoreHorizontal className="h-5 w-5" />
      </IconButton>
      <TrackMenu track={track} open={menu} onClose={() => setMenu(false)} />
    </div>
  );
}

export function TrackMenu({ track, open, onClose }: { track: Track; open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const fb = useFeedback();
  const [view, setView] = useState<PlaylistView>(null);
  // A copy in your library can be on playlists.
  const songId = navidromeSongId(track);
  const go = (to: string) => {
    onClose();
    navigate(to);
  };
  return (
    <>
      <Sheet open={open && !view} onClose={onClose} title={track.title}>
        <div className="mb-4 flex items-center gap-3">
          <Artwork image={track.album?.cover} size={128} className="h-16 w-16" />
          <div className="min-w-0">
            <p className="line-clamp-1 font-semibold">{track.artists.map((a) => a.name).join(', ')}</p>
            {track.album && <p className="line-clamp-1 text-sm text-ink-2">{track.album.title}</p>}
          </div>
        </div>
        <div className="grid gap-1">
          <MenuItem icon={<Heart className="h-5 w-5 text-coral" />} label="Love it" onClick={() => fb.mutate({ trackId: track.id, verdict: 'love', source: 'menu' }, { onSuccess: () => { toast.love('Saved to your loves'); onClose(); } })} />
          <MenuItem icon={<Radio className="h-5 w-5" />} label="Discover more like this" onClick={() => go(`/discover?source=radio:track:${track.id}`)} />
          {songId && <PlaylistMenuItems songId={songId} onPick={setView} />}
          {track.album && <MenuItem icon={<Disc3 className="h-5 w-5" />} label="Go to album" onClick={() => go(`/album/${track.album!.id}`)} />}
          {track.artists[0] && <MenuItem icon={<UserRound className="h-5 w-5" />} label={`Go to ${track.artists[0].name}`} onClick={() => go(`/artist/${track.artists[0]!.id}`)} />}
        </div>
        {track.album && (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
            <GetButton kind="track" id={track.id} lib={track.lib} req={track.req} label="Get this song" />
            <Link to={`/album/${track.album.id}`} onClick={onClose} className="inline-flex h-12 items-center rounded-full px-4 font-semibold text-ink-2 hover:text-ink">
              See the album
            </Link>
          </div>
        )}
      </Sheet>
      {songId && <PlaylistSheets songId={songId} title={track.title} view={open ? view : null} setView={setView} onClose={() => { setView(null); onClose(); }} />}
    </>
  );
}

function MenuItem({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex h-12 items-center gap-3 rounded-2xl px-3 text-left font-semibold text-ink hover:bg-surface-2">
      {icon}
      {label}
    </button>
  );
}
