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
}

function dto(r: FollowRow): FollowInfo {
  return { artistId: r.artist_id, name: r.name, picture: r.picture, autoGrab: !!r.auto_grab, createdAt: r.created_at, lastCheckedAt: r.last_checked_at };
}

export class FollowService {
  constructor(private ctx: Ctx) {}

  get(userId: string, artistId: string): FollowInfo | null {
    const r = this.ctx.db.get<FollowRow>('SELECT * FROM follows WHERE user_id = ? AND artist_id = ?', userId, artistId);
    return r ? dto(r) : null;
  }

  list(userId: string): FollowInfo[] {
    return this.ctx.db.all<FollowRow>('SELECT * FROM follows WHERE user_id = ? ORDER BY name COLLATE NOCASE', userId).map(dto);
  }

  async follow(user: UserRow, artistId: string, autoGrab: boolean): Promise<FollowInfo> {
    const artist = await this.ctx.tidal.artist(artistId);
    // Everything already out is "known" — we only react to what comes next.
    let known: string[] = [];
    try {
      known = (await this.ctx.tidal.artistReleasesFresh(artistId)).map((a) => a.id);
    } catch {
      known = [];
    }
    this.ctx.db.run(
      `INSERT INTO follows (user_id, artist_id, name, picture, auto_grab, created_at, last_checked_at, known_albums) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, artist_id) DO UPDATE SET auto_grab = excluded.auto_grab, name = excluded.name, picture = excluded.picture`,
      user.id,
      artistId,
      artist.name,
      artist.picture ?? null,
      autoGrab,
      nowIso(),
      nowIso(),
      JSON.stringify(known),
    );
    this.ctx.audit.log({ userId: user.id, username: user.username, action: 'follow', detail: { artistId, name: artist.name, autoGrab } });
    return this.get(user.id, artistId)!;
  }

  setAutoGrab(user: UserRow, artistId: string, autoGrab: boolean): FollowInfo | null {
    this.ctx.db.run('UPDATE follows SET auto_grab = ? WHERE user_id = ? AND artist_id = ?', autoGrab, user.id, artistId);
    return this.get(user.id, artistId);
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
          if (f.auto_grab && !inLib) {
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
