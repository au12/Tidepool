import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, BellRing, Radio } from 'lucide-react';
import type { ArtistDetail, FollowInfo } from '@tidepool/shared';
import { DetailHero } from '../components/DetailHero';
import { GetButton } from '../components/GetButton';
import { PlayButton } from '../components/PlayButton';
import { AlbumTile, ArtistTile, Rail } from '../components/Tiles';
import { TrackRow } from '../components/TrackRow';
import { Button, ErrorNote, Pills, Section, Sheet, Switch } from '../components/ui';
import { useArtist } from '../lib/hooks';
import { del, patch, post, errorMessage } from '../lib/api';
import { plural, year } from '../lib/format';
import { toast } from '../state/toast';

function FollowControl({ detail }: { detail: ArtistDetail }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const f = detail.follow;
  const set = (follow: FollowInfo | null) => {
    qc.setQueryData<ArtistDetail>(['artist', detail.artist.id], (d) => (d ? { ...d, follow } : d));
    void qc.invalidateQueries({ queryKey: ['follows'] });
  };
  const follow = async () => {
    setBusy(true);
    try {
      set(await post<FollowInfo>('/api/follows', { artistId: detail.artist.id, autoGrab: false }));
      toast.success(`Following ${detail.artist.name}. You’ll hear about new music first.`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  if (!f) {
    return (
      <Button variant="secondary" size="lg" onClick={() => void follow()} loading={busy}>
        <Bell className="h-5 w-5" />
        Follow
      </Button>
    );
  }
  return (
    <>
      <Button variant="secondary" size="lg" onClick={() => setOpen(true)}>
        <BellRing className="h-5 w-5 text-glass" />
        Following
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title={detail.artist.name}>
        <Switch
          checked={f.autoGrab}
          label="Get new releases automatically"
          description="When a new album or single comes out, Tidepool adds it to your library for you."
          onChange={async (v) => {
            try {
              set(await patch<FollowInfo>(`/api/follows/${f.artistId}`, { autoGrab: v }));
            } catch (err) {
              toast.error(errorMessage(err));
            }
          }}
        />
        {f.autoGrab && (
          <div className="py-3">
            <p className="font-semibold text-ink">Which releases</p>
            <Pills
              className="mt-2"
              value={f.grabTypes}
              onChange={async (v) => {
                try {
                  set(await patch<FollowInfo>(`/api/follows/${f.artistId}`, { grabTypes: v }));
                } catch (err) {
                  toast.error(errorMessage(err));
                }
              }}
              options={[
                { value: 'albums', label: 'Albums' },
                { value: 'albums_eps', label: 'Albums + EPs' },
                { value: 'all', label: 'Everything' },
              ]}
            />
          </div>
        )}
        <Switch
          checked={f.keepComplete}
          label="Keep the whole catalog"
          description="Also fills in older albums you don’t have yet, a couple a day, within the monthly limit."
          onChange={async (v) => {
            try {
              set(await patch<FollowInfo>(`/api/follows/${f.artistId}`, { keepComplete: v }));
            } catch (err) {
              toast.error(errorMessage(err));
            }
          }}
        />
        {f.fromStars && <p className="text-sm text-ink-3">Followed because you favorited this artist in your library.</p>}
        <Button
          variant="danger"
          className="mt-4 w-full"
          onClick={async () => {
            await del(`/api/follows/${f.artistId}`).catch(() => {});
            set(null);
            setOpen(false);
          }}
        >
          Unfollow
        </Button>
      </Sheet>
    </>
  );
}

export function Artist() {
  const { id = '' } = useParams();
  const q = useArtist(id);
  const [allTop, setAllTop] = useState(false);
  const [bioOpen, setBioOpen] = useState(false);
  if (q.isLoading)
    return (
      <div className="flex flex-col items-center gap-6 pt-12">
        <div className="skeleton h-56 w-56 rounded-full" />
        <div className="skeleton h-10 w-64 rounded-xl" />
      </div>
    );
  if (q.isError || !q.data) return <ErrorNote error={q.error} retry={() => void q.refetch()} />;
  const d = q.data;
  const a = d.artist;
  return (
    <div>
      <DetailHero
        image={a.picture}
        round
        kicker={a.lib?.state === 'full' ? `In your library, ${plural(a.lib.have ?? 0, 'album')}` : 'Artist'}
        title={a.name}
        actions={
          <>
            <PlayButton track={d.topTracks[0]} queue={d.topTracks} context={`${a.name}: top songs`} size="lg" label={`Play ${a.name}`} />
            <FollowControl detail={d} />
            <Link to={`/discover?source=radio:artist:${a.id}`} className="inline-flex h-12 items-center gap-2 rounded-full px-3 font-semibold text-ink-2 hover:text-ink">
              <Radio className="h-5 w-5" />
              Artist radio
            </Link>
          </>
        }
      />

      {d.topTracks.length > 0 && (
        <Section title="Top songs">
          <div className="-mx-2 grid gap-0.5">
            {d.topTracks.slice(0, allTop ? 10 : 5).map((t) => (
              <TrackRow key={t.id} track={t} queue={d.topTracks} context={`${a.name}: top songs`} />
            ))}
          </div>
          {d.topTracks.length > 5 && (
            <button type="button" onClick={() => setAllTop((v) => !v)} className="mt-2 px-2 text-sm font-semibold text-glass">
              {allTop ? 'Show fewer' : 'Show more'}
            </button>
          )}
        </Section>
      )}

      {d.albums.length > 0 && (
        <Section title="Albums">
          <Rail>
            {d.albums.map((al) => (
              <AlbumTile key={al.id} album={al} sub={year(al.releaseDate)} />
            ))}
          </Rail>
        </Section>
      )}
      {d.singles.length > 0 && (
        <Section title="Singles and EPs">
          <Rail>
            {d.singles.map((al) => (
              <AlbumTile key={al.id} album={al} sub={year(al.releaseDate)} />
            ))}
          </Rail>
        </Section>
      )}
      {d.appearsOn.length > 0 && (
        <Section title="Appears on">
          <Rail>
            {d.appearsOn.map((al) => (
              <AlbumTile key={al.id} album={al} />
            ))}
          </Rail>
        </Section>
      )}
      {d.similar.length > 0 && (
        <Section title="Fans also like">
          <Rail>
            {d.similar.map((s) => (
              <ArtistTile key={s.id} artist={s} />
            ))}
          </Rail>
        </Section>
      )}
      {d.bio && (
        <Section title={`About ${a.name}`}>
          <p className={`max-w-[68ch] whitespace-pre-line text-[1.0625rem] leading-relaxed text-ink-2 ${bioOpen ? '' : 'line-clamp-4'}`}>{d.bio}</p>
          {d.bio.length > 280 && (
            <button type="button" onClick={() => setBioOpen((v) => !v)} className="mt-2 text-sm font-semibold text-glass">
              {bioOpen ? 'Show less' : 'Read more'}
            </button>
          )}
        </Section>
      )}

      {d.albums.length > 1 && (
        <div className="mt-12 rounded-3xl bg-surface p-5 sm:flex sm:items-center sm:justify-between sm:gap-6">
          <div>
            <p className="font-semibold">Want everything by {a.name}?</p>
            <p className="text-sm text-ink-2">Gets every album at once. Big downloads may wait for an admin’s OK.</p>
          </div>
          <GetButton kind="artist" id={a.id} label="Get every album" className="mt-4 sm:mt-0" />
        </div>
      )}
    </div>
  );
}
