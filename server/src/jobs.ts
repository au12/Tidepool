import type { Ctx } from './context.js';
import type { UserRow } from './security/sessions.js';

function localParts(tz: string): { weekday: number; hour: number } {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', hourCycle: 'h23' });
  const parts = Object.fromEntries(fmt.formatToParts(new Date()).map((p) => [p.type, p.value]));
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return { weekday: Math.max(0, days.indexOf(parts.weekday ?? 'Sun')), hour: Number(parts.hour ?? 0) % 24 };
}

/** Weekly "Today's finds" push, sent at each person's chosen day/hour in their own time zone. */
async function runDigest(ctx: Ctx): Promise<void> {
  if (!ctx.push.enabled) return;
  const users = ctx.db.all<UserRow>('SELECT u.* FROM users u WHERE EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = u.id)');
  for (const u of users) {
    const prefs = ctx.users.prefs(u);
    if (!prefs.notify.digest) continue;
    let tz = prefs.timezone || ctx.cfg.tz;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
    } catch {
      tz = 'UTC';
    }
    const now = localParts(tz);
    if (now.weekday !== prefs.digestDay || now.hour !== prefs.digestHour) continue;
    const last = ctx.kv.get<number>(`digest:last:${u.id}`);
    if (last && Date.now() - last < 6 * 24 * 3600_000) continue;
    try {
      await ctx.discovery.generate(u);
      const fy = await ctx.discovery.forYou(u);
      if (!fy.finds.length) continue;
      const extra = fy.newReleases.length ? ` + ${fy.newReleases.length} new release${fy.newReleases.length === 1 ? '' : 's'}` : '';
      await ctx.push.notifyUser(u.id, 'digest', {
        title: 'Today’s finds 🌊',
        body: `${fy.finds.length} songs washed up for you${extra}. Tap to dive in.`,
        url: '/',
        tag: 'digest',
        image: fy.finds[0]?.track.album?.cover ?? null,
      });
      ctx.kv.set(`digest:last:${u.id}`, Date.now());
    } catch (err) {
      ctx.log.warn({ err, user: u.username }, 'digest failed');
    }
  }
}

export function registerJobs(ctx: Ctx): void {
  const s = ctx.scheduler;
  s.add('backup', '45 3 * * *', async () => {
    ctx.backups.runNightly();
  });

  s.add('library-sync', '15 4 * * *', async () => {
    await ctx.library.sync();
  }, { runOnStart: true, startDelayMs: 15_000 });

  s.add('releases', '30 5 * * *', async () => {
    await ctx.discovery.refreshReleases();
    await ctx.follows.followStarred().catch(() => {});
    await ctx.follows.check();
  }, { runOnStart: true, startDelayMs: 5 * 60_000 });

  s.add('foryou', '10 6 * * *', async () => {
    await ctx.discovery.regenerateAll();
  });

  s.add('mirrors', '40 6 * * *', async () => {
    await ctx.mirrors.refreshAll();
  });

  // Downloads for "add to my playlist" land over minutes to hours; keep checking until done.
  s.add('playlist-appends', '*/10 * * * *', async () => {
    await ctx.appends.syncWaiting();
  }, { runOnStart: true, startDelayMs: 90_000 });

  s.add('digest', '5 * * * *', async () => {
    await runDigest(ctx);
  });

  s.add('library-completion', '40 2 * * *', async () => {
    await ctx.libtools.completion.check();
    await ctx.libtools.lyrics.fill();
  }, { runOnStart: true, startDelayMs: 10 * 60_000 });

  s.add('artist-pictures', '10 3 * * *', async () => {
    await ctx.artistImages.fill();
  }, { runOnStart: true, startDelayMs: 12 * 60_000 });

  s.add('housekeeping', '20 3 * * *', async () => {
    ctx.sessions.purgeExpired();
    ctx.audit.prune();
    ctx.kv.purgeExpired();
    ctx.requests.purgeOld();
    ctx.images.prune();
    void ctx.libtools.purgeTrash().catch(() => {});
    ctx.db.run("DELETE FROM login_throttle WHERE last_failure_at < datetime('now', '-2 days')");
  }, { runOnStart: true, startDelayMs: 60_000 });
}
