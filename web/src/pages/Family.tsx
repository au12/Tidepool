import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Blend, ListMusic, Play, Plus, Shuffle, Trash2, Users } from 'lucide-react';
import type { FamilyMember, Me, SubsonicSong, Track } from '@tidepool/shared';
import { PageTitle } from '../components/Shell';
import { Artwork } from '../components/Artwork';
import { usePlaylistChanges } from '../components/SongPlaylists';
import { SongList } from '../components/Songs';
import { Button, Empty, ErrorNote, Section, Sheet, Spinner, Switch, TextField } from '../components/ui';
import { errorMessage } from '../lib/api';
import { fetchBlend, useFamilyActions, useFamilyPeople, useFamilyPlaylist, useFamilyPlaylists, useNowPlaying } from '../lib/family';
import { useUpdatePrefs } from '../lib/hooks';
import { relative } from '../lib/format';
import { songToTrack, type NdSong } from '../lib/subsonic';
import { primeAudio, usePlayer } from '../state/player';
import { toast } from '../state/toast';

const toTrack = (s: SubsonicSong): Track => songToTrack(s as unknown as NdSong);

function Person({ m, size = 28 }: { m: FamilyMember; size?: number }) {
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-full bg-surface-2 font-display font-[720] text-glass ring-1 ring-line-strong" style={{ width: size, height: size, fontSize: size * 0.45 }} title={m.name}>
      {m.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function NewFamilyPlaylist({ open, onClose, songIds = [] }: { open: boolean; onClose: () => void; songIds?: string[] }) {
  const [name, setName] = useState('');
  const actions = useFamilyActions();
  const navigate = useNavigate();
  return (
    <Sheet open={open} onClose={onClose} title="New family playlist">
      <p className="text-sm text-ink-2">Everyone in the family can add to it, and you’ll see who added each song. It shows up in every Navidrome app too.</p>
      <form
        className="mt-4 flex items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const p = await actions.create.mutateAsync({ name: name.trim(), songIds });
            setName('');
            onClose();
            navigate(`/family/playlist/${p.id}`);
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
      >
        <TextField label="Name" placeholder="Road trip, Sunday dinner…" value={name} onChange={(e) => setName(e.target.value)} className="flex-1" maxLength={100} />
        <Button type="submit" variant="primary" loading={actions.create.isPending} disabled={!name.trim()}>
          Make
        </Button>
      </form>
    </Sheet>
  );
}

function BlendCard({ others }: { others: FamilyMember[] }) {
  const [pick, setPick] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const play = async (shuffle: boolean) => {
    primeAudio();
    setBusy(true);
    try {
      const mix = await fetchBlend(pick);
      if (!mix.songs.length) {
        toast.info('Not enough favorites to blend yet. Star some songs first.');
        return;
      }
      const names = mix.members.map((m) => m.name).join(' + ');
      usePlayer.getState().playList(mix.songs.map(toTrack), { context: `Blend: ${names}`, shuffle });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rounded-3xl bg-surface p-5">
      <div className="flex items-start gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-glass/15 text-glass">
          <Blend className="h-6 w-6" />
        </span>
        <div className="min-w-0">
          <p className="text-lg font-semibold">Blend</p>
          <p className="text-sm text-ink-2">One mix from your favorites and theirs, taking turns, with songs you both love first.</p>
        </div>
      </div>
      {others.length > 1 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {others.map((m) => {
            const on = pick.includes(m.id);
            return (
              <button key={m.id} type="button" onClick={() => setPick(on ? pick.filter((x) => x !== m.id) : [...pick, m.id])} className={`flex items-center gap-2 rounded-full py-1 pr-3 pl-1 text-sm font-semibold ${on ? 'bg-glass text-glass-ink' : 'bg-surface-2 text-ink-2'}`}>
                <Person m={m} size={24} /> {m.name}
              </button>
            );
          })}
          <span className="self-center text-xs text-ink-3">{pick.length ? '' : 'Everyone, unless you pick'}</span>
        </div>
      )}
      <div className="mt-4 flex gap-2">
        <Button variant="primary" loading={busy} onClick={() => void play(false)}>
          <Play className="h-4 w-4" fill="currentColor" /> Play Blend
        </Button>
        <Button disabled={busy} onClick={() => void play(true)}>
          <Shuffle className="h-4 w-4" /> Shuffle
        </Button>
      </div>
    </div>
  );
}

function NowPlaying() {
  const q = useNowPlaying(true);
  if (!q.data?.length) return <p className="text-sm text-ink-3">Nobody else is playing anything right now.</p>;
  return (
    <div className="-mx-2 grid gap-1 md:grid-cols-2">
      {q.data.map((e) => {
        const t = toTrack(e.song);
        return (
          <div key={e.member.id} className="flex items-center gap-3 rounded-2xl px-2 py-2 hover:bg-surface/60">
            <Artwork image={t.album?.cover} size={96} className="h-12 w-12 shrink-0 rounded-lg" />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-1 text-sm text-ink-2">
                <span className="font-semibold text-glass">{e.member.name}</span> {e.minutesAgo ? `· ${e.minutesAgo} min ago` : '· now'}
                {e.player ? ` · ${e.player}` : ''}
              </span>
              <span className="line-clamp-1 font-semibold">{t.title}</span>
              <span className="line-clamp-1 text-sm text-ink-2">{t.artists.map((a) => a.name).join(', ')}</span>
            </span>
            <Button size="sm" onClick={() => usePlayer.getState().play(t, { context: `With ${e.member.name}` })}>
              <Play className="h-4 w-4" fill="currentColor" /> Listen
            </Button>
          </div>
        );
      })}
    </div>
  );
}

export function FamilyPage({ me }: { me: Me }) {
  const people = useFamilyPeople();
  const playlists = useFamilyPlaylists();
  const update = useUpdatePrefs();
  const [creating, setCreating] = useState(false);
  const sharing = me.prefs.shareListening;
  const others = people.data?.others ?? [];
  return (
    <div className="pt-2 lg:pt-0">
      <PageTitle>Family</PageTitle>

      <div className="rounded-3xl bg-surface px-5 py-2">
        <Switch
          checked={sharing}
          onChange={(v) => update.mutate({ shareListening: v })}
          label="Share my listening with the family"
          description="Lets everyone see what you’re playing and mix your favorites into Blend. You see theirs once you share yours."
        />
      </div>

      {sharing && (
        <>
          <Section title="Playing now">
            <NowPlaying />
          </Section>
          <Section title="Mix together">
            {others.length ? (
              <BlendCard others={others} />
            ) : (
              <p className="text-sm text-ink-3">Blend works once someone else in the family turns on sharing too (Family → Share my listening).</p>
            )}
          </Section>
        </>
      )}

      <Section
        title="Family playlists"
        action={
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> New
          </Button>
        }
      >
        {playlists.isLoading && <Spinner className="mx-auto my-6" />}
        {playlists.isError && <ErrorNote error={playlists.error} />}
        {playlists.data?.length === 0 && (
          <Empty title="No family playlists yet" action={<Button variant="primary" onClick={() => setCreating(true)}>Make one</Button>}>
            Playlists everyone can add to. Great for trips, dinners and parties.
          </Empty>
        )}
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {playlists.data?.map((p) => (
            <Link key={p.id} to={`/family/playlist/${p.id}`} className="flex items-center gap-3 rounded-2xl bg-surface p-3 hover:bg-surface-2">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-glass/15 text-glass">
                <ListMusic className="h-6 w-6" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="line-clamp-1 font-semibold">{p.name}</span>
                <span className="line-clamp-1 text-sm text-ink-2">
                  {p.songCount} songs{p.updatedAt ? ` · updated ${relative(p.updatedAt)}` : ''}
                </span>
                <span className="mt-1 flex -space-x-1.5">
                  {p.contributors.slice(0, 5).map((m) => (
                    <Person key={m.id} m={m} size={22} />
                  ))}
                </span>
              </span>
            </Link>
          ))}
        </div>
      </Section>
      <NewFamilyPlaylist open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}

export function FamilyPlaylistPage({ me }: { me: Me }) {
  const { id } = useParams();
  const q = useFamilyPlaylist(id);
  const actions = useFamilyActions();
  const navigate = useNavigate();
  const [who, setWho] = useState<string | null>(null);
  const tracks = useMemo(() => (q.data?.songs ?? []).map((s, index) => ({ t: toTrack(s), by: s.addedBy, at: s.addedAt, index })), [q.data]);
  // Taken off already on screen, while the server does the same.
  const [gone, setGone] = useState<Set<number>>(new Set());
  useEffect(() => setGone(new Set()), [q.data]);
  const { removeAt } = usePlaylistChanges();
  const [params] = useSearchParams();
  if (q.isLoading) return <Spinner className="mx-auto mt-10" />;
  if (q.isError) return <ErrorNote error={q.error} retry={() => q.refetch()} />;
  const p = q.data!;
  const shown = tracks.filter((x) => (!who || x.by?.id === who) && !gone.has(x.index));
  const canDelete = !p.createdBy || p.createdBy.id === me.id || me.isAdmin;
  return (
    <div className="pt-2 lg:pt-0">
      <p className="mt-4 flex items-center gap-2 text-sm font-semibold text-ink-3 lg:mt-0">
        <Users className="h-4 w-4" /> Family playlist{p.createdBy ? ` · made by ${p.createdBy.name}` : ''}
      </p>
      <PageTitle
        action={
          <>
            <Button variant="primary" disabled={!tracks.length} onClick={() => usePlayer.getState().playList(shown.map((x) => x.t), { context: p.name })}>
              <Play className="h-4 w-4" fill="currentColor" /> Play
            </Button>
            <Button disabled={!tracks.length} onClick={() => usePlayer.getState().playList(shown.map((x) => x.t), { context: p.name, shuffle: true })}>
              <Shuffle className="h-4 w-4" /> Shuffle
            </Button>
            {canDelete && (
              <Button
                variant="ghost"
                onClick={async () => {
                  try {
                    await actions.remove_playlist.mutateAsync(p.id);
                    navigate('/family');
                  } catch (err) {
                    toast.error(errorMessage(err));
                  }
                }}
              >
                <Trash2 className="h-4 w-4" /> Delete
              </Button>
            )}
          </>
        }
      >
        {p.name}
      </PageTitle>
      {p.contributors.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => setWho(null)} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${who === null ? 'bg-glass text-glass-ink' : 'bg-surface-2 text-ink-2'}`}>
            Everyone
          </button>
          {p.contributors.map((m) => (
            <button key={m.id} type="button" onClick={() => setWho(m.id)} className={`flex items-center gap-1.5 rounded-full py-1 pr-3 pl-1 text-sm font-semibold ${who === m.id ? 'bg-glass text-glass-ink' : 'bg-surface-2 text-ink-2'}`}>
              <Person m={m} size={22} /> Added by {m.name}
            </button>
          ))}
        </div>
      )}
      <SongList
        tracks={shown.map((x) => x.t)}
        context={p.name}
        showAlbum
        subtitle={(_, i) => {
          const x = shown[i];
          return x?.by ? `Added by ${x.by.name}${x.at ? ` · ${relative(x.at)}` : ''}` : null;
        }}
        onRemove={(rows) => {
          const out = rows.map((row) => shown[row]!);
          setGone(new Set(out.map((x) => x.index)));
          void removeAt(p, out.map((x) => ({ index: x.index, songId: x.t.nd!.songId }))).catch((err) => {
            setGone(new Set());
            toast.error(errorMessage(err));
          });
        }}
        focus={params.get('song')}
        onReorder={
          who || gone.size
            ? undefined
            : (from, to) => {
                const ids = tracks.map((x) => x.t.nd!.songId);
                const [m] = ids.splice(from, 1);
                ids.splice(to, 0, m!);
                actions.reorder.mutate({ id: p.id, songIds: ids });
              }
        }
        rowKey={(t, i) => `${t.id}-${i}`}
        empty={<Empty title="Nothing here yet">Add songs from any song’s menu: “Add to a playlist”.</Empty>}
      />
    </div>
  );
}
