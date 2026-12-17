import { Fragment } from 'react';
import { Link } from 'react-router';
import { motion, useReducedMotion } from 'motion/react';
import { Layers, Search } from 'lucide-react';
import type { DownloadRequest, ForYou, Me, Track } from '@tidepool/shared';
import { ACTIVE_REQUEST_STATUSES, artistNames } from '@tidepool/shared';
import { Artwork } from '../components/Artwork';
import { PlayButton } from '../components/PlayButton';
import { ArtistTile, GenreChip, NewReleaseTile, PlaylistTile, Rail, SongTile } from '../components/Tiles';
import { Button, ErrorNote, Section } from '../components/ui';
import { useBrowse, useForYou, useRequests } from '../lib/hooks';
import { greeting, plural } from '../lib/format';
import { reasonText } from '../lib/reasons';
import { tame } from '../lib/color';
import { goodPart } from '../state/player';

function Hero({ me, finds, warming }: { me: Me; finds: { track: Track; reason: Parameters<typeof reasonText>[0] }[]; warming: boolean }) {
  const reduce = useReducedMotion();
  const top = finds.slice(0, 3);
  const lead = finds[0];
  const queue = finds.map((f) => f.track);
  const color = tame(lead?.track.album?.color);
  return (
    <section className="relative mt-2 overflow-hidden rounded-[var(--radius-hero)] art-wash px-5 pt-6 pb-6 sm:px-8 sm:pt-9 sm:pb-8" style={{ ['--art' as string]: color }}>
      <h1 className="text-[2.25rem] font-[780] leading-[1.02] sm:text-[3.25rem]">{greeting(me.name.split(/\s+/)[0] ?? me.name)}</h1>
      <p className="mt-2 text-lg text-ink-2">
        {warming && !finds.length ? 'Combing the shore for songs you’ll like…' : finds.length ? `${plural(finds.length, 'song')} washed up for you today.` : 'Play a few things in Navidrome and your finds will start washing up here.'}
      </p>

      <div className="mt-6 flex flex-col gap-6 sm:flex-row sm:items-end">
        <div className="relative mx-auto h-[11.25rem] w-[15rem] shrink-0 sm:mx-0 sm:h-[15rem] sm:w-[18rem]">
          {(top.length ? top : [null, null, null]).map((f, i) => {
            const rot = [-9, 7, 0][i]!;
            const x = ['-2%', '38%', '18%'][i]!;
            return (
              <motion.div
                key={f?.track.id ?? i}
                className="absolute top-0 w-[62%]"
                style={{ left: x, zIndex: i === 2 ? 3 : i }}
                initial={reduce ? false : { y: 90, opacity: 0, rotate: rot * 2 }}
                animate={{ y: i === 2 ? 14 : 0, opacity: 1, rotate: rot }}
                transition={{ type: 'spring', stiffness: 120, damping: 16, delay: reduce ? 0 : 0.12 * i }}
              >
                {f ? (
                  <Artwork image={f.track.album?.cover} size={480} eager className="aspect-square w-full art-glow ring-1 ring-white/10" />
                ) : (
                  <div className="skeleton aspect-square w-full rounded-[var(--radius-art)]" />
                )}
              </motion.div>
            );
          })}
        </div>
        {lead ? (
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-glass">{reasonText(lead.reason)}</p>
            <p className="mt-1 line-clamp-2 font-display text-2xl font-[720] leading-tight">{lead.track.title}</p>
            <p className="line-clamp-1 text-ink-2">{artistNames(lead.track.artists)}</p>
            <div className="mt-5 flex items-center gap-3">
              <Link
                to="/discover"
                className="inline-flex h-12 items-center gap-2 rounded-full bg-glass px-6 font-semibold text-glass-ink transition active:scale-[0.97]"
              >
                <Layers className="h-5 w-5" />
                Dive in
              </Link>
              <PlayButton track={lead.track} queue={queue} context="Today’s finds" size="md" tone="quiet" startAt={goodPart(lead.track)} label={`Play ${lead.track.title}`} />
            </div>
          </div>
        ) : (
          !warming && (
            <div className="flex-1">
              <Link to="/search" className="inline-flex h-12 items-center gap-2 rounded-full bg-glass px-6 font-semibold text-glass-ink">
                <Search className="h-5 w-5" />
                Find something to play
              </Link>
            </div>
          )
        )}
      </div>
    </section>
  );
}

function OnItsWay({ items }: { items: DownloadRequest[] }) {
  if (!items.length) return null;
  return (
    <Section title="On its way" action={<Link to="/downloads" className="text-sm font-semibold text-glass">See all</Link>}>
      <div className="grid gap-2 sm:grid-cols-2">
        {items.slice(0, 4).map((r) => {
          const pct = r.progress?.total ? Math.round((r.progress.current / r.progress.total) * 100) : r.status === 'importing' || r.status === 'processing' ? 100 : 6;
          return (
            <div key={r.id} className="flex items-center gap-3 rounded-2xl bg-surface p-2.5">
              <Artwork image={r.image} size={96} className="h-12 w-12 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="line-clamp-1 font-semibold">{r.title}</p>
                <p className="line-clamp-1 text-sm text-ink-2">
                  {r.status === 'pending_approval' ? 'Waiting for an OK' : r.status === 'queued' ? 'Waiting its turn' : r.status === 'downloading' ? `Getting it, ${pct}%` : 'Almost there'}
                </p>
                <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-ink/10">
                  <div className="h-full rounded-full bg-glass transition-[width] duration-700" style={{ width: `${r.status === 'pending_approval' ? 0 : pct}%` }} />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

export function Today({ me }: { me: Me }) {
  const fy = useForYou();
  const explore = useBrowse('explore');
  const requests = useRequests();
  const active = (requests.data ?? []).filter((r) => ACTIVE_REQUEST_STATUSES.includes(r.status));
  const finds = fy.data?.finds ?? [];
  const queue = finds.map((f) => f.track);
  const links = explore.data?.sections.find((s) => s.kind === 'links');
  const picks = explore.data?.sections.find((s) => s.kind === 'playlists');

  if (fy.isError) return <ErrorNote error={fy.error} retry={() => void fy.refetch()} />;

  return (
    <div>
      <Hero me={me} finds={finds} warming={fy.isLoading || !!fy.data?.warming} />

      {finds.length > 3 && (
        <Section title="Today’s finds" action={<Link to="/discover" className="text-sm font-semibold text-glass">Swipe through</Link>}>
          <Rail>
            {finds.map((f) => (
              <SongTile key={f.track.id} track={f.track} queue={queue} context="Today’s finds" note={reasonText(f.reason)} />
            ))}
          </Rail>
        </Section>
      )}

      <OnItsWay items={active} />

      {!!fy.data?.newReleases.length && (
        <Section title="New from your artists">
          <Rail>
            {fy.data.newReleases.map((a) => (
              <NewReleaseTile key={a.id} album={a} />
            ))}
          </Rail>
        </Section>
      )}

      {fy.data?.rails.map((r, i) => (
        <Fragment key={r.title}>
        <Section
          title={r.title}
          action={r.seed ? <Link to={`/discover?source=radio:artist:${r.seed.id}`} className="text-sm font-semibold text-glass">More like this</Link> : undefined}
        >
          <Rail>
            {r.tracks.map((t) => (
              <SongTile key={t.id} track={t} queue={r.tracks} context={r.title} />
            ))}
          </Rail>
        </Section>
        {fy.data?.artistRails?.[i] && <ArtistRail rail={fy.data.artistRails[i]!} />}
        </Fragment>
      ))}
      {fy.data && fy.data.artistRails?.slice(fy.data.rails.length).map((r) => <ArtistRail key={r.title} rail={r} />)}

      {links && links.kind === 'links' && (
        <Section title="Moods and genres">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {links.items.slice(0, 8).map((l, i) => (
              <GenreChip key={l.path} link={l} index={i} />
            ))}
          </div>
        </Section>
      )}

      {picks && picks.kind === 'playlists' && (
        <Section title={picks.title || 'Playlists to explore'}>
          <Rail>
            {picks.items.map((p) => (
              <PlaylistTile key={p.id} playlist={p} />
            ))}
          </Rail>
        </Section>
      )}

      {!fy.isLoading && !finds.length && !fy.data?.warming && (
        <div className="mt-10 rounded-3xl bg-surface p-6">
          <h2 className="text-xl font-[700]">Help Tidepool learn your taste</h2>
          <p className="mt-2 text-ink-2">Swipe through a few songs in Discover, or add your ListenBrainz or Last.fm name in Settings. Your finds get better every day.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to="/discover">
              <Button variant="primary">Start swiping</Button>
            </Link>
            <Link to="/settings">
              <Button>Open Settings</Button>
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

function ArtistRail({ rail }: { rail: ForYou['artistRails'][number] }) {
  return (
    <Section
      title={rail.title}
      action={rail.seed ? <Link to={`/artist/${rail.seed.id}`} className="text-sm font-semibold text-glass">{rail.seed.name}</Link> : undefined}
    >
      <Rail>
        {rail.artists.map((a) => (
          <ArtistTile key={a.id} artist={a} />
        ))}
      </Rail>
    </Section>
  );
}
