import dgram from 'node:dgram';
import { http } from '../lib/http.js';
import { child, childText, escapeXml, find, parseXml, type XmlNode } from './xml.js';

/**
 * A UPnP AV / DLNA media-renderer control point: find renderers, read what they can do,
 * and drive AVTransport + RenderingControl over SOAP. Written against the spec and the
 * quirks of Denon/Marantz (HEOS) receivers, which want DIDL-Lite metadata with every URI,
 * reject a Play sent while they wake from standby, and support SetNextAVTransportURI.
 */

export const AVT = 'urn:schemas-upnp-org:service:AVTransport:1';
export const RC = 'urn:schemas-upnp-org:service:RenderingControl:1';
export const CM = 'urn:schemas-upnp-org:service:ConnectionManager:1';
const RENDERER = 'urn:schemas-upnp-org:device:MediaRenderer:1';

export interface RendererInfo {
  location: string;
  udn: string;
  name: string;
  manufacturer: string;
  model: string;
  avTransport: string;
  renderingControl: string | null;
  connectionManager: string | null;
  /** SetNextAVTransportURI is listed in the AVTransport service description. */
  canNext: boolean;
  /** Sink protocolInfo entries (what it says it can play), lower case. */
  sinks: string[];
}

export class UpnpError extends Error {
  constructor(
    message: string,
    public code: number | null = null,
  ) {
    super(message);
  }
}

/* ------------------------------------------------------------------ discovery */

/** Multicast M-SEARCH for media renderers. Needs the container on the LAN (host or br0 network). */
export function ssdpSearch(timeoutMs = 3000, target?: string): Promise<string[]> {
  return new Promise((resolve) => {
    const found = new Set<string>();
    let sock: dgram.Socket;
    try {
      sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    } catch {
      resolve([]);
      return;
    }
    const msg = Buffer.from(
      ['M-SEARCH * HTTP/1.1', `HOST: ${target ?? '239.255.255.250'}:1900`, 'MAN: "ssdp:discover"', 'MX: 2', `ST: ${RENDERER}`, 'USER-AGENT: Tidepool UPnP/1.1', '', ''].join('\r\n'),
    );
    const done = () => {
      try {
        sock.close();
      } catch {
        /* already closed */
      }
      resolve([...found]);
    };
    sock.on('message', (buf) => {
      const m = /^location:\s*(\S+)/im.exec(buf.toString('utf8'));
      if (m?.[1] && /^https?:\/\//i.test(m[1])) found.add(m[1]);
    });
    sock.on('error', done);
    sock.bind(0, () => {
      const send = () => sock.send(msg, 1900, target ?? '239.255.255.250', () => {});
      try {
        send();
        setTimeout(send, 400);
      } catch {
        /* no route */
      }
      setTimeout(done, timeoutMs);
    });
  });
}

/**
 * Unicast M-SEARCH to every address in some /24 networks ("10.0.10."). Multicast doesn't leave a
 * container on Docker's default bridge network, but unicast UDP does (and the answers come back),
 * so this finds receivers without host networking.
 */
export function ssdpSweep(prefixes: string[], timeoutMs = 3000): Promise<string[]> {
  return new Promise((resolve) => {
    const found = new Set<string>();
    let sock: dgram.Socket;
    try {
      sock = dgram.createSocket({ type: 'udp4' });
    } catch {
      resolve([]);
      return;
    }
    const done = () => {
      try {
        sock.close();
      } catch {
        /* already closed */
      }
      resolve([...found]);
    };
    sock.on('message', (buf) => {
      const m = /^location:\s*(\S+)/im.exec(buf.toString('utf8'));
      if (m?.[1] && /^https?:\/\//i.test(m[1])) found.add(m[1]);
    });
    sock.on('error', done);
    sock.bind(0, async () => {
      const targets = prefixes.flatMap((p) => Array.from({ length: 254 }, (_, i) => `${p}${i + 1}`));
      for (let i = 0; i < targets.length; i++) {
        const host = targets[i]!;
        const msg = Buffer.from(
          ['M-SEARCH * HTTP/1.1', `HOST: ${host}:1900`, 'MAN: "ssdp:discover"', 'MX: 1', `ST: ${RENDERER}`, 'USER-AGENT: Tidepool UPnP/1.1', '', ''].join('\r\n'),
        );
        try {
          sock.send(msg, 1900, host, () => {});
        } catch {
          /* no route */
        }
        // Gentle on the network: a few packets per millisecond at most.
        if (i % 32 === 31) await new Promise((r) => setTimeout(r, 15));
      }
      setTimeout(done, timeoutMs);
    });
  });
}

/** Where renderers usually publish their description, for adding one by address ("10.0.10.20" or "10.0.10.20:8080"). */
export function candidateLocations(input: string): string[] {
  const m = /^([^:[\]]+|\[[^\]]+\]):(\d{1,5})$/.exec(input);
  if (m) {
    const hp = `${m[1]}:${m[2]}`;
    return [
      `http://${hp}/upnp/desc/aios_device/aios_device.xml`,
      `http://${hp}/description.xml`,
      `http://${hp}/xml/device_description.xml`,
      `http://${hp}/dmr.xml`,
      `http://${hp}/dmr`,
      `http://${hp}/rootDesc.xml`,
    ];
  }
  const h = input.includes(':') && !input.startsWith('[') ? `[${input}]` : input;
  return [
    `http://${h}:60006/upnp/desc/aios_device/aios_device.xml`, // Denon / Marantz with HEOS
    `http://${h}:8080/description.xml`, // older Denon / Marantz
    `http://${h}:49152/description.xml`,
    `http://${h}:49153/description.xml`,
    `http://${h}:49494/description.xml`,
    `http://${h}:1400/xml/device_description.xml`, // Sonos
    `http://${h}:52323/dmr.xml`, // Sony
    `http://${h}:9197/dmr`, // Samsung
    `http://${h}:8200/rootDesc.xml`,
  ];
}

/* ------------------------------------------------------------------ description */

function resolveUrl(base: string, rel: string): string {
  try {
    return new URL(rel, base).toString();
  } catch {
    return rel;
  }
}

function services(device: XmlNode): XmlNode[] {
  return child(device, 'serviceList')?.children.filter((c) => c.name === 'service') ?? [];
}

function devicesDeep(device: XmlNode): XmlNode[] {
  const out = [device];
  for (const d of child(device, 'deviceList')?.children ?? []) if (d.name === 'device') out.push(...devicesDeep(d));
  return out;
}

function modelOf(name: string, number: string): string {
  const n = name.replace(/^\*+/, '').trim();
  return number && !n.toLowerCase().includes(number.toLowerCase()) ? `${n} ${number}`.trim() : n;
}

export async function describe(location: string, timeoutMs = 5000): Promise<RendererInfo> {
  const res = await http(location, { service: 'speaker', timeoutMs });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new UpnpError(`The speaker answered ${res.status} for its description.`);
  }
  const doc = parseXml(await res.text());
  const root = find(doc, 'root') ?? doc;
  const base = childText(root, 'URLBase') || location;
  const top = child(root, 'device');
  if (!top) throw new UpnpError('That address is not a UPnP device.');
  const all = devicesDeep(top);
  const renderer = all.find((d) => services(d).some((s) => childText(s, 'serviceType').startsWith('urn:schemas-upnp-org:service:AVTransport:')));
  if (!renderer) throw new UpnpError('That device is not a media renderer (it has no AVTransport service).');
  const svc = (prefix: string) => services(renderer).find((s) => childText(s, 'serviceType').startsWith(prefix));
  const avt = svc('urn:schemas-upnp-org:service:AVTransport:')!;
  const rc = svc('urn:schemas-upnp-org:service:RenderingControl:');
  const cm = svc('urn:schemas-upnp-org:service:ConnectionManager:');
  // A receiver's own name (its room) is on the top device; the embedded renderer is often generic.
  const name = childText(renderer, 'friendlyName') || childText(top, 'friendlyName') || 'Speaker';
  const info: RendererInfo = {
    location,
    udn: childText(renderer, 'UDN') || childText(top, 'UDN') || location,
    name: /^(media ?renderer|renderer|dmr)$/i.test(name) ? childText(top, 'friendlyName') || name : name,
    manufacturer: childText(renderer, 'manufacturer') || childText(top, 'manufacturer'),
    model: modelOf(childText(renderer, 'modelName') || childText(top, 'modelName'), childText(top, 'modelNumber')),
    avTransport: resolveUrl(base, childText(avt, 'controlURL')),
    renderingControl: rc ? resolveUrl(base, childText(rc, 'controlURL')) : null,
    connectionManager: cm ? resolveUrl(base, childText(cm, 'controlURL')) : null,
    canNext: false,
    sinks: [],
  };
  const scpd = childText(avt, 'SCPDURL');
  if (scpd) {
    try {
      const r = await http(resolveUrl(base, scpd), { service: 'speaker', timeoutMs: 5000 });
      info.canNext = r.ok && (await r.text()).includes('SetNextAVTransportURI');
    } catch {
      /* assume not */
    }
  }
  if (info.connectionManager) {
    try {
      const r = await soap(info.connectionManager, CM, 'GetProtocolInfo', {});
      info.sinks = (r.Sink ?? '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
    } catch {
      /* unknown: treat as "plays the usual formats" */
    }
  }
  return info;
}

/* ------------------------------------------------------------------ SOAP */

export async function soap(controlUrl: string, service: string, action: string, args: Record<string, string | number>, timeoutMs = 8000): Promise<Record<string, string>> {
  const body =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>' +
    `<u:${action} xmlns:u="${service}">` +
    Object.entries(args)
      .map(([k, v]) => `<${k}>${escapeXml(String(v))}</${k}>`)
      .join('') +
    `</u:${action}></s:Body></s:Envelope>`;
  let res: Response;
  try {
    res = await http(controlUrl, {
      method: 'POST',
      headers: { 'content-type': 'text/xml; charset="utf-8"', soapaction: `"${service}#${action}"` },
      body,
      service: 'speaker',
      timeoutMs,
    });
  } catch (err) {
    throw new UpnpError(`The speaker didn't answer (${(err as Error).message}).`);
  }
  const text = await res.text();
  const doc = parseXml(text);
  if (!res.ok) {
    const code = Number(find(doc, 'errorCode')?.text.trim());
    const desc = find(doc, 'errorDescription')?.text.trim();
    throw new UpnpError(`${action} failed${desc ? `: ${desc}` : ` (${res.status})`}`, Number.isFinite(code) ? code : null);
  }
  const resp = find(doc, `${action}Response`);
  const out: Record<string, string> = {};
  for (const c of resp?.children ?? []) out[c.name] = c.text.trim();
  return out;
}

/* ------------------------------------------------------------------ DIDL-Lite */

export interface DidlItem {
  id: string;
  title: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  track?: number;
  genre?: string;
  year?: number;
  art?: string | null;
  url: string;
  mime: string;
  duration?: number;
  size?: number;
  bitrate?: number;
  sampleRate?: number;
  channels?: number;
  /** Byte-range seeking works (we know the length). */
  seekable: boolean;
}

export function hms(sec: number, millis = false): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = Math.floor(s % 60);
  const base = `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return millis ? `${base}.${String(Math.round((s % 1) * 1000)).padStart(3, '0')}` : base;
}

export function parseHms(v: string | undefined): number {
  if (!v || /NOT_IMPLEMENTED/i.test(v)) return 0;
  const parts = v.split(':').map(Number);
  if (parts.some((p) => !Number.isFinite(p))) return 0;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

export function dlnaFeatures(mime: string, seekable: boolean): string {
  // Only MP3 gets a DLNA profile: an .m4a may be ALAC, and a wrong AAC profile makes Denons refuse it.
  const pn = mime === 'audio/mpeg' ? 'DLNA.ORG_PN=MP3;' : '';
  return `${pn}DLNA.ORG_OP=${seekable ? '01' : '00'};DLNA.ORG_CI=${pn ? '0' : '0'};DLNA.ORG_FLAGS=01700000000000000000000000000000`;
}

export function didl(item: DidlItem): string {
  const attrs = [
    `protocolInfo="http-get:*:${item.mime}:${dlnaFeatures(item.mime, item.seekable)}"`,
    item.duration ? `duration="${hms(item.duration, true)}"` : '',
    item.size ? `size="${item.size}"` : '',
    item.bitrate ? `bitrate="${Math.round((item.bitrate * 1000) / 8)}"` : '',
    item.sampleRate ? `sampleFrequency="${item.sampleRate}"` : '',
    item.channels ? `nrAudioChannels="${item.channels}"` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const e = escapeXml;
  return (
    '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:dlna="urn:schemas-dlna-org:metadata-1-0/">' +
    `<item id="${e(item.id)}" parentID="0" restricted="1">` +
    `<dc:title>${e(item.title)}</dc:title>` +
    (item.artist ? `<dc:creator>${e(item.artist)}</dc:creator><upnp:artist>${e(item.artist)}</upnp:artist>` : '') +
    (item.albumArtist ? `<upnp:artist role="AlbumArtist">${e(item.albumArtist)}</upnp:artist>` : '') +
    (item.album ? `<upnp:album>${e(item.album)}</upnp:album>` : '') +
    (item.genre ? `<upnp:genre>${e(item.genre)}</upnp:genre>` : '') +
    (item.track ? `<upnp:originalTrackNumber>${item.track}</upnp:originalTrackNumber>` : '') +
    (item.year ? `<dc:date>${item.year}-01-01</dc:date>` : '') +
    (item.art ? `<upnp:albumArtURI dlna:profileID="JPEG_TN">${e(item.art)}</upnp:albumArtURI>` : '') +
    '<upnp:class>object.item.audioItem.musicTrack</upnp:class>' +
    `<res ${attrs}>${e(item.url)}</res>` +
    '</item></DIDL-Lite>'
  );
}

const ALIASES: Record<string, string[]> = {
  'audio/flac': ['audio/flac', 'audio/x-flac'],
  'audio/mpeg': ['audio/mpeg', 'audio/mp3', 'audio/x-mpeg'],
  'audio/mp4': ['audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/aac', 'audio/x-aac', 'audio/vnd.dlna.adts'],
  'audio/wav': ['audio/wav', 'audio/x-wav', 'audio/wave'],
  'audio/ogg': ['audio/ogg', 'application/ogg', 'audio/x-ogg'],
};

/** The MIME type as the renderer itself spells it in its sink list (audio/x-flac vs audio/flac). */
export function spelledFor(sinks: string[], mime: string): string {
  const m = mime.toLowerCase();
  const names = ALIASES[m] ?? [m];
  if (sinks.some((s) => (s.split(':')[2] ?? '').trim() === m)) return mime;
  for (const s of sinks) {
    const type = (s.split(':')[2] ?? '').trim();
    if (type !== '*' && names.includes(type)) return type;
  }
  return mime;
}

/** Does the renderer say it plays this MIME type? Unknown sink lists count as yes. */
export function plays(sinks: string[], mime: string): boolean {
  if (!sinks.length) return true;
  const m = mime.toLowerCase();
  const names = ALIASES[m] ?? [m];
  return sinks.some((s) => {
    const parts = s.split(':');
    const type = (parts[2] ?? '').trim();
    return type === '*' || names.includes(type);
  });
}
