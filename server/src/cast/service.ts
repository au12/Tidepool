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
import { AVT, RC, UpnpError, candidateLocations, describe, didl, hms, parseHms, plays, soap, ssdpSearch, type RendererInfo } from './upnp.js';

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
    let host = '';
    try {
      host = new URL(r.location).hostname;
    } catch {
      /* keep empty */
    }
    return {
      id: r.id,
      name: r.name,
      kind: 'upnp',
      manufacturer: r.manufacturer,
      model: r.model,
      host,
      format: r.format,
      canNext: !!r.can_next,
      hasVolume: !!r.rendering_control,
      busy: live ? { username: live.user.username, mine: live.user.id === user?.id } : null,
    };
  }

  list(user?: UserRow): CastDevice[] {
    return this.ctx.db.all<DeviceRow>('SELECT * FROM cast_devices ORDER BY name COLLATE NOCASE').map((r) => this.toDevice(r, user));
  }

  /** Look for speakers: multicast where the network allows it, plus any addresses given. */
  async discover(hosts: string[] = []): Promise<CastDiscovery> {
    const locations = new Set(await ssdpSearch(3000));
    const multicast = locations.size > 0;
    for (const h of hosts) for (const l of await this.probeHost(h)) locations.add(l);
    const known = new Set(this.ctx.db.all<{ location: string; udn: string }>('SELECT location, udn FROM cast_devices').flatMap((r) => [r.location, r.udn]));
    const found: CastDiscovery['found'] = [];
    const seen = new Set<string>();
    await Promise.all(
      [...locations].map(async (loc) => {
        try {
          const info = await describe(loc);
          if (seen.has(info.udn)) return;
          seen.add(info.udn);
          found.push({ location: loc, name: info.name, model: info.model, manufacturer: info.manufacturer, host: new URL(loc).hostname, added: known.has(loc) || known.has(info.udn) });
        } catch {
          /* not a renderer */
        }
      }),
    );
    found.sort((a, b) => a.name.localeCompare(b.name));
    return { found, multicast };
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
    if (existing) {
      this.ctx.db.run(
        'UPDATE cast_devices SET location = ?, av_transport = ?, rendering_control = ?, can_next = ?, sinks = ?, manufacturer = ?, model = ? WHERE id = ?',
        info.location,
        info.avTransport,
        info.renderingControl,
        info.canNext ? 1 : 0,
        JSON.stringify(info.sinks),
        info.manufacturer,
        info.model,
        existing.id,
      );
      return this.toDevice(this.row(existing.id));
    }
    const id = uuid();
    this.ctx.db.run(
      `INSERT INTO cast_devices (id, udn, name, location, manufacturer, model, av_transport, rendering_control, can_next, sinks, format, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'auto', ?)`,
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
    );
    return this.toDevice(this.row(id));
  }

  update(id: string, patch: { name?: string; format?: DeviceRow['format'] }): CastDevice {
    const r = this.row(id);
    this.ctx.db.run('UPDATE cast_devices SET name = ?, format = ? WHERE id = ?', (patch.name ?? r.name).slice(0, 80), patch.format ?? r.format, id);
    return this.toDevice(this.row(id));
  }

  remove(id: string): void {
    this.row(id);
    this.sessions.get(id)?.end('removed');
    this.sessions.delete(id);
    this.ctx.db.run('DELETE FROM cast_devices WHERE id = ?', id);
  }

  /* -------------------------------------------------------------- media URLs */

  key(user: UserRow): string {
    return makeCastKey(user.id);
  }

  /**
   * The address speakers use to reach Tidepool. The admin setting wins; otherwise a local
   * interface on the speaker's own subnet (host or br0 networking), then the address the
   * person is using if it is a private one, then the public URL.
   */
  baseUrl(opts: { speakerHost?: string; requestOrigin?: string } = {}): string {
    const set = this.ctx.settings.get('castBaseUrl').replace(/\/+$/, '');
    if (set) return set;
    if (opts.speakerHost) {
      const ip = parseIp(opts.speakerHost);
      if (ip?.family === 4) {
        const prefix = opts.speakerHost.split('.').slice(0, 3).join('.') + '.';
        for (const list of Object.values(networkInterfaces())) {
          for (const n of list ?? []) {
            if (n.family === 'IPv4' && !n.internal && n.address.startsWith(prefix)) return `http://${n.address}:${this.ctx.cfg.port}`;
          }
        }
      }
    }
    if (opts.requestOrigin) {
      try {
        const u = new URL(opts.requestOrigin);
        const ip = parseIp(u.hostname);
        if (ip && isPrivate(u.hostname)) return u.origin;
      } catch {
        /* ignore */
      }
    }
    const pub = this.ctx.settings.get('publicUrl').replace(/\/+$/, '');
    if (pub) return pub;
    return opts.requestOrigin ?? `http://localhost:${this.ctx.cfg.port}`;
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
    const s = old?.active && old.user.id === user.id ? old : new UpnpSession(this.ctx, this, r, user, creds, base);
    this.sessions.set(id, s);
    s.base = base;
    await s.start(body.queue.slice(0, 2000), Math.max(0, Math.min(body.index, body.queue.length - 1)), body.position ?? 0);
    return s.snapshot();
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
    for (const s of this.sessions.values()) s.end('shutdown', false);
    this.sessions.clear();
  }

  /** Song details for DIDL metadata and format choice. */
  async song(creds: NdCreds, id: string): Promise<CastSong> {
    const r = await this.ctx.navidrome.call<{ song?: CastSong & { artists?: { name: string }[]; displayAlbumArtist?: string } }>(creds, 'getSong', { id });
    if (!r.song) throw new UpnpError('Song not found.');
    return { ...r.song, albumArtist: r.song.displayAlbumArtist ?? r.song.albumArtist };
  }

  /** How to send a song to this speaker. */
  modeFor(device: DeviceRow, song: CastSong): { mode: 'original' | 'mp3'; mime: string } {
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
    const song = await this.songFor(id);
    const key = this.svc.key(this.user);
    const { mode, mime } = this.svc.modeFor(this.device, song);
    const uri = this.svc.songUrl(this.base, key, id, mode, song.suffix);
    const meta = didl({
      id: `tidepool-${id}`,
      title: song.title,
      artist: song.artist,
      album: song.album,
      albumArtist: song.albumArtist,
      track: song.track,
      genre: song.genre,
      year: song.year,
      art: song.coverArt ? this.svc.artUrl(this.base, key, song.coverArt) : null,
      url: uri,
      mime,
      duration: song.duration,
      size: mode === 'original' ? song.size : undefined,
      bitrate: mode === 'original' ? song.bitRate : 320,
      sampleRate: mode === 'original' ? song.samplingRate : undefined,
      channels: song.channelCount,
      seekable: mode === 'original',
    });
    return { uri, meta, duration: song.duration ?? 0 };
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

  end(reason: string, emit = true): void {
    if (!this.active) return;
    this.active = false;
    this.loadToken++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.state = 'stopped';
    this.ctx.log.debug({ device: this.device.name, reason }, 'cast: session ended');
    if (emit) this.svc.emit(this);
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
