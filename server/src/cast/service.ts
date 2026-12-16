import { createHmac, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import type { CastDevice, CastDiscovery, CastState } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { nowIso, parseJson } from '../db/index.js';
import { subkey, uuid } from '../lib/crypto.js';
import { badRequest, notFound } from '../lib/errors.js';
import { parseIp } from '../lib/ip.js';
import type { UserRow } from '../security/sessions.js';
import type { NdCreds } from '../integrations/navidrome.js';
import { AVT, RC, UpnpError, candidateLocations, describe, didl, hms, parseHms, plays, soap, spelledFor, ssdpSearch, ssdpSweep, type RendererInfo } from './upnp.js';
import { isNetworkInput, powerKind, readPower, setPower, type PowerKind, type PowerTarget } from './power.js';

interface DeviceRow {
  id: string;
  udn: string;
  name: string;
  location: string;
  manufacturer: string;
  model: string;
  av_transport: string;
  rendering_control: string | null;
  can_next: number;
  sinks: string;
  format: 'auto' | 'original' | 'mp3';
  created_at: string;
  hidden: number;
  power: '' | PowerKind;
  power_off: 'never' | 'woken' | 'always';
  last_seen: string | null;
}

const SCAN_EVERY_MS = 10 * 60_000;
const hostOf = (location: string) => {
  try {
    return new URL(location).hostname.replace(/^\[|\]$/g, '');
  } catch {
    return '';
  }
};

/** Receiver, TV or speaker, for the icon in the Play on lists. */
function iconFor(r: Pick<DeviceRow, 'name' | 'manufacturer' | 'model' | 'power'>): CastDevice['icon'] {
  const text = `${r.manufacturer} ${r.model}`;
  if (r.power || /\bavr\b|avr-|receiver|av ?amp|\b(sr|nr)\d{4}|rx-?v|rx-?a\d|tx-?(nr|rz)|vsx-?|cinema \d/i.test(text)) return 'receiver';
  if (/\btv\b|bravia|television|webos|tizen|roku|android ?tv|fire ?tv|vizio/i.test(`${text} ${r.name}`)) return 'tv';
  return 'speaker';
}

/** What a speaker needs to know about a song. */
export interface CastSong {
  id: string;
  title: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  track?: number;
  genre?: string;
  year?: number;
  coverArt?: string;
  duration?: number;
  suffix?: string;
  contentType?: string;
  size?: number;
  bitRate?: number;
  samplingRate?: number;
  channelCount?: number;
}

export const MIME: Record<string, string> = {
  flac: 'audio/flac',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/mp4',
  alac: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
};

/** Formats receivers commonly decode natively. Everything else goes as MP3 320. */
const NATIVE = new Set(['flac', 'mp3', 'm4a', 'mp4', 'aac', 'alac', 'wav']);

const KEY_TTL_MS = 24 * 3600_000;
/** How long POST /play waits for the speaker before answering "loading". */
const PLAY_ANSWER_MS = 6000;
const LEARNED_HOME_KEY = 'cast:learned-home';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ cast keys */

/**
 * Speakers can't send a cookie or a bearer token, so media URLs for them carry a cast key:
 * "<user id>.<expiry, base 36>.<signature>". It only opens /api/cast/s (songs) and
 * /api/cast/a (cover art) for that person, and expires after a day.
 */
export function makeCastKey(userId: string, now = Date.now()): string {
  const exp = Math.floor((now + KEY_TTL_MS) / 1000).toString(36);
  const body = `${userId}.${exp}`;
  const sig = createHmac('sha256', subkey('cast-key')).update(body).digest('base64url').slice(0, 22);
  return `${body}.${sig}`;
}

export function verifyCastKey(key: string, now = Date.now()): string | null {
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  const [userId, exp, sig] = parts as [string, string, string];
  if (!/^[\w-]{1,64}$/.test(userId) || !/^[0-9a-z]{1,10}$/.test(exp)) return null;
  const want = createHmac('sha256', subkey('cast-key')).update(`${userId}.${exp}`).digest('base64url').slice(0, 22);
  const a = Buffer.from(sig);
  const b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (Number.parseInt(exp, 36) * 1000 < now) return null;
  return userId;
}

/* ------------------------------------------------------------------ the service */

export class CastService {
  private sessions = new Map<string, UpnpSession>();

  constructor(private ctx: Ctx) {}

  private row(id: string): DeviceRow {
    const r = this.ctx.db.get<DeviceRow>('SELECT * FROM cast_devices WHERE id = ?', id);
    if (!r) throw notFound('That speaker is gone. Pick another one.');
    return r;
  }

  private toDevice(r: DeviceRow, user?: UserRow): CastDevice {
    const s = this.sessions.get(r.id);
    const live = s && s.active ? s : null;
    const host = hostOf(r.location);
    return {
      id: r.id,
      name: r.name,
      kind: 'upnp',
      udn: r.udn,
      manufacturer: r.manufacturer,
      model: r.model,
      host,
      format: r.format,
      canNext: !!r.can_next,
      hasVolume: !!r.rendering_control,
      busy: live ? { username: live.user.username, mine: live.user.id === user?.id } : null,
      icon: iconFor(r),
      canPowerOff: !!r.power,
      powerOff: r.power_off,
      hidden: !!r.hidden,
      lastSeen: r.last_seen,
    };
  }

  /** Everyone's Play on list. `all` (admins) includes the speakers an admin removed. */
  list(user?: UserRow, all = false): CastDevice[] {
    // Opening a Play on list is a good moment to look for new speakers (in the background).
    if (Date.now() - this.lastScan > 5 * 60_000) void this.scan().catch(() => {});
    const rows = this.ctx.db.all<DeviceRow>(`SELECT * FROM cast_devices ${all ? '' : 'WHERE hidden = 0'} ORDER BY name COLLATE NOCASE`);
    return rows.map((r) => this.toDevice(r, user));
  }

  /* -------------------------------------------------------------- finding speakers */

  private scanning: Promise<CastDiscovery> | null = null;
  private lastScan = 0;
  private scanTimer: NodeJS.Timeout | null = null;
  private everyTimer: NodeJS.Timeout | null = null;
  /** "10.0.10." -> when a person last used Tidepool from that network. */
  private clientNets = new Map<string, number>();
  private powerProbed = new Map<string, number>();

  /** Search now and then by itself, so new speakers simply show up. */
  startDiscovery(): void {
    if (this.scanTimer) return;
    const run = () => void this.scan().catch((err) => this.ctx.log.debug({ err: (err as Error).message }, 'cast: scan failed'));
    this.scanTimer = setTimeout(run, 20_000);
    this.scanTimer.unref?.();
    this.everyTimer = setInterval(run, SCAN_EVERY_MS);
    this.everyTimer.unref?.();
  }

  /** Remember the home network people use Tidepool from: speakers are usually on it too. */
  noteClient(ip: string | undefined): void {
    const v4 = ip?.replace(/^::ffff:/, '') ?? '';
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(v4) || !isPrivate(v4) || v4.startsWith('127.')) return;
    this.clientNets.set(v4.split('.').slice(0, 3).join('.') + '.', Date.now());
  }

  /** The /24 networks to search address by address. */
  private prefixes(): string[] {
    const out = new Set<string>();
    const add = (host: string | undefined) => {
      if (!host) return;
      const h = host.replace(/^\[|\]$/g, '');
      if (/^\d+\.\d+\.\d+\.\d+$/.test(h) && isPrivate(h) && !h.startsWith('127.') && !h.startsWith('169.254.')) out.add(h.split('.').slice(0, 3).join('.') + '.');
    };
    const urlHost = (u: string) => {
      try {
        return u ? new URL(u).hostname : undefined;
      } catch {
        return undefined;
      }
    };
    // Where the speakers already are, then the addresses an admin gave Tidepool, then people's networks.
    for (const r of this.ctx.db.all<{ location: string }>('SELECT location FROM cast_devices')) add(hostOf(r.location));
    for (const k of ['castBaseUrl', 'homeUrl', 'publicUrl'] as const) add(urlHost(this.ctx.settings.get(k)));
    const week = Date.now() - 7 * 24 * 3600_000;
    for (const [p, at] of [...this.clientNets].sort((a, b) => b[1] - a[1])) if (at > week) out.add(p);
    // The container's own networks (host or br0 networking puts it on the LAN).
    for (const [name, list] of Object.entries(networkInterfaces())) {
      if (/^(docker|veth|br-)/.test(name)) continue;
      for (const n of list ?? []) if (n.family === 'IPv4' && !n.internal) add(n.address);
    }
    return [...out].slice(0, 6);
  }

  /**
   * Look for speakers: multicast where the network allows it, a unicast sweep of the home
   * network (works from Docker's bridge network too), and any addresses given. New renderers are
   * added for everyone; known ones get their address refreshed if it changed (DHCP).
   */
  scan(hosts: string[] = []): Promise<CastDiscovery> {
    if (this.scanning && !hosts.length) return this.scanning;
    const run = this.doScan(hosts).finally(() => {
      if (this.scanning === run) this.scanning = null;
    });
    this.scanning = run;
    return run;
  }

  /** Kept for the admin "Find" button. */
  discover(hosts: string[] = []): Promise<CastDiscovery> {
    return this.scan(hosts);
  }

  private async doScan(hosts: string[]): Promise<CastDiscovery> {
    this.lastScan = Date.now();
    const prefixes = this.prefixes();
    const [multi, swept] = await Promise.all([ssdpSearch(3000), prefixes.length ? ssdpSweep(prefixes, 3000) : Promise.resolve([])]);
    const locations = new Set([...multi, ...swept]);
    for (const h of hosts) for (const l of await this.probeHost(h).catch(() => [])) locations.add(l);
    const infos = new Map<string, RendererInfo>();
    await Promise.all(
      [...locations].map(async (loc) => {
        try {
          const info = await describe(loc);
          if (!infos.has(info.udn)) infos.set(info.udn, info);
        } catch {
          /* not a renderer */
        }
      }),
    );
    let addedNow = 0;
    const found: CastDiscovery['found'] = [];
    for (const info of infos.values()) {
      const existing = this.ctx.db.get<DeviceRow>('SELECT * FROM cast_devices WHERE udn = ?', info.udn);
      let row: DeviceRow;
      if (existing) {
        this.refresh(existing, info);
        row = this.row(existing.id);
      } else {
        row = this.insert(info);
        addedNow++;
        this.ctx.log.info({ name: info.name, host: hostOf(info.location) }, 'cast: found a new speaker');
      }
      found.push({ location: info.location, name: row.name, model: info.model, manufacturer: info.manufacturer, host: hostOf(info.location), added: !row.hidden });
      void this.probePower(row);
    }
    found.sort((a, b) => a.name.localeCompare(b.name));
    return { found, multicast: multi.length > 0, addedNow, swept: prefixes.map((p) => `${p}x`) };
  }

  private refresh(existing: DeviceRow, info: RendererInfo): void {
    this.ctx.db.run(
      'UPDATE cast_devices SET location = ?, av_transport = ?, rendering_control = ?, can_next = ?, sinks = ?, manufacturer = ?, model = ?, last_seen = ? WHERE id = ?',
      info.location,
      info.avTransport,
      info.renderingControl,
      info.canNext ? 1 : 0,
      JSON.stringify(info.sinks),
      info.manufacturer,
      info.model,
      nowIso(),
      existing.id,
    );
    // A session that is playing keeps going with the new address.
    const s = this.sessions.get(existing.id);
    if (s && existing.location !== info.location) s.device = { ...s.device, location: info.location, av_transport: info.avTransport, rendering_control: info.renderingControl };
  }

  private insert(info: RendererInfo): DeviceRow {
    const id = uuid();
    this.ctx.db.run(
      `INSERT INTO cast_devices (id, udn, name, location, manufacturer, model, av_transport, rendering_control, can_next, sinks, format, created_at, last_seen)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'auto', ?, ?)`,
      id,
      info.udn,
      info.name.slice(0, 80),
      info.location,
      info.manufacturer,
      info.model,
      info.avTransport,
      info.renderingControl,
      info.canNext ? 1 : 0,
      JSON.stringify(info.sinks),
      nowIso(),
      nowIso(),
    );
    return this.row(id);
  }

  /* -------------------------------------------------------------- power (standby after casting) */

  powerTarget(r: Pick<DeviceRow, 'location' | 'power'>): PowerTarget | null {
    if (!r.power) return null;
    let port: number | undefined;
    try {
      port = Number(new URL(r.location).port) || undefined;
    } catch {
      /* none */
    }
    return { host: hostOf(r.location), kind: r.power, ports: port ? [port] : [] };
  }

  /** Find out once in a while whether a receiver answers its maker's power control. */
  private async probePower(r: DeviceRow): Promise<void> {
    const kind = powerKind(r.manufacturer, r.model);
    if (!kind || r.power === kind) return;
    if (Date.now() - (this.powerProbed.get(r.id) ?? 0) < 6 * 3600_000) return;
    this.powerProbed.set(r.id, Date.now());
    const state = await readPower({ host: hostOf(r.location), kind, ports: [Number(new URL(r.location).port) || 80] }).catch(() => null);
    if (state) this.ctx.db.run('UPDATE cast_devices SET power = ? WHERE id = ?', kind, r.id);
  }

  /** On or standby, right now (Admin → Speakers "Turn off" / "Turn on"). */
  async power(id: string, on: boolean): Promise<boolean> {
    let r = this.row(id);
    if (!r.power) {
      this.powerProbed.delete(id);
      await this.probePower(r);
      r = this.row(id);
    }
    const t = this.powerTarget(r);
    if (!t) throw badRequest(`Tidepool can’t switch ${r.name} on or off. It works with Denon, Marantz, Yamaha MusicCast, Onkyo and Pioneer receivers.`);
    if (!on) this.sessions.get(id)?.end('powered off', true, false);
    return setPower(t, on);
  }

  /** Casting stopped: put the receiver in standby if its setting says so and nobody switched it to something else. */
  async afterStop(deviceId: string, wokeIt: boolean | null): Promise<void> {
    const r = this.ctx.db.get<DeviceRow>('SELECT * FROM cast_devices WHERE id = ?', deviceId);
    const t = r ? this.powerTarget(r) : null;
    if (!r || !t || r.power_off === 'never') return;
    if (r.power_off === 'woken' && wokeIt === false) return;
    // Give the receiver a moment to settle after Stop, then check it is still on the network input.
    await sleep(1500);
    const state = await readPower(t).catch(() => null);
    if (state && !state.on) return;
    if (state && !isNetworkInput(t.kind, state.input)) {
      this.ctx.log.info({ device: r.name, input: state.input }, 'cast: left the receiver on (someone switched its input)');
      return;
    }
    const ok = await setPower(t, false).catch(() => false);
    this.ctx.log.info({ device: r.name, ok }, 'cast: standby after casting');
  }

  /** Before playing: is it on? Switch it on if not (a faster wake-up than waiting for Play). */
  async beforePlay(r: DeviceRow): Promise<boolean | null> {
    const t = this.powerTarget(r);
    if (!t) return null;
    const state = await readPower(t).catch(() => null);
    if (!state) return null;
    if (!state.on) void setPower(t, true).catch(() => false);
    return !state.on;
  }

  /** Description URLs a host answers on (unicast M-SEARCH, then the usual paths). */
  private async probeHost(host: string): Promise<string[]> {
    const h = host.trim();
    if (/^https?:\/\//i.test(h)) return [h];
    if (!/^[\w.:\-[\]]{1,255}$/.test(h)) throw badRequest('That doesn’t look like an IP address or host name.');
    const bare = h.replace(/:\d{1,5}$/, '').replace(/^\[|\]$/g, '');
    const unicast = /:\d{1,5}$/.test(h) && !h.startsWith('[') && h.split(':').length === 2 ? [] : await ssdpSearch(1500, bare).catch(() => []);
    if (unicast.length) return unicast;
    const out: string[] = [];
    await Promise.all(
      candidateLocations(h).map(async (loc) => {
        try {
          await describe(loc);
          out.push(loc);
        } catch {
          /* not here */
        }
      }),
    );
    return out.slice(0, 1);
  }

  /**
   * Speakers a phone or Mac found on its own network (SSDP from the device, the way Tempus does
   * it). Tidepool tries each description itself: the ones it can reach join everyone's list and
   * are played by the server; the rest are on a network the server can't see (a friend's house),
   * so the app plays to them directly. Only private-address descriptions are fetched.
   */
  async found(locations: string[]): Promise<{ reachable: { location: string; udn: string; id: string }[]; unreachable: string[] }> {
    const reachable: { location: string; udn: string; id: string }[] = [];
    const unreachable: string[] = [];
    await Promise.all(
      [...new Set(locations)].slice(0, 24).map(async (loc) => {
        let host = '';
        try {
          const u = new URL(loc);
          if (u.protocol !== 'http:') throw new Error('not http');
          host = u.hostname.replace(/^\[|\]$/g, '');
        } catch {
          unreachable.push(loc);
          return;
        }
        if (!parseIp(host) || !isPrivate(host) || host.startsWith('127.')) {
          unreachable.push(loc);
          return;
        }
        try {
          const info = await describe(loc, 2500);
          // A description that points its controls at another machine isn't one to trust.
          if (hostOf(info.avTransport) !== host) throw new Error('controls elsewhere');
          const existing = this.ctx.db.get<DeviceRow>('SELECT * FROM cast_devices WHERE udn = ?', info.udn);
          let row: DeviceRow;
          if (existing) {
            this.refresh(existing, info);
            row = this.row(existing.id);
          } else {
            row = this.insert(info);
            this.ctx.log.info({ name: info.name, host }, 'cast: an app found a new speaker');
          }
          void this.probePower(row);
          reachable.push({ location: loc, udn: info.udn, id: row.id });
        } catch {
          unreachable.push(loc);
        }
      }),
    );
    return { reachable, unreachable };
  }

  /** A phone reached Tidepool by a private address: that's Tidepool's home address, no setting needed. */
  noteOrigin(origin: string): void {
    const u = originOf(origin);
    const h = u?.hostname ?? '';
    if (!u || u.protocol !== 'http:' || !parseIp(h) || !isPrivate(h) || h.startsWith('127.') || h.startsWith('172.17.')) return;
    if (this.learnedHome === u.origin) return;
    this.learnedHome = u.origin;
    this.ctx.kv.set(LEARNED_HOME_KEY, u.origin, 90 * 24 * 3600_000);
  }

  private learnedHome: string | null = null;

  private learned(): string | undefined {
    if (this.learnedHome === null) this.learnedHome = this.ctx.kv.get<string>(LEARNED_HOME_KEY) ?? '';
    return this.learnedHome || undefined;
  }

  /** Add a speaker by its description URL, or by IP address / host name. */
  async add(input: string): Promise<CastDevice> {
    const locations = await this.probeHost(input);
    if (!locations.length) throw badRequest('No speaker answered at that address. Check that it is on and that network control (or “Network Standby”) is enabled.');
    let info: RendererInfo;
    try {
      info = await describe(locations[0]!);
    } catch (err) {
      throw badRequest((err as Error).message);
    }
    const existing = this.ctx.db.get<DeviceRow>('SELECT * FROM cast_devices WHERE udn = ?', info.udn);
    let row: DeviceRow;
    if (existing) {
      this.refresh(existing, info);
      // Adding a removed speaker by hand brings it back.
      this.ctx.db.run('UPDATE cast_devices SET hidden = 0 WHERE id = ?', existing.id);
      row = this.row(existing.id);
    } else row = this.insert(info);
    this.powerProbed.delete(row.id);
    await this.probePower(row);
    return this.toDevice(this.row(row.id));
  }

  update(id: string, patch: { name?: string; format?: DeviceRow['format']; powerOff?: DeviceRow['power_off']; hidden?: boolean }): CastDevice {
    const r = this.row(id);
    this.ctx.db.run(
      'UPDATE cast_devices SET name = ?, format = ?, power_off = ?, hidden = ? WHERE id = ?',
      (patch.name ?? r.name).slice(0, 80),
      patch.format ?? r.format,
      patch.powerOff ?? r.power_off,
      patch.hidden === undefined ? r.hidden : patch.hidden ? 1 : 0,
      id,
    );
    if (patch.hidden) this.sessions.get(id)?.end('removed');
    return this.toDevice(this.row(id));
  }

  /** Searches would find it again, so removing a speaker hides it instead (Admin can show it again). */
  remove(id: string): void {
    this.row(id);
    this.sessions.get(id)?.end('removed');
    this.sessions.delete(id);
    this.ctx.db.run('UPDATE cast_devices SET hidden = 1 WHERE id = ?', id);
  }

  /* -------------------------------------------------------------- media URLs */

  key(user: UserRow): string {
    return makeCastKey(user.id);
  }

  /**
   * The address speakers use to reach Tidepool. The admin setting wins; otherwise see
   * `pickCastBase` (a local interface on the speaker's subnet, the phone's address when it is on
   * the speaker's network, the home address, then the public URL).
   */
  baseUrl(opts: { speakerHost?: string; requestOrigin?: string } = {}): string {
    const interfaces: string[] = [];
    for (const list of Object.values(networkInterfaces())) {
      for (const n of list ?? []) if (n.family === 'IPv4' && !n.internal) interfaces.push(n.address);
    }
    return pickCastBase({
      castBaseUrl: this.ctx.settings.get('castBaseUrl'),
      homeUrl: this.ctx.settings.get('homeUrl'),
      learnedHome: this.learned(),
      publicUrl: this.ctx.settings.get('publicUrl'),
      port: this.ctx.cfg.port,
      interfaces,
      speakerHost: opts.speakerHost,
      requestOrigin: opts.requestOrigin,
    });
  }

  songUrl(base: string, key: string, songId: string, mode: 'original' | 'mp3', suffix?: string): string {
    const ext = mode === 'mp3' ? 'mp3' : (suffix || 'audio').toLowerCase().replace(/[^a-z0-9]/g, '') || 'audio';
    return `${base}/api/cast/s/${encodeURIComponent(key)}/${encodeURIComponent(songId)}/${mode === 'mp3' ? '320' : 'original'}.${ext}`;
  }

  artUrl(base: string, key: string, coverArt: string): string {
    return `${base}/api/cast/a/${encodeURIComponent(key)}/${encodeURIComponent(coverArt)}/600.jpg`;
  }

  /* -------------------------------------------------------------- sessions */

  state(id: string): CastState | null {
    const s = this.sessions.get(id);
    return s && s.active ? s.snapshot() : null;
  }

  async play(user: UserRow, id: string, body: { queue: string[]; index: number; position?: number; requestOrigin?: string }): Promise<CastState> {
    const r = this.row(id);
    const creds = this.ctx.users.creds(user);
    if (!creds) throw badRequest('Sign in again with your Navidrome password first.');
    if (!body.queue.length) throw badRequest('Nothing to play.');
    const old = this.sessions.get(id);
    if (old?.active && old.user.id !== user.id) old.end('taken');
    let host = '';
    try {
      host = new URL(r.location).hostname;
    } catch {
      /* ignore */
    }
    const base = this.baseUrl({ speakerHost: host, requestOrigin: body.requestOrigin });
    const fresh = !(old?.active && old.user.id === user.id);
    const s = fresh ? new UpnpSession(this.ctx, this, r, user, creds, base) : old!;
    this.sessions.set(id, s);
    s.base = base;
    if (fresh) {
      s.state = 'loading';
      s.queue = body.queue.slice(0, 2000);
      s.index = Math.max(0, Math.min(body.index, s.queue.length - 1));
    }
    this.ctx.log.info({ device: r.name, base, user: user.username }, 'cast: play');
    const work = this.startOn(s, r, id, fresh, body).catch((err) => {
      s.state = 'error';
      s.error = `Couldn’t play on ${r.name}: ${(err as Error).message}`;
      this.ctx.log.warn({ device: r.name, err: (err as Error).message }, 'cast: play failed');
    });
    // Waking a receiver from standby and its refused Plays can take half a minute: answer once it
    // is playing or after a few seconds, and let the apps follow the rest through /state, so their
    // requests don't time out (and give up) while the receiver is still starting.
    await Promise.race([work, sleep(PLAY_ANSWER_MS)]);
    return s.snapshot();
  }

  private async startOn(s: UpnpSession, r: DeviceRow, id: string, fresh: boolean, body: { queue: string[]; index: number; position?: number }): Promise<void> {
    if (fresh) s.wokeIt = await this.beforePlay(r);
    const queue = body.queue.slice(0, 2000);
    const index = Math.max(0, Math.min(body.index, body.queue.length - 1));
    await s.start(queue, index, body.position ?? 0);
    // It didn't answer: its address may have changed (DHCP). Look for it and try once more.
    if (s.state === 'error' && s.active && /didn.t answer|unreachable|timed out/i.test(s.error ?? '')) {
      await this.scan().catch(() => null);
      const again = this.row(id);
      if (again.location !== r.location) {
        s.device = { ...s.device, location: again.location, av_transport: again.av_transport, rendering_control: again.rendering_control };
        await s.start(queue, index, body.position ?? 0);
      }
    }
  }

  private live(user: UserRow, id: string): UpnpSession {
    const s = this.sessions.get(id);
    if (!s || !s.active) throw notFound('Nothing is playing on that speaker.');
    if (s.user.id !== user.id && !user.is_admin) throw notFound('Someone else is playing on that speaker.');
    return s;
  }

  setQueue(user: UserRow, id: string, queue: string[], index: number): CastState {
    const s = this.live(user, id);
    s.setQueue(queue.slice(0, 2000), index);
    return s.snapshot();
  }

  async control(user: UserRow, id: string, action: string, value?: number): Promise<CastState | null> {
    const s = this.live(user, id);
    await s.control(action, value);
    return s.active ? s.snapshot() : null;
  }

  emit(s: UpnpSession): void {
    this.ctx.sse.toUser(s.user.id, { type: 'cast', deviceId: s.device.id, state: s.active ? s.snapshot() : null });
  }

  close(): void {
    if (this.scanTimer) clearTimeout(this.scanTimer);
    if (this.everyTimer) clearInterval(this.everyTimer);
    for (const s of this.sessions.values()) s.end('shutdown', false, false);
    this.sessions.clear();
  }

  /** Song details for DIDL metadata and format choice. */
  async song(creds: NdCreds, id: string): Promise<CastSong> {
    const r = await this.ctx.navidrome.call<{ song?: CastSong & { artists?: { name: string }[]; displayAlbumArtist?: string } }>(creds, 'getSong', { id });
    if (!r.song) throw new UpnpError('Song not found.');
    return { ...r.song, albumArtist: r.song.displayAlbumArtist ?? r.song.albumArtist };
  }

  /** The link and DIDL-Lite metadata a renderer needs for one song. */
  mediaFor(song: CastSong, id: string, device: Pick<DeviceRow, 'format' | 'sinks'>, base: string, key: string): { uri: string; meta: string; duration: number; mime: string } {
    const { mode, mime } = this.modeFor(device, song);
    const uri = this.songUrl(base, key, id, mode, song.suffix);
    const spelled = mode === 'original' ? spelledFor(parseJson<string[]>(device.sinks, []), mime) : mime;
    const meta = didl({
      id: `tidepool-${id}`,
      title: song.title,
      artist: song.artist,
      album: song.album,
      albumArtist: song.albumArtist,
      track: song.track,
      genre: song.genre,
      year: song.year,
      art: song.coverArt ? this.artUrl(base, key, song.coverArt) : null,
      url: uri,
      mime: spelled,
      duration: song.duration,
      size: mode === 'original' ? song.size : undefined,
      bitrate: mode === 'original' ? song.bitRate : 320,
      sampleRate: mode === 'original' ? song.samplingRate : undefined,
      channels: song.channelCount,
      seekable: mode === 'original',
    });
    return { uri, meta, duration: song.duration ?? 0, mime: spelled };
  }

  /**
   * Links and metadata for an app that plays to a renderer itself (one the server can't reach).
   * The links use the address the app reached Tidepool on, which works from anywhere.
   */
  async mediaForApp(user: UserRow, ids: string[], sinks: string[], requestOrigin: string): Promise<{ id: string; uri: string; meta: string; duration: number; mime: string }[]> {
    const creds = this.ctx.users.creds(user);
    if (!creds) throw badRequest('Sign in again with your Navidrome password first.');
    const key = this.key(user);
    const base = this.baseUrl({ requestOrigin });
    const device = { format: 'auto' as const, sinks: JSON.stringify(sinks.map((x) => x.toLowerCase()).slice(0, 200)) };
    const out = [];
    for (const id of ids.slice(0, 20)) {
      const song = await this.song(creds, id).catch(() => null);
      if (song) out.push({ id, ...this.mediaFor(song, id, device, base, key) });
    }
    return out;
  }

  /** How to send a song to this speaker. */
  modeFor(device: Pick<DeviceRow, 'format' | 'sinks'>, song: CastSong): { mode: 'original' | 'mp3'; mime: string } {
    const suffix = (song.suffix ?? '').toLowerCase();
    const mime = MIME[suffix] ?? song.contentType ?? 'application/octet-stream';
    if (device.format === 'mp3') return { mode: 'mp3', mime: 'audio/mpeg' };
    if (device.format === 'original') return { mode: 'original', mime };
    const sinks = parseJson<string[]>(device.sinks, []);
    if (NATIVE.has(suffix) && plays(sinks, mime)) return { mode: 'original', mime };
    return { mode: 'mp3', mime: 'audio/mpeg' };
  }
}

function isPrivate(host: string): boolean {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|169\.254\.)/.test(host) || /^(fc|fd)[0-9a-f]{2}:/i.test(host) || host === 'localhost';
}

/** First three parts of an IPv4 address ("10.0.10."), or null. */
function subnet24(host: string | undefined): string | null {
  if (!host || parseIp(host)?.family !== 4) return null;
  return host.split('.').slice(0, 3).join('.') + '.';
}

function originOf(url: string | undefined): URL | null {
  if (!url) return null;
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `http://${url}`);
  } catch {
    return null;
  }
}

/**
 * Where a speaker should fetch songs from. A receiver is on the home network and often can't do
 * HTTPS, so the order is: the admin's "Address speakers use to reach Tidepool"; a container
 * interface on the speaker's own /24 (host or br0 networking); the address the phone used, when
 * it is on the speaker's /24; the home address set in Admin (what phones use at home, which also
 * covers Docker's bridge network and a phone that came in over a VPN or the public URL); any
 * other private address the phone used; the public URL.
 *
 * Without the home address step, a phone that reached Tidepool through the public URL or a VPN
 * address (Android counts most VPNs as metered, so it skips the home address) handed the Denon
 * links it couldn't open, while an iPhone on the LAN address worked.
 */
export function pickCastBase(o: {
  castBaseUrl?: string;
  homeUrl?: string;
  /** The private address phones last reached Tidepool on (learned, no setting). */
  learnedHome?: string;
  publicUrl?: string;
  port: number;
  interfaces: string[];
  speakerHost?: string;
  requestOrigin?: string;
}): string {
  const trim = (u: string | undefined) => (u ?? '').trim().replace(/\/+$/, '');
  const set = trim(o.castBaseUrl);
  if (set) return set;
  const net = subnet24(o.speakerHost);
  if (net) {
    const local = o.interfaces.find((a) => a.startsWith(net));
    if (local) return `http://${local}:${o.port}`;
  }
  const req = originOf(o.requestOrigin);
  const reqHost = req?.hostname.replace(/^\[|\]$/g, '');
  const reqPrivate = !!req && !!reqHost && !!parseIp(reqHost) && isPrivate(reqHost);
  if (req && reqPrivate && net && reqHost!.startsWith(net)) return req.origin;
  // Only for speakers: Chromecasts manage HTTPS and the public URL fine.
  if (o.speakerHost) {
    const home = originOf(trim(o.homeUrl));
    if (home) return home.origin;
    // Learned from the phones; best when it is on the speaker's network.
    const learned = originOf(trim(o.learnedHome));
    if (learned && (!net || learned.hostname.startsWith(net) || !reqPrivate)) return learned.origin;
  }
  if (req && reqPrivate) return req.origin;
  const pub = trim(o.publicUrl);
  if (pub) return pub;
  return o.requestOrigin ?? `http://localhost:${o.port}`;
}

/* ------------------------------------------------------------------ one speaker, one queue */

type Transport = 'PLAYING' | 'PAUSED_PLAYBACK' | 'STOPPED' | 'TRANSITIONING' | 'NO_MEDIA_PRESENT' | string;

/**
 * Plays a queue on one renderer. Tidepool owns the queue, so the phone or browser that started
 * it can sleep: the server polls the speaker, hands it the next song (gapless with
 * SetNextAVTransportURI where supported), scrobbles, and pushes state to the person's apps.
 */
export class UpnpSession {
  active = true;
  queue: string[] = [];
  index = 0;
  state: CastState['state'] = 'loading';
  position = 0;
  duration = 0;
  volume: number | null = null;
  error: string | null = null;
  base: string;
  /** Tidepool switched the receiver on for this session (null: couldn't tell). */
  wokeIt: boolean | null = null;

  private songs = new Map<string, CastSong>();
  private currentUri: string | null = null;
  private nextUri: string | null = null;
  private nextIndex: number | null = null;
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private wasPlaying = false;
  private lastPos = 0;
  private userStopped = false;
  private stoppedAt = 0;
  private polls = 0;
  private scrobbled = false;
  private nowPlayingSent = false;
  private loadToken = 0;
  private lastSig = '';

  constructor(
    private ctx: Ctx,
    private svc: CastService,
    public device: DeviceRow,
    public user: UserRow,
    private creds: NdCreds,
    base: string,
  ) {
    this.base = base;
  }

  snapshot(): CastState {
    return {
      deviceId: this.device.id,
      deviceName: this.device.name,
      state: this.state,
      queue: this.queue,
      index: this.index,
      songId: this.queue[this.index] ?? null,
      position: Math.round(this.position * 10) / 10,
      duration: this.duration,
      volume: this.volume,
      error: this.error,
      at: Date.now(),
    };
  }

  private emit(force = false): void {
    const sig = `${this.state}|${this.index}|${this.queue.length}|${Math.round(this.position)}|${this.volume}|${this.error}`;
    if (!force && sig === this.lastSig) return;
    this.lastSig = sig;
    this.svc.emit(this);
  }

  private av(action: string, args: Record<string, string | number> = {}) {
    return soap(this.device.av_transport, AVT, action, { InstanceID: 0, ...args });
  }

  private rc(action: string, args: Record<string, string | number> = {}) {
    if (!this.device.rendering_control) throw new UpnpError('This speaker has no volume control.');
    return soap(this.device.rendering_control, RC, action, { InstanceID: 0, Channel: 'Master', ...args });
  }

  private async songFor(id: string): Promise<CastSong> {
    const hit = this.songs.get(id);
    if (hit) return hit;
    const s = await this.svc.song(this.creds, id);
    this.songs.set(id, s);
    if (this.songs.size > 300) this.songs.delete(this.songs.keys().next().value!);
    return s;
  }

  private async media(index: number): Promise<{ uri: string; meta: string; duration: number }> {
    const id = this.queue[index]!;
    return this.svc.mediaFor(await this.songFor(id), id, this.device, this.base, this.svc.key(this.user));
  }

  async start(queue: string[], index: number, position: number): Promise<void> {
    this.queue = queue;
    this.active = true;
    this.error = null;
    if (this.device.rendering_control && this.volume === null) {
      try {
        this.volume = Number((await this.rc('GetVolume')).CurrentVolume ?? NaN);
        if (!Number.isFinite(this.volume)) this.volume = null;
      } catch {
        this.volume = null;
      }
    }
    await this.load(index, position);
  }

  /** Put song `index` on the speaker and start it (retrying while a receiver wakes from standby). */
  private async load(index: number, position = 0): Promise<void> {
    const token = ++this.loadToken;
    this.index = index;
    this.state = 'loading';
    this.position = position;
    this.nextUri = null;
    this.nextIndex = null;
    this.userStopped = false;
    this.scrobbled = false;
    this.nowPlayingSent = false;
    this.wasPlaying = false;
    this.lastPos = 0;
    this.emit(true);
    try {
      const { uri, meta, duration } = await this.media(index);
      if (token !== this.loadToken) return;
      this.duration = duration;
      this.currentUri = uri;
      // Some renderers refuse a new URI while playing; stopping first is harmless for the rest.
      await this.av('Stop').catch(() => {});
      await this.av('SetAVTransportURI', { CurrentURI: uri, CurrentURIMetaData: meta });
      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 8; attempt++) {
        if (token !== this.loadToken) return;
        try {
          await this.av('Play', { Speed: 1 });
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          // 701 "transition not available" / 715: still waking up. Denon needs 10–20 s from standby.
          await sleep(2500);
        }
      }
      if (lastErr) throw lastErr;
      if (position > 2) {
        await sleep(800);
        await this.av('Seek', { Unit: 'REL_TIME', Target: hms(position) }).catch(() => {});
      }
      this.state = 'playing';
      this.error = null;
    } catch (err) {
      if (token !== this.loadToken) return;
      this.state = 'error';
      this.error = err instanceof UpnpError ? err.message : `Couldn’t play on ${this.device.name}: ${(err as Error).message}`;
      this.ctx.log.warn({ device: this.device.name, err: (err as Error).message }, 'cast: load failed');
    }
    this.emit(true);
    this.schedule(400);
  }

  private schedule(ms?: number): void {
    if (!this.active) return;
    if (this.timer) clearTimeout(this.timer);
    const wait = ms ?? (this.state === 'playing' || this.state === 'loading' ? 1000 : 3000);
    this.timer = setTimeout(() => void this.poll(), wait);
    this.timer.unref?.();
  }

  private async poll(): Promise<void> {
    if (!this.active || this.busy) return this.schedule();
    this.busy = true;
    try {
      const [ti, pi] = await Promise.all([this.av('GetTransportInfo'), this.av('GetPositionInfo')]);
      const t: Transport = ti.CurrentTransportState ?? '';
      const trackUri = pi.TrackURI ?? '';
      const rel = parseHms(pi.RelTime);
      const dur = parseHms(pi.TrackDuration);
      if (this.polls++ % 5 === 0 && this.device.rendering_control) {
        const raw = (await this.rc('GetVolume').catch(() => ({ CurrentVolume: '' }))).CurrentVolume;
        const v = raw === '' || raw === undefined ? NaN : Number(raw);
        if (Number.isFinite(v)) this.volume = v;
      }

      // The speaker moved on by itself to the song we gave it as "next" (gapless).
      if (this.nextUri && trackUri && sameUri(trackUri, this.nextUri) && this.nextIndex !== null) {
        this.index = this.nextIndex;
        this.currentUri = this.nextUri;
        this.nextUri = null;
        this.nextIndex = null;
        this.scrobbled = false;
        this.nowPlayingSent = false;
        this.lastPos = 0;
        this.duration = this.songs.get(this.queue[this.index]!)?.duration ?? dur;
      } else if (trackUri && this.currentUri && !sameUri(trackUri, this.currentUri) && t === 'PLAYING' && this.state !== 'loading') {
        // Another app (or the receiver's own input) took over.
        this.end('taken');
        return;
      }

      if (t === 'PLAYING') {
        this.state = 'playing';
        this.wasPlaying = true;
        this.position = rel;
        if (dur) this.duration = dur;
        this.lastPos = rel;
        this.scrobble();
        await this.prepareNext();
      } else if (t === 'PAUSED_PLAYBACK') {
        this.state = 'paused';
        this.position = rel || this.position;
      } else if (t === 'TRANSITIONING') {
        if (this.state !== 'paused') this.state = 'loading';
      } else if (t === 'STOPPED' || t === 'NO_MEDIA_PRESENT') {
        const nearEnd = this.duration > 0 && this.lastPos >= this.duration - 6;
        if (this.wasPlaying && !this.userStopped && this.state !== 'loading' && nearEnd) {
          this.busy = false;
          return void (await this.advance(true));
        }
        if (this.state !== 'loading' && this.state !== 'error') {
          if (this.state !== 'stopped') this.stoppedAt = Date.now();
          this.state = 'stopped';
          this.position = 0;
        }
        // Nobody restarted it: let it go after ten minutes.
        if (this.state === 'stopped' && Date.now() - this.stoppedAt > 10 * 60_000) {
          this.end('idle');
          return;
        }
      }
      this.emit();
    } catch (err) {
      if (this.state !== 'error') {
        this.error = `Lost touch with ${this.device.name}.`;
        this.ctx.log.debug({ err: (err as Error).message }, 'cast: poll failed');
      }
    } finally {
      this.busy = false;
    }
    this.schedule();
  }

  private following(): number | null {
    const n = this.index + 1;
    return n < this.queue.length ? n : null;
  }

  /** Hand the speaker the next song once this one is playing, so it can go on gaplessly by itself. */
  private async prepareNext(): Promise<void> {
    if (!this.device.can_next || this.nextUri) return;
    const n = this.following();
    // Once the song is under way; a later queue change simply replaces it.
    if (n === null || this.position < 3) return;
    try {
      const { uri, meta } = await this.media(n);
      await this.av('SetNextAVTransportURI', { NextURI: uri, NextURIMetaData: meta });
      this.nextUri = uri;
      this.nextIndex = n;
    } catch {
      // Not every renderer that lists it really supports it; fall back to starting songs ourselves.
      this.device = { ...this.device, can_next: 0 };
    }
  }

  private async advance(auto: boolean): Promise<void> {
    const n = this.following();
    if (n === null) {
      this.state = 'ended';
      this.position = 0;
      this.emit(true);
      this.stoppedAt = Date.now();
      if (auto) this.schedule(3000);
      return;
    }
    await this.load(n);
  }

  private scrobble(): void {
    const id = this.queue[this.index];
    if (!id) return;
    const prefs = this.ctx.users.prefs(this.user);
    if (!prefs.scrobble) return;
    if (!this.nowPlayingSent) {
      this.nowPlayingSent = true;
      void this.ctx.navidrome.call(this.creds, 'scrobble', { id, submission: 'false' }).catch(() => {});
    }
    if (!this.scrobbled && this.duration > 30 && (this.position >= this.duration / 2 || this.position >= 240)) {
      this.scrobbled = true;
      void this.ctx.navidrome.call(this.creds, 'scrobble', { id, submission: 'true', time: Date.now() }).catch(() => {});
    }
  }

  setQueue(queue: string[], index: number): void {
    if (!queue.length) return;
    const i = Math.max(0, Math.min(index, queue.length - 1));
    const current = this.queue[this.index];
    this.queue = queue;
    if (queue[i] === current && this.state !== 'ended') {
      this.index = i;
      // The song after this one may have changed.
      if (this.nextIndex !== null && (this.nextIndex !== i + 1 || queue[i + 1] !== this.songIdOf(this.nextUri))) {
        this.nextUri = null;
        this.nextIndex = null;
      }
      this.emit(true);
    } else {
      void this.load(i);
    }
  }

  private songIdOf(uri: string | null): string | null {
    const m = uri ? /\/api\/cast\/s\/[^/]+\/([^/]+)\//.exec(uri) : null;
    return m ? decodeURIComponent(m[1]!) : null;
  }

  async control(action: string, value?: number): Promise<void> {
    switch (action) {
      case 'play':
        if (this.state === 'ended' || this.state === 'error' || (this.state === 'stopped' && this.position === 0)) return this.load(this.index, 0);
        this.userStopped = false;
        await this.av('Play', { Speed: 1 });
        this.state = 'playing';
        break;
      case 'pause':
        await this.av('Pause').catch(async () => {
          await this.av('Stop');
          this.userStopped = true;
        });
        this.state = 'paused';
        break;
      case 'stop':
        this.userStopped = true;
        await this.av('Stop').catch(() => {});
        this.end('stopped');
        return;
      case 'seek':
        if (value === undefined) return;
        await this.av('Seek', { Unit: 'REL_TIME', Target: hms(value) });
        this.position = value;
        this.lastPos = value;
        break;
      case 'next':
        await this.advance(false);
        return;
      case 'prev':
        if (this.position > 4 || this.index === 0) {
          await this.av('Seek', { Unit: 'REL_TIME', Target: hms(0) }).catch(() => this.load(this.index));
          this.position = 0;
        } else await this.load(this.index - 1);
        return;
      case 'index':
        if (value === undefined || value < 0 || value >= this.queue.length) return;
        await this.load(value);
        return;
      case 'volume': {
        if (value === undefined) return;
        const v = Math.round(Math.max(0, Math.min(100, value)));
        await this.rc('SetVolume', { DesiredVolume: v });
        this.volume = v;
        break;
      }
      default:
        throw badRequest('Unknown action.');
    }
    this.emit(true);
    this.schedule(500);
  }

  /** Let go of the speaker. After a stop (or ten idle minutes) a receiver can go to standby. */
  end(reason: string, emit = true, standby = reason === 'stopped' || reason === 'idle'): void {
    if (!this.active) return;
    this.active = false;
    this.loadToken++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.state = 'stopped';
    this.ctx.log.debug({ device: this.device.name, reason }, 'cast: session ended');
    if (emit) this.svc.emit(this);
    if (standby) void this.svc.afterStop(this.device.id, this.wokeIt).catch(() => {});
  }
}

/** Renderers sometimes echo URIs with different escaping. */
function sameUri(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return decodeURIComponent(a).replace(/&amp;/g, '&') === decodeURIComponent(b).replace(/&amp;/g, '&');
  } catch {
    return false;
  }
}
