import type { FollowInfo } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { nowIso, parseJson } from '../db/index.js';
import { sleep } from '../lib/async.js';
import type { UserRow } from '../security/sessions.js';

interface FollowRow {
  user_id: string;
  artist_id: string;
  name: string;
  picture: string | null;
  auto_grab: number;
  created_at: string;
  last_checked_at: string | null;
  known_albums: string;
  grab_types: FollowInfo['grabTypes'];
  keep_complete: number;
  source: string;
}

function dto(r: FollowRow): FollowInfo {
  return {
    artistId: r.artist_id,
    name: r.name,
    picture: r.picture,
    autoGrab: !!r.auto_grab,
    grabTypes: r.grab_types ?? 'all',
    keepComplete: !!r.keep_complete,
    fromStars: r.source === 'starred',
    createdAt: r.created_at,
    lastCheckedAt: r.last_checked_at,
  };
}

/** Does this release type pass the follow's filter? Tidal types: ALBUM, EP, SINGLE (compilations come as ALBUM). */
export function wantsType(grab: FollowInfo['grabTypes'], type: string | null | undefined): boolean {
  const t = (type ?? 'ALBUM').toUpperCase();
  if (grab === 'all') return true;
  if (grab === 'albums_eps') return t !== 'SINGLE';
  return t === 'ALBUM';
}

/** Back-catalog gaps fetched per artist per day, so "keep complete" never floods tidarr. */
const BACKFILL_PER_DAY = 2;

export class FollowService {
  constructor(private ctx: Ctx) {}

  get(userId: string, artistId: string): FollowInfo | null {
    const r = this.ctx.db.get<FollowRow>('SELECT * FROM follows WHERE user_id = ? AND artist_id = ?', userId, artistId);
    return r ? dto(r) : null;
  }

  list(userId: string): FollowInfo[] {
    return this.ctx.db.all<FollowRow>('SELECT * FROM follows WHERE user_id = ? ORDER BY name COLLATE NOCASE', userId).map(dto);
  }

  async follow(user: UserRow, artistId: string, autoGrab: boolean, source: 'manual' | 'starred' = 'manual'): Promise<FollowInfo> {
    const artist = await this.ctx.tidal.artist(artistId);
    // Everything already out is "known" — we only react to what comes next.
    let known: string[] = [];
    try {
      known = (await this.ctx.tidal.artistReleasesFresh(artistId)).map((a) => a.id);
    } catch {
      known = [];
    }
    this.ctx.db.run(
      `INSERT INTO follows (user_id, artist_id, name, picture, auto_grab, created_at, last_checked_at, known_albums, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, artist_id) DO UPDATE SET auto_grab = excluded.auto_grab, name = excluded.name, picture = excluded.picture`,
      user.id,
      artistId,
      artist.name,
      artist.picture ?? null,
      autoGrab,
      nowIso(),
      nowIso(),
      JSON.stringify(known),
      source,
    );
    this.ctx.audit.log({ userId: user.id, username: user.username, action: 'follow', detail: { artistId, name: artist.name, autoGrab } });
    return this.get(user.id, artistId)!;
  }

  setAutoGrab(user: UserRow, artistId: string, autoGrab: boolean): FollowInfo | null {
    return this.update(user, artistId, { autoGrab });
  }

  update(user: UserRow, artistId: string, patch: { autoGrab?: boolean; grabTypes?: FollowInfo['grabTypes']; keepComplete?: boolean }): FollowInfo | null {
    if (patch.autoGrab !== undefined) this.ctx.db.run('UPDATE follows SET auto_grab = ? WHERE user_id = ? AND artist_id = ?', patch.autoGrab, user.id, artistId);
    if (patch.grabTypes !== undefined) this.ctx.db.run('UPDATE follows SET grab_types = ? WHERE user_id = ? AND artist_id = ?', patch.grabTypes, user.id, artistId);
    if (patch.keepComplete !== undefined) {
      this.ctx.db.run('UPDATE follows SET keep_complete = ? WHERE user_id = ? AND artist_id = ?', patch.keepComplete, user.id, artistId);
      // Keeping an artist complete needs auto-grab.
      if (patch.keepComplete) this.ctx.db.run('UPDATE follows SET auto_grab = 1 WHERE user_id = ? AND artist_id = ?', user.id, artistId);
    }
    return this.get(user.id, artistId);
  }

  /** Albums auto-grabbed for someone in the last 30 days. */
  private grabbedThisMonth(userId: string): number {
    return (
      this.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM requests WHERE user_id = ? AND source = 'follow' AND created_at > datetime('now', '-30 days')", userId)?.n ?? 0
    );
  }

  private underCap(userId: string): boolean {
    const cap = this.ctx.settings.get('autoGrabMonthlyCap');
    return cap === 0 ? false : this.grabbedThisMonth(userId) < cap;
  }

  /** Follow, for alerts only, the artists each person starred in Navidrome (when they've opted in). */
  async followStarred(): Promise<void> {
    for (const user of this.ctx.users.all()) {
      if (!this.ctx.users.prefs(user).followStarred) continue;
      const creds = this.ctx.users.creds(user);
      if (!creds) continue;
      let starred;
      try {
        starred = (await this.ctx.navidrome.starred(creds)).artists;
      } catch {
        continue;
      }
      const have = new Set(this.list(user.id).map((f) => f.name.toLowerCase()));
      for (const a of starred.slice(0, 200)) {
        if (have.has(a.name.toLowerCase())) continue;
        try {
          const hit = (await this.ctx.tidal.search(a.name, 5)).artists.find((x) => x.name.toLowerCase() === a.name.toLowerCase());
          if (hit) await this.follow(user, hit.id, false, 'starred');
        } catch {
          /* try again tomorrow */
        }
        await sleep(300);
      }
    }
  }

  /** Fill in a couple of missing older albums for artists someone keeps complete. */
  private async backfill(f: FollowRow, user: UserRow): Promise<void> {
    let albums;
    try {
      albums = await this.ctx.tidal.artistAlbums(f.artist_id, 'ALBUMS', 100);
      if (f.grab_types !== 'albums') albums = [...albums, ...(await this.ctx.tidal.artistAlbums(f.artist_id, 'EPSANDSINGLES', 100)).filter((a) => wantsType(f.grab_types, a.type))];
    } catch {
      return;
    }
    let grabbed = 0;
    for (const album of albums) {
      if (grabbed >= BACKFILL_PER_DAY || !this.underCap(user.id)) break;
      if (album.artists[0]?.id !== f.artist_id) continue;
      const inLib = this.ctx.library.withUser(user.id, () => this.ctx.library.albumStatus(album).state === 'full');
      if (inLib) continue;
      const already = this.ctx.db.get("SELECT 1 FROM requests WHERE user_id = ? AND kind = 'album' AND tidal_id = ?", user.id, album.id);
      if (already) continue;
      try {
        await this.ctx.requests.create(user, { kind: 'album', id: album.id, source: 'follow' });
        grabbed++;
      } catch (err) {
        this.ctx.log.debug({ err, album: album.id }, 'backfill failed');
      }
    }
  }

  unfollow(user: UserRow, artistId: string): void {
    this.ctx.db.run('DELETE FROM follows WHERE user_id = ? AND artist_id = ?', user.id, artistId);
  }

  /** Daily: new releases from followed artists → auto-grab or a heads-up notification. */
  async check(): Promise<void> {
    if (!this.ctx.tidarr.configured) return;
    const rows = this.ctx.db.all<FollowRow>('SELECT * FROM follows');
    const byArtist = new Map<string, FollowRow[]>();
    for (const r of rows) byArtist.set(r.artist_id, [...(byArtist.get(r.artist_id) ?? []), r]);
    for (const [artistId, follows] of byArtist) {
      let releases;
      try {
        releases = await this.ctx.tidal.artistReleasesFresh(artistId);
      } catch {
        continue;
      }
      for (const f of follows) {
        const known = new Set(parseJson<string[]>(f.known_albums, []));
        const fresh = releases.filter((a) => !known.has(a.id) && a.artists[0]?.id === artistId);
        for (const album of fresh) {
          known.add(album.id);
          const user = this.ctx.users.get(f.user_id);
          if (!user) continue;
          const inLib = this.ctx.library.withUser(user.id, () => this.ctx.library.albumStatus(album).state === 'full');
          const wanted = wantsType(f.grab_types ?? 'all', album.type);
          if (f.auto_grab && !inLib && wanted && this.underCap(user.id)) {
            try {
              await this.ctx.requests.create(user, { kind: 'album', id: album.id, source: 'follow' });
              await this.ctx.push.notifyUser(user.id, 'releases', {
                title: `New from ${f.name}`,
                body: `${album.title} is downloading to your library.`,
                url: `/album/${album.id}`,
                tag: `rel-${album.id}`,
                image: album.cover,
              });
            } catch (err) {
              this.ctx.log.debug({ err, album: album.id }, 'auto-grab failed');
            }
          } else if (!inLib) {
            await this.ctx.push.notifyUser(user.id, 'releases', {
              title: `New from ${f.name}`,
              body: `${album.title}${album.type && album.type !== 'ALBUM' ? ` (${album.type.toLowerCase()})` : ''} just came out.`,
              url: `/album/${album.id}`,
              tag: `rel-${album.id}`,
              image: album.cover,
            });
          }
        }
        if (f.keep_complete && f.auto_grab) {
          const user = this.ctx.users.get(f.user_id);
          if (user) await this.backfill(f, user);
        }
        this.ctx.db.run(
          'UPDATE follows SET known_albums = ?, last_checked_at = ? WHERE user_id = ? AND artist_id = ?',
          JSON.stringify([...known].slice(-500)),
          nowIso(),
          f.user_id,
          f.artist_id,
        );
      }
      await sleep(300);
    }
  }
}
