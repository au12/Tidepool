import { generateVAPIDKeys, sendNotification, setVapidDetails } from 'web-push';
import type { Ctx } from '../context.js';
import { nowIso } from '../db/index.js';
import { seal, tryUnseal } from '../lib/crypto.js';
import { badRequest } from '../lib/errors.js';
import { hostMatches, parseHttpUrl } from '../lib/http.js';
import type { UserRow } from '../security/sessions.js';

interface SubRow {
  endpoint: string;
  user_id: string;
  p256dh: string;
  auth: string;
  failures: number;
}

export interface PushNote {
  title: string;
  body: string;
  url: string;
  tag?: string;
  image?: string | null;
}

/** Push services browsers use; anything else is refused (subscriptions are user input). */
const PUSH_HOSTS = [
  '.push.apple.com',
  'fcm.googleapis.com',
  '.googleapis.com',
  '.push.services.mozilla.com',
  '.notify.windows.com',
  'push.services.mozilla.com',
];

export class PushService {
  private publicKey = '';
  enabled = false;

  constructor(private ctx: Ctx) {}

  init(): void {
    let keys = this.ctx.kv.get<{ publicKey: string; privateKey: string }>('push:vapid');
    if (keys) {
      const priv = tryUnseal(keys.privateKey, 'vapid');
      if (priv) keys = { publicKey: keys.publicKey, privateKey: priv };
      else keys = undefined;
    }
    if (!keys) {
      const fresh = generateVAPIDKeys();
      this.ctx.kv.set('push:vapid', { publicKey: fresh.publicKey, privateKey: seal(fresh.privateKey, 'vapid') });
      keys = fresh;
    }
    // VAPID wants an https: or mailto: contact; fall back to the project page on plain-http LANs.
    const pub = this.ctx.settings.get('publicUrl');
    const contact = pub.startsWith('https://') ? pub : 'https://github.com/au12/Tidepool';
    try {
      setVapidDetails(contact, keys.publicKey, keys.privateKey);
      this.publicKey = keys.publicKey;
      this.enabled = true;
    } catch (err) {
      this.ctx.log.warn({ err: (err as Error).message }, 'push notifications disabled');
      this.enabled = false;
    }
  }

  get key(): string {
    return this.publicKey;
  }

  subscribe(user: UserRow, sub: { endpoint: string; keys: { p256dh: string; auth: string } }, device: string): void {
    const u = parseHttpUrl(sub.endpoint);
    if (!u || u.protocol !== 'https:' || !hostMatches(u.hostname, PUSH_HOSTS)) throw badRequest('Unsupported push service.');
    if (!/^[\w-]{20,200}$/.test(sub.keys.p256dh) || !/^[\w-]{8,64}$/.test(sub.keys.auth)) throw badRequest('Invalid subscription keys.');
    this.ctx.db.run(
      `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, device, created_at, failures) VALUES (?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device, failures = 0`,
      sub.endpoint,
      user.id,
      sub.keys.p256dh,
      sub.keys.auth,
      device,
      nowIso(),
    );
  }

  unsubscribe(user: UserRow, endpoint: string): void {
    this.ctx.db.run('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?', endpoint, user.id);
  }

  count(userId: string): number {
    return this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', userId)?.n ?? 0;
  }

  async notifyUser(userId: string, pref: 'ready' | 'approvals' | 'releases' | 'digest' | 'test', note: PushNote): Promise<number> {
    if (!this.enabled) return 0;
    const user = this.ctx.users.get(userId);
    if (!user) return 0;
    if (pref !== 'test') {
      const prefs = this.ctx.users.prefs(user);
      if (!prefs.notify[pref]) return 0;
    }
    const subs = this.ctx.db.all<SubRow>('SELECT * FROM push_subscriptions WHERE user_id = ?', userId);
    const payload = JSON.stringify({
      title: note.title,
      body: note.body,
      url: note.url.startsWith('/') || note.url.startsWith('http') ? note.url : '/',
      tag: note.tag,
      image: note.image ? `/img/${encodeURIComponent(note.image)}/320` : undefined,
    });
    let sent = 0;
    await Promise.all(
      subs.map(async (s) => {
        try {
          await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 24 * 3600, urgency: 'normal' });
          sent++;
          this.ctx.db.run('UPDATE push_subscriptions SET last_success_at = ?, failures = 0 WHERE endpoint = ?', nowIso(), s.endpoint);
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410 || s.failures >= 9) {
            this.ctx.db.run('DELETE FROM push_subscriptions WHERE endpoint = ?', s.endpoint);
          } else {
            this.ctx.db.run('UPDATE push_subscriptions SET failures = failures + 1 WHERE endpoint = ?', s.endpoint);
          }
          this.ctx.log.debug({ err: (err as Error).message, status }, 'push send failed');
        }
      }),
    );
    return sent;
  }
}
