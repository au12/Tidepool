import type { Album, Artist, DeckCard, DeckPage, FeedbackBody, FindItem, FindReason, ForYou, Track } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { nowIso, parseJson } from '../db/index.js';
import { pMap, sleep } from '../lib/async.js';
import { badRequest } from '../lib/errors.js';
import { normArtist, normText, similarity } from '../lib/normalize.js';
import { LastFmClient, ListenBrainzClient, type SeedArtist, type SeedTrack } from '../integrations/scrobbles.js';
import type { UserRow } from '../security/sessions.js';

interface Candidate {
  track: Track;
  reason: FindReason;
  score: number;
  seedKey: string;
}

interface StoredForYou {
  finds: FindItem[];
  rails: { title: string; seed: Artist | null; trackIds: string[]; tracks: Track[] }[];
  artistRails?: { title: string; seed: Artist | null; artists: Artist[] }[];
  seedArtistIds: string[];
}

const FRESH_MS = 20 * 3600_000;
const DECK_PAGE = 12;

export class DiscoveryService {
  private generating = new Map<string, Promise<void>>();
  private lb: ListenBrainzClient;
  private lfm: LastFmClient;

  constructor(private ctx: Ctx) {
    this.lb = new ListenBrainzClient(ctx.cfg.listenbrainzApiUrl);
    this.lfm = new LastFmClient(ctx.cfg.lastfmApiUrl, () => ctx.settings.get('lastfmApiKey'));
  }

  /* ---------------------------------------------------------- resolution helpers */

  async resolveArtist(name: string): Promise<Artist | null> {
    const key = normArtist(name);
    if (!key) return null;
    const cached = this.ctx.db.get<{ tidal_id: string | null; name: string | null; picture: string | null; checked_at: string }>(
      'SELECT tidal_id, name, picture, checked_at FROM artist_map WHERE n_name = ?',
      key,
    );
    const ttl = cached?.tidal_id ? 30 * 24 * 3600_000 : 7 * 24 * 3600_000;
    if (cached && Date.now() - Date.parse(cached.checked_at) < ttl) {
      return cached.tidal_id ? { id: cached.tidal_id, name: cached.name ?? name, picture: cached.picture } : null;
    }
    let best: Artist | null = null;
    try {
      const r = await this.ctx.tidal.search(name, 8);
      best = r.artists.find((a) => normArtist(a.name) === key) ?? r.artists.find((a) => similarity(normArtist(a.name), key) >= 0.92) ?? null;
    } catch {
      return cached?.tidal_id ? { id: cached.tidal_id, name: cached.name ?? name, picture: cached.picture } : null;
    }
    this.ctx.db.run(
      `INSERT INTO artist_map (n_name, tidal_id, name, picture, checked_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(n_name) DO UPDATE SET tidal_id = excluded.tidal_id, name = excluded.name, picture = excluded.picture, checked_at = excluded.checked_at`,
      key,
      best?.id ?? null,
      best?.name ?? null,
      best?.picture ?? null,
      nowIso(),
    );
    return best;
  }

  async resolveTrack(title: string, artist: string): Promise<Track | null> {
    const cacheKey = `rt:${normArtist(artist)}|${normText(title)}`;
    const hit = this.ctx.kv.get<Track | null>(cacheKey);
    if (hit !== undefined) return hit;
    let best: Track | null = null;
    try {
      const r = await this.ctx.tidal.search(`${artist} ${title}`, 10);
      const nT = normText(title);
      const nA = normArtist(artist);
      let bestScore = 0;
      for (const t of r.tracks) {
        const ts = similarity(normText(t.title), nT);
        const as = Math.max(0, ...t.artists.map((a) => similarity(normArtist(a.name), nA)));
        const score = ts * 0.6 + as * 0.4;
        if (ts >= 0.8 && as >= 0.8 && score > bestScore) {
          best = t;
          bestScore = score;
        }
      }
    } catch {
      return null;
    }
    this.ctx.kv.set(cacheKey, best, best ? 30 * 24 * 3600_000 : 3 * 24 * 3600_000);
    return best;
  }

  /* ---------------------------------------------------------- seeds */

  private async seeds(user: UserRow): Promise<{ artists: SeedArtist[]; tracks: SeedTrack[] }> {
    const artists = new Map<string, SeedArtist>();
    const tracks: SeedTrack[] = [];
    const add = (name: string | undefined, w: number) => {
      if (!name) return;
      const key = normArtist(name);
      if (!key) return;
      const prev = artists.get(key);
      artists.set(key, { name: prev?.name ?? name, weight: (prev?.weight ?? 0) + w });
    };

    const creds = this.ctx.users.creds(user);
    if (creds) {
      const nd = this.ctx.navidrome;
      const [frequent, recent, starred] = await Promise.all([
        nd.albumList(creds, 'frequent', 40).catch(() => []),
        nd.albumList(creds, 'recent', 30).catch(() => []),
        nd.starred(creds).catch(() => ({ songs: [], albums: [], artists: [] })),
      ]);
      const maxPlays = Math.max(1, ...frequent.map((a) => a.playCount ?? 0));
      for (const a of frequent) add(a.artist, 0.4 + ((a.playCount ?? 0) / maxPlays) * 1.2);
      for (const a of recent) add(a.artist, 0.5);
      for (const a of starred.artists) add(a.name, 1.0);
      for (const a of starred.albums) add(a.artist, 0.6);
      for (const s of starred.songs.slice(0, 30)) {
        add(s.artist, 0.4);
        if (s.artist) tracks.push({ title: s.title, artist: s.artist, weight: 1 });
      }
    }

    const prefs = this.ctx.users.prefs(user);
    if (prefs.listenbrainzUser) {
      for (const a of await this.lb.topArtists(prefs.listenbrainzUser)) add(a.name, a.weight * 1.4);
    }
    if (prefs.lastfmUser && this.lfm.configured) {
      for (const a of await this.lfm.topArtists(prefs.lastfmUser)) add(a.name, a.weight * 1.2);
      tracks.push(...(await this.lfm.lovedTracks(prefs.lastfmUser, 20)));
    }

    // Tidepool loves feed back in
    for (const f of this.ctx.db.all<{ track: string }>("SELECT track FROM feedback WHERE user_id = ? AND verdict = 'love' ORDER BY created_at DESC LIMIT 30", user.id)) {
      const t = parseJson<Track | null>(f.track, null);
      if (t?.artists[0]) add(t.artists[0].name, 0.5);
    }

    // Breadth: a handful of artists from across the whole library, not only the most played, so
    // suggestions don't circle the same three favourites.
    const lib = this.ctx.db.all<{ name: string; tracks: number }>('SELECT name, tracks FROM library_artists WHERE tracks >= 3 ORDER BY RANDOM() LIMIT 40');
    for (const a of lib) if (this.ctx.library.hasArtist(a.name)) add(a.name, 0.35 + Math.min(0.4, a.tracks / 200));
    return { artists: [...artists.values()].sort((a, b) => b.weight - a.weight).slice(0, 30), tracks: tracks.slice(0, 30) };
  }

  /* ---------------------------------------------------------- generation */

  private judged(userId: string): { loved: Set<string>; skipped: Set<string>; skippedArtists: Map<string, number>; lovedArtists: Set<string> } {
    const rows = this.ctx.db.all<{ track_id: string; verdict: string; artist_ids: string | null }>(
      'SELECT track_id, verdict, artist_ids FROM feedback WHERE user_id = ?',
      userId,
    );
    const loved = new Set<string>();
    const skipped = new Set<string>();
    const skippedArtists = new Map<string, number>();
    const lovedArtists = new Set<string>();
    for (const r of rows) {
      const artists = parseJson<string[]>(r.artist_ids, []);
      if (r.verdict === 'love') {
        loved.add(r.track_id);
        artists.forEach((a) => lovedArtists.add(a));
      } else {
        skipped.add(r.track_id);
        artists.forEach((a) => skippedArtists.set(a, (skippedArtists.get(a) ?? 0) + 1));
      }
    }
    return { loved, skipped, skippedArtists, lovedArtists };
  }

  async generate(user: UserRow): Promise<void> {
    const existing = this.generating.get(user.id);
    if (existing) return existing;
    const p = this.ctx.library.withUser(user.id, () => this.doGenerate(user)).finally(() => this.generating.delete(user.id));
    this.generating.set(user.id, p);
    return p;
  }

  /**
   * Today's seeds: a weighted draw (without replacement) from everything the person plays, stars
   * and has in their library, so the strongest favourites show up often but not every day, and a
   * different mix of artists leads each day. Stable within a day.
   */
  private drawSeeds(user: UserRow, seeds: SeedArtist[], n: number): SeedArtist[] {
    const day = new Date().toISOString().slice(0, 10);
    let h = 2166136261;
    for (const ch of `${user.id}|${day}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    const rnd = () => {
      h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
      h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0;
      return ((h ^= h >>> 16) >>> 0) / 4294967296;
    };
    const pool = [...seeds];
    const out: SeedArtist[] = [];
    // Weighted reservoir: key = u^(1/w); the biggest keys win.
    const keyed = pool.map((s) => ({ s, k: Math.pow(rnd(), 1 / Math.max(0.05, s.weight)) }));
    keyed.sort((a, b) => b.k - a.k);
    for (const { s } of keyed) {
      if (out.length >= n) break;
      out.push(s);
    }
    return out;
  }

  /** Tracks shown in the last two weeks, so tomorrow's picks are new ones. */
  private recentlySeen(userId: string): { tracks: Set<string>; artists: Map<string, number> } {
    const rows = this.ctx.db.all<{ track_id: string; artist_id: string | null }>("SELECT track_id, artist_id FROM discovery_seen WHERE user_id = ? AND seen_at > datetime('now', '-14 days')", userId);
    const artists = new Map<string, number>();
    for (const r of rows) if (r.artist_id) artists.set(r.artist_id, (artists.get(r.artist_id) ?? 0) + 1);
    return { tracks: new Set(rows.map((r) => r.track_id)), artists };
  }

  private markSeen(userId: string, tracks: Track[]): void {
    const now = nowIso();
    for (const t of tracks) {
      this.ctx.db.run(
        'INSERT INTO discovery_seen (user_id, track_id, artist_id, seen_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, track_id) DO UPDATE SET seen_at = excluded.seen_at',
        userId,
        t.id,
        t.artists[0]?.id ?? null,
        now,
      );
    }
    this.ctx.db.run("DELETE FROM discovery_seen WHERE user_id = ? AND seen_at < datetime('now', '-60 days')", userId);
  }

  private async doGenerate(user: UserRow): Promise<void> {
    const tidal = this.ctx.tidal;
    const { artists: allSeeds, tracks: seedTracks } = await this.seeds(user);
    const judged = this.judged(user.id);
    const seen = this.recentlySeen(user.id);
    const cands: Candidate[] = [];
    const seedArtistIds: string[] = [];
    const artistRails: StoredForYou['artistRails'] = [];

    // 1) Today's seeds (a different draw each day) → their similar artists on Tidal → top tracks.
    //    Artists you already have are kept but count for less: the point is to find new ones.
    const todays = this.drawSeeds(user, allSeeds, 10);
    const resolvedSeeds = (await pMap(todays, 3, async (s) => ({ seed: s, artist: await this.resolveArtist(s.name) }))).filter((x): x is { seed: SeedArtist; artist: Artist } => !!x?.artist);
    const similarOf = new Map<string, Artist[]>();
    for (const rs of resolvedSeeds) {
      seedArtistIds.push(rs.artist.id);
      const similar = await tidal.similarArtists(rs.artist.id, 16).catch(() => [] as Artist[]);
      similarOf.set(rs.artist.id, similar);
      // Fans also like, as artists: the ones not in the library first.
      const fresh = similar.filter((a) => !this.ctx.library.hasArtist(a.name));
      if (fresh.length >= 4 && artistRails.length < 3) artistRails.push({ title: `Artists like ${rs.artist.name}`, seed: rs.artist, artists: fresh.slice(0, 12) });
      const picks = [...fresh.slice(0, 8), ...similar.filter((a) => !fresh.includes(a)).slice(0, 2)];
      const tops = await pMap(picks, 3, async (sim) => ({ sim, tracks: await tidal.artistTopTracks(sim.id, 5).catch(() => [] as Track[]) }));
      for (const x of tops) {
        if (!x) continue;
        const inLib = this.ctx.library.hasArtist(x.sim.name);
        // Not always the #1 hit: one of the top five, picked by the day.
        x.tracks.slice(0, 4).forEach((t, i) => {
          cands.push({
            track: t,
            reason: { type: 'similar-artist', seed: rs.artist.name },
            score: rs.seed.weight * (1 - i * 0.15) * (inLib ? 0.45 : 1) + (t.popularity ?? 40) / 300,
            seedKey: rs.artist.id,
          });
        });
      }
    }

    // 2) Further out: artists two steps away (similar to a similar artist), never already in the library.
    const direct = new Set([...similarOf.values()].flat().map((a) => a.id));
    for (const rs of resolvedSeeds.slice(0, 4)) {
      const hop = (similarOf.get(rs.artist.id) ?? []).filter((a) => !this.ctx.library.hasArtist(a.name)).slice(2, 4);
      for (const mid of hop) {
        const far = (await tidal.similarArtists(mid.id, 10).catch(() => [] as Artist[])).filter((a) => !direct.has(a.id) && a.id !== rs.artist.id && !this.ctx.library.hasArtist(a.name)).slice(0, 3);
        const tops = await pMap(far, 3, async (a) => ({ a, tracks: await tidal.artistTopTracks(a.id, 2).catch(() => [] as Track[]) }));
        for (const x of tops) {
          x?.tracks.slice(0, 1).forEach((t) => cands.push({ track: t, reason: { type: 'further-out', seed: rs.artist.name }, score: rs.seed.weight * 0.75 + 0.2, seedKey: `far:${rs.artist.id}` }));
        }
      }
    }

    // 3) Artist radio (Tidal's own mix around an artist) for two of today's seeds.
    for (const rs of resolvedSeeds.slice(-2)) {
      const radio = await tidal.artistRadio(rs.artist.id).catch(() => [] as Track[]);
      radio.slice(0, 20).forEach((t, i) => cands.push({ track: t, reason: { type: 'artist-radio', seed: rs.artist.name }, score: 0.9 - i * 0.03, seedKey: `ar:${rs.artist.id}` }));
    }

    // 4) Radio from loved / starred songs
    const lovedRows = this.ctx.db.all<{ track: string }>("SELECT track FROM feedback WHERE user_id = ? AND verdict = 'love' ORDER BY RANDOM() LIMIT 6", user.id);
    const radioSeeds: Track[] = lovedRows.map((r) => parseJson<Track | null>(r.track, null)).filter((t): t is Track => !!t);
    const starredPick = [...seedTracks].sort(() => Math.random() - 0.5).slice(0, 5);
    const starredResolved = await pMap(starredPick, 2, (s) => this.resolveTrack(s.title, s.artist));
    for (const t of starredResolved) if (t) radioSeeds.push(t);
    const radios = await pMap(radioSeeds.slice(0, 8), 2, async (seed) => ({ seed, tracks: await tidal.trackRadio(seed.id, seed.mixId).catch(() => [] as Track[]) }));
    for (const r of radios) {
      if (!r) continue;
      r.tracks.slice(0, 15).forEach((t, i) => {
        cands.push({ track: t, reason: { type: 'radio', seed: r.seed.title }, score: 1.0 - i * 0.04, seedKey: `radio:${r.seed.id}` });
      });
    }

    // 5) ListenBrainz collaborative filtering
    const prefs = this.ctx.users.prefs(user);
    if (prefs.listenbrainzUser) {
      const recs = await this.lb.recommendedTracks(prefs.listenbrainzUser, 30);
      const resolved = await pMap(recs.slice(0, 20), 2, (r) => this.resolveTrack(r.title, r.artist));
      resolved.forEach((t, i) => {
        if (t) cands.push({ track: t, reason: { type: 'listenbrainz' }, score: 1.15 - i * 0.02, seedKey: 'lb' });
      });
    }

    // 6) Last.fm similar artists
    if (prefs.lastfmUser && this.lfm.configured) {
      for (const s of todays.slice(0, 3)) {
        const sims = await this.lfm.similarArtists(s.name, 6);
        const resolved = await pMap(sims, 2, (x) => this.resolveArtist(x.name));
        for (const a of resolved) {
          if (!a) continue;
          const tops = await tidal.artistTopTracks(a.id, 2).catch(() => []);
          tops.forEach((t, i) => cands.push({ track: t, reason: { type: 'lastfm', seed: s.name }, score: 0.85 - i * 0.15, seedKey: `lfm:${s.name}` }));
        }
      }
    }

    // Score and filter: skip what you've judged, go easy on what you were shown lately.
    const merged = new Map<string, Candidate>();
    for (const c of cands) {
      if (!c.track.streamable) continue;
      if (judged.loved.has(c.track.id) || judged.skipped.has(c.track.id)) continue;
      const artistIds = c.track.artists.map((a) => a.id);
      if (artistIds.some((a) => (judged.skippedArtists.get(a) ?? 0) >= 2)) continue;
      if (artistIds.some((a) => judged.lovedArtists.has(a))) c.score *= 1.2;
      if (seen.tracks.has(c.track.id)) c.score *= 0.3;
      const shownArtist = seen.artists.get(artistIds[0] ?? '') ?? 0;
      if (shownArtist) c.score *= Math.max(0.4, 1 - shownArtist * 0.2);
      const prev = merged.get(c.track.id);
      if (prev) prev.score += c.score * 0.5;
      else merged.set(c.track.id, { ...c });
    }
    const pool = [...merged.values()].filter((c) => this.ctx.library.trackStatus(c.track).state !== 'full');
    pool.sort((a, b) => b.score - a.score);

    // Diversify: one song per artist (two for artists you love), and take turns between sources and
    // seeds so no single favourite fills the list.
    const bySeed = new Map<string, Candidate[]>();
    for (const c of pool) {
      const list = bySeed.get(c.seedKey);
      if (list) list.push(c);
      else bySeed.set(c.seedKey, [c]);
    }
    const queues = [...bySeed.values()].sort((a, b) => b[0]!.score - a[0]!.score);
    const perArtist = new Map<string, number>();
    const finds: FindItem[] = [];
    const used = new Set<string>();
    while (finds.length < 48 && queues.some((q) => q.length)) {
      for (const q of queues) {
        while (q.length) {
          const c = q.shift()!;
          const a = c.track.artists[0]?.id ?? '?';
          const n = perArtist.get(a) ?? 0;
          if (n >= (judged.lovedArtists.has(a) ? 2 : 1) || used.has(c.track.id)) continue;
          perArtist.set(a, n + 1);
          used.add(c.track.id);
          finds.push({ track: c.track, reason: c.reason, score: Math.round(c.score * 100) / 100 });
          break;
        }
        if (finds.length >= 48) break;
      }
    }

    // Rails: one per seed, each from a different artist, worded by where it came from.
    const rails: StoredForYou['rails'] = [];
    const railUsed = new Set<string>();
    const titles = [(n: string) => `Because you like ${n}`, (n: string) => `If you like ${n}`, (n: string) => `More like ${n}`, (n: string) => `Fans of ${n} also play`];
    resolvedSeeds.forEach((rs, i) => {
      if (rails.length >= 6) return;
      const railArtists = new Set<string>();
      const tracks = pool
        .filter((c) => (c.seedKey === rs.artist.id || c.seedKey === `ar:${rs.artist.id}`) && !railUsed.has(c.track.id))
        .filter((c) => {
          const a = c.track.artists[0]?.id ?? '?';
          if (railArtists.has(a)) return false;
          railArtists.add(a);
          return true;
        })
        .slice(0, 10)
        .map((c) => c.track);
      if (tracks.length < 5) return;
      tracks.forEach((t) => railUsed.add(t.id));
      rails.push({ title: titles[i % titles.length]!(rs.artist.name), seed: rs.artist, trackIds: tracks.map((t) => t.id), tracks });
    });
    const far = pool.filter((c) => c.reason.type === 'further-out' && !railUsed.has(c.track.id)).slice(0, 10).map((c) => c.track);
    if (far.length >= 5) rails.push({ title: 'Further out', seed: null, trackIds: far.map((t) => t.id), tracks: far });

    this.markSeen(user.id, finds.slice(0, 24).map((f) => f.track));
    const data: StoredForYou = { finds, rails, artistRails, seedArtistIds };
    this.ctx.db.run(
      'INSERT INTO foryou (user_id, data, generated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, generated_at = excluded.generated_at',
      user.id,
      JSON.stringify(data),
      nowIso(),
    );
    this.ctx.sse.toUser(user.id, { type: 'foryou', ready: true });
  }

  async forYou(user: UserRow): Promise<ForYou> {
    const row = this.ctx.db.get<{ data: string; generated_at: string }>('SELECT data, generated_at FROM foryou WHERE user_id = ?', user.id);
    if (!row || Date.now() - Date.parse(row.generated_at) > FRESH_MS) {
      void this.generate(user).catch((err) => this.ctx.log.warn({ err }, 'for-you generation failed'));
    }
    const first = user.name.split(/\s+/)[0] ?? user.name;
    if (!row) return { generatedAt: null, greetingName: first, finds: [], newReleases: this.releasesFor(user, []).slice(0, 12), rails: [], artistRails: [], warming: true };
    const data = parseJson<StoredForYou>(row.data, { finds: [], rails: [], seedArtistIds: [] });
    const judged = this.judged(user.id);
    const finds = data.finds
      .filter((f) => !judged.skipped.has(f.track.id))
      .map((f) => ({ ...f, track: this.ctx.catalog.tracks([f.track])[0]! }))
      .filter((f) => f.track.lib?.state !== 'full' || judged.loved.has(f.track.id));
    return {
      generatedAt: row.generated_at,
      greetingName: first,
      finds,
      newReleases: this.releasesFor(user, data.seedArtistIds).slice(0, 12),
      rails: data.rails.map((r) => ({ title: r.title, seed: r.seed, tracks: this.ctx.catalog.tracks(r.tracks) })),
      artistRails: (data.artistRails ?? []).map((r) => ({ title: r.title, seed: r.seed, artists: this.ctx.catalog.artists(r.artists) })),
      warming: this.generating.has(user.id),
    };
  }

  /* ---------------------------------------------------------- deck */

  async deck(user: UserRow, source: string, cursor: number): Promise<DeckPage> {
    const tidal = this.ctx.tidal;
    let title = 'For you';
    let pool: DeckCard[] = [];
    const [kind, ...rest] = source.split(':');
    const arg = rest.join(':');
    switch (kind) {
      case 'foryou': {
        const fy = await this.forYou(user);
        pool = fy.finds.map((f) => ({ track: f.track, reason: f.reason }));
        if (pool.length < 20) {
          const loved = this.ctx.db.all<{ track: string }>("SELECT track FROM feedback WHERE user_id = ? AND verdict = 'love' ORDER BY created_at DESC LIMIT 3", user.id);
          for (const l of loved) {
            const t = parseJson<Track | null>(l.track, null);
            if (!t) continue;
            const radio = await tidal.trackRadio(t.id, t.mixId);
            pool.push(...radio.map((r) => ({ track: r, reason: { type: 'radio' as const, seed: t.title } })));
          }
        }
        break;
      }
      case 'radio': {
        const [what, id] = arg.split(':');
        if (!id || !/^[\w-]+$/.test(id)) throw badRequest('Bad deck source.');
        if (what === 'track') {
          const seed = await tidal.track(id);
          title = `${seed.title} radio`;
          pool = (await tidal.trackRadio(id, seed.mixId)).map((t) => ({ track: t, reason: { type: 'radio', seed: seed.title } }));
        } else {
          const a = await tidal.artist(id);
          title = `${a.name} radio`;
          pool = (await tidal.artistRadio(id)).map((t) => ({ track: t, reason: { type: 'radio', seed: a.name } }));
        }
        break;
      }
      case 'mix': {
        if (!/^[\w-]+$/.test(arg)) throw badRequest('Bad deck source.');
        const m = await tidal.mix(arg);
        title = m.mix.title;
        pool = m.tracks.map((t) => ({ track: t }));
        break;
      }
      case 'playlist': {
        if (!/^[\w-]+$/.test(arg)) throw badRequest('Bad deck source.');
        const [p, tracks] = await Promise.all([tidal.playlist(arg), tidal.playlistTracks(arg, 300)]);
        title = p.title;
        pool = tracks.map((t) => ({ track: t }));
        break;
      }
      case 'new': {
        title = 'New releases';
        const albums = this.releasesFor(user, this.seedIds(user)).slice(0, 10);
        const lists = await pMap(albums, 3, async (a) => (await tidal.albumTracks(a.id)).slice(0, 2));
        lists.forEach((l, i) => l?.forEach((t) => pool.push({ track: t, reason: { type: 'new-release', seed: albums[i]!.artists[0]?.name ?? '' } })));
        break;
      }
      default:
        throw badRequest('Unknown deck source.');
    }

    const judged = this.judged(user.id);
    const seen = new Set<string>();
    const filtered = pool.filter((c) => {
      if (!c.track.streamable || seen.has(c.track.id)) return false;
      seen.add(c.track.id);
      return !judged.loved.has(c.track.id) && !judged.skipped.has(c.track.id);
    });
    const annotated = filtered.map((c) => ({ ...c, track: this.ctx.catalog.tracks([c.track])[0]! })).filter((c) => c.track.lib?.state !== 'full');
    const page = annotated.slice(cursor, cursor + DECK_PAGE);
    return { source, title, cards: page, cursor: cursor + DECK_PAGE < annotated.length ? String(cursor + DECK_PAGE) : null };
  }

  private seedIds(user: UserRow): string[] {
    const row = this.ctx.db.get<{ data: string }>('SELECT data FROM foryou WHERE user_id = ?', user.id);
    return parseJson<StoredForYou>(row?.data, { finds: [], rails: [], seedArtistIds: [] }).seedArtistIds;
  }

  /* ---------------------------------------------------------- feedback & saved */

  async feedback(user: UserRow, body: FeedbackBody): Promise<{ downloaded: boolean }> {
    if (!/^\d{1,15}$/.test(body.trackId)) throw badRequest('Bad track id.');
    if (body.verdict === 'unlove') {
      this.ctx.db.run('DELETE FROM feedback WHERE user_id = ? AND track_id = ?', user.id, body.trackId);
      return { downloaded: false };
    }
    const track = await this.ctx.tidal.track(body.trackId);
    this.ctx.db.run(
      `INSERT INTO feedback (user_id, track_id, verdict, source, artist_ids, track, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, track_id) DO UPDATE SET verdict = excluded.verdict, source = excluded.source, created_at = excluded.created_at`,
      user.id,
      body.trackId,
      body.verdict,
      body.source?.slice(0, 40) ?? null,
      JSON.stringify(track.artists.map((a) => a.id)),
      JSON.stringify(track),
      nowIso(),
    );
    let downloaded = false;
    if (body.verdict === 'love' && this.ctx.users.prefs(user).downloadOnLove) {
      try {
        await this.ctx.requests.create(user, { kind: 'track', id: body.trackId, source: 'deck' });
        downloaded = true;
      } catch {
        downloaded = false;
      }
    }
    return { downloaded };
  }

  saved(user: UserRow): Track[] {
    const rows = this.ctx.db.all<{ track: string }>("SELECT track FROM feedback WHERE user_id = ? AND verdict = 'love' ORDER BY created_at DESC LIMIT 300", user.id);
    return this.ctx.catalog.tracks(rows.map((r) => parseJson<Track | null>(r.track, null)).filter((t): t is Track => !!t));
  }

  /* ---------------------------------------------------------- release radar */

  releasesFor(user: UserRow, seedArtistIds: string[]): Album[] {
    const followIds = this.ctx.db.all<{ artist_id: string }>('SELECT artist_id FROM follows WHERE user_id = ?', user.id).map((r) => r.artist_id);
    const libIds = this.ctx.db.all<{ tidal_id: string }>(
      `SELECT m.tidal_id FROM artist_map m JOIN library_artists l ON l.n_name = m.n_name WHERE m.tidal_id IS NOT NULL ORDER BY l.tracks DESC LIMIT 150`,
    ).map((r) => r.tidal_id);
    const ids = [...new Set([...followIds, ...seedArtistIds, ...libIds])];
    if (!ids.length) return [];
    const since = new Date(Date.now() - 60 * 24 * 3600_000).toISOString().slice(0, 10);
    const rows = this.ctx.db.all<{ data: string }>(
      `SELECT data FROM releases WHERE artist_id IN (${ids.map(() => '?').join(',')}) AND release_date >= ? ORDER BY release_date DESC LIMIT 80`,
      ...ids,
      since,
    );
    const albums = rows.map((r) => parseJson<Album | null>(r.data, null)).filter((a): a is Album => !!a);
    const seen = new Set<string>();
    return this.ctx.catalog
      .albums(albums)
      .filter((a) => {
        const k = `${normArtist(a.artists[0]?.name)}|${normText(a.title)}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return a.lib?.state !== 'full';
      });
  }

  /** Daily: scan library + followed artists on Tidal for releases from the last ~4 months. */
  async refreshReleases(): Promise<void> {
    if (!this.ctx.tidarr.configured) return;
    const names = this.ctx.library.topArtists(120).map((a) => a.name);
    const ids = new Set<string>(this.ctx.db.all<{ artist_id: string }>('SELECT DISTINCT artist_id FROM follows').map((r) => r.artist_id));
    for (const n of names) {
      const a = await this.resolveArtist(n);
      if (a) ids.add(a.id);
      await sleep(120);
    }
    const cutoff = new Date(Date.now() - 120 * 24 * 3600_000).toISOString().slice(0, 10);
    for (const id of ids) {
      try {
        const albums = await this.ctx.tidal.artistReleasesFresh(id);
        for (const al of albums) {
          if (!al.releaseDate || al.releaseDate < cutoff) continue;
          if (al.artists[0]?.id !== id) continue;
          this.ctx.db.run(
            `INSERT INTO releases (album_id, artist_id, release_date, data, first_seen_at) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(album_id) DO UPDATE SET data = excluded.data, release_date = excluded.release_date`,
            al.id,
            id,
            al.releaseDate,
            JSON.stringify(al),
            nowIso(),
          );
        }
      } catch (err) {
        this.ctx.log.debug({ err, id }, 'release refresh failed for artist');
      }
      await sleep(250);
    }
    this.ctx.db.run('DELETE FROM releases WHERE release_date < ?', new Date(Date.now() - 200 * 24 * 3600_000).toISOString().slice(0, 10));
  }

  /** Nightly regeneration for everyone who used the app this month. */
  async regenerateAll(): Promise<void> {
    const users = this.ctx.db.all<UserRow>('SELECT * FROM users WHERE last_seen_at > ?', new Date(Date.now() - 30 * 24 * 3600_000).toISOString());
    for (const u of users) {
      try {
        await this.generate(u);
      } catch (err) {
        this.ctx.log.warn({ err, user: u.username }, 'for-you regeneration failed');
      }
    }
  }
}
