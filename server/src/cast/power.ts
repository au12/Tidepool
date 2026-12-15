import net from 'node:net';
import { http } from '../lib/http.js';

/**
 * Turning a receiver on and off. UPnP AV has no power control, so this speaks each maker's own
 * network control: Denon / Marantz (HTTP "goform" commands, telnet as a fallback), Yamaha
 * MusicCast (HTTP JSON), and Onkyo / Pioneer / Integra (eISCP on TCP 60128). Everything is
 * best effort with short timeouts: a speaker without any of these just keeps its own idle timer.
 */

export type PowerKind = 'denon' | 'yamaha' | 'onkyo';

export interface PowerState {
  on: boolean;
  /** The selected input, as the receiver names it ("NET", "server", "2B"...), when it says. */
  input: string | null;
}

export interface PowerTarget {
  host: string;
  kind: PowerKind;
  /** Extra ports to try for HTTP control (the description port, for odd firmware and the dev mock). */
  ports?: number[];
}

export function powerKind(manufacturer: string, model: string): PowerKind | null {
  const m = `${manufacturer} ${model}`.toLowerCase();
  if (/denon|marantz|d&m|sound united/.test(m)) return 'denon';
  if (/yamaha/.test(m)) return 'yamaha';
  if (/onkyo|pioneer|integra/.test(m)) return 'onkyo';
  return null;
}

/** Inputs that mean "the network player" (what Tidepool plays through), per maker. */
export function isNetworkInput(kind: PowerKind, input: string | null): boolean {
  if (!input) return true;
  const i = input.toLowerCase();
  if (kind === 'denon') return /net|heos|online|server|media ?server|usb\/ipod|bluetooth|airplay|spotify|upnp|dlna/.test(i);
  if (kind === 'yamaha') return /server|net_radio|airplay|spotify|mc_link|alexa|deezer|tidal|qobuz|napster|pandora|siriusxm|amazon/.test(i);
  // Onkyo: 2B = NETWORK, 2C = USB, 29 = USB front, 2E = Bluetooth.
  return /^(2b|2c|29|2e|net)/.test(i);
}

const TIMEOUT = 2500;

function hostFor(host: string): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

async function get(url: string): Promise<string | null> {
  try {
    const res = await http(url, { service: 'speaker', timeoutMs: TIMEOUT });
    const text = await res.text();
    return res.ok ? text : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ Denon / Marantz */

const denonPorts = (t: PowerTarget) => [...new Set([8080, 80, ...(t.ports ?? [])])];

async function denonStatus(t: PowerTarget): Promise<PowerState | null> {
  for (const port of denonPorts(t)) {
    const xml = await get(`http://${hostFor(t.host)}:${port}/goform/formMainZone_MainZoneXmlStatusLite.xml`);
    if (!xml) continue;
    const power = /<Power>\s*<value>([^<]*)<\/value>/i.exec(xml)?.[1] ?? /<ZonePower>\s*<value>([^<]*)<\/value>/i.exec(xml)?.[1];
    if (!power) continue;
    const input = /<InputFuncSelect>\s*<value>([^<]*)<\/value>/i.exec(xml)?.[1]?.trim() || null;
    return { on: /^on$/i.test(power.trim()), input };
  }
  const reply = await telnet(t.host, 23, 'PW?\r', /PW(ON|STANDBY)/);
  if (reply) return { on: /PWON/.test(reply), input: (await telnet(t.host, 23, 'SI?\r', /SI\S+/))?.match(/SI(\S+)/)?.[1] ?? null };
  return null;
}

async function denonCommand(t: PowerTarget, cmd: string): Promise<boolean> {
  for (const port of denonPorts(t)) {
    const r = await get(`http://${hostFor(t.host)}:${port}/goform/formiPhoneAppDirect.xml?${cmd}`);
    if (r !== null) return true;
  }
  return (await telnet(t.host, 23, `${cmd}\r`, /./)) !== null;
}

/* ------------------------------------------------------------------ Yamaha MusicCast */

async function yamahaStatus(t: PowerTarget): Promise<PowerState | null> {
  const body = await get(`http://${hostFor(t.host)}/YamahaExtendedControl/v1/main/getStatus`);
  if (!body) return null;
  try {
    const j = JSON.parse(body) as { response_code?: number; power?: string; input?: string };
    if (j.response_code !== 0 || !j.power) return null;
    return { on: j.power === 'on', input: j.input ?? null };
  } catch {
    return null;
  }
}

async function yamahaPower(t: PowerTarget, on: boolean): Promise<boolean> {
  const body = await get(`http://${hostFor(t.host)}/YamahaExtendedControl/v1/main/setPower?power=${on ? 'on' : 'standby'}`);
  return !!body && /"response_code"\s*:\s*0/.test(body);
}

/* ------------------------------------------------------------------ Onkyo / Pioneer / Integra (eISCP) */

export function iscpPacket(command: string): Buffer {
  const data = Buffer.from(`!1${command}\r`, 'ascii');
  const header = Buffer.alloc(16);
  header.write('ISCP', 0, 'ascii');
  header.writeUInt32BE(16, 4);
  header.writeUInt32BE(data.length, 8);
  header.writeUInt8(1, 12);
  return Buffer.concat([header, data]);
}

function iscp(host: string, command: string, want: RegExp | null): Promise<string | null> {
  return new Promise((resolve) => {
    const sock = net.connect({ host, port: 60128 });
    let got = '';
    const finish = (v: string | null) => {
      sock.destroy();
      resolve(v);
    };
    const timer = setTimeout(() => finish(want ? null : 'sent'), TIMEOUT);
    sock.on('connect', () => {
      sock.write(iscpPacket(command));
      if (!want) setTimeout(() => {
        clearTimeout(timer);
        finish('sent');
      }, 300);
    });
    sock.on('data', (buf) => {
      got += buf.toString('latin1');
      const m = want ? want.exec(got) : null;
      if (m) {
        clearTimeout(timer);
        finish(m[0]);
      }
    });
    sock.on('error', () => {
      clearTimeout(timer);
      finish(null);
    });
  });
}

async function onkyoStatus(t: PowerTarget): Promise<PowerState | null> {
  const p = await iscp(t.host, 'PWRQSTN', /PWR(0[01])/);
  if (!p) return null;
  const input = (await iscp(t.host, 'SLIQSTN', /SLI([0-9A-F]{2})/))?.slice(3) ?? null;
  return { on: p.endsWith('01'), input };
}

/* ------------------------------------------------------------------ telnet (Denon fallback) */

function telnet(host: string, port: number, line: string, want: RegExp): Promise<string | null> {
  return new Promise((resolve) => {
    const sock = net.connect({ host, port });
    let got = '';
    const finish = (v: string | null) => {
      sock.destroy();
      resolve(v);
    };
    const timer = setTimeout(() => finish(null), TIMEOUT);
    sock.on('connect', () => sock.write(line));
    sock.on('data', (buf) => {
      got += buf.toString('latin1');
      const m = want.exec(got);
      if (m) {
        clearTimeout(timer);
        finish(m[0]);
      }
    });
    sock.on('error', () => {
      clearTimeout(timer);
      finish(null);
    });
  });
}

/* ------------------------------------------------------------------ public */

export async function readPower(t: PowerTarget): Promise<PowerState | null> {
  switch (t.kind) {
    case 'denon':
      return denonStatus(t);
    case 'yamaha':
      return yamahaStatus(t);
    case 'onkyo':
      return onkyoStatus(t);
  }
}

/** Switch the receiver on, or to standby. True when the receiver took the command. */
export async function setPower(t: PowerTarget, on: boolean): Promise<boolean> {
  switch (t.kind) {
    case 'denon':
      return denonCommand(t, on ? 'PWON' : 'PWSTANDBY');
    case 'yamaha':
      return yamahaPower(t, on);
    case 'onkyo':
      return (await iscp(t.host, on ? 'PWR01' : 'PWR00', null)) !== null;
  }
}
