import { isIP } from 'node:net';

/** Parse an IPv4/IPv6 address into a BigInt plus family. IPv4-mapped IPv6 collapses to IPv4. */
export function parseIp(ip: string): { family: 4 | 6; value: bigint } | null {
  let addr = ip.trim();
  if (addr.startsWith('[') && addr.endsWith(']')) addr = addr.slice(1, -1);
  const zone = addr.indexOf('%');
  if (zone >= 0) addr = addr.slice(0, zone);
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(addr);
  if (mapped) addr = mapped[1]!;
  const fam = isIP(addr);
  if (fam === 4) {
    const parts = addr.split('.').map((p) => Number(p));
    if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return null;
    return { family: 4, value: BigInt(((parts[0]! << 24) >>> 0) + (parts[1]! << 16) + (parts[2]! << 8) + parts[3]!) };
  }
  if (fam === 6) {
    let [head, tail] = addr.split('::') as [string, string | undefined];
    const headParts = head ? head.split(':') : [];
    let tailParts = tail !== undefined && tail !== '' ? tail.split(':') : [];
    // Embedded IPv4 at the end (e.g. ::ffff:1.2.3.4 handled above, but 64:ff9b::1.2.3.4 is legal)
    const last = (tailParts.length ? tailParts : headParts).at(-1);
    if (last && last.includes('.')) {
      const v4 = parseIp(last);
      if (!v4) return null;
      const hi = Number((v4.value >> 16n) & 0xffffn).toString(16);
      const lo = Number(v4.value & 0xffffn).toString(16);
      if (tailParts.length) tailParts = [...tailParts.slice(0, -1), hi, lo];
      else headParts.splice(headParts.length - 1, 1, hi, lo);
    }
    const missing = 8 - headParts.length - tailParts.length;
    if (tail === undefined && missing !== 0) return null;
    const full = [...headParts, ...Array(Math.max(0, missing)).fill('0'), ...tailParts];
    if (full.length !== 8) return null;
    let value = 0n;
    for (const h of full) {
      const n = Number.parseInt(h || '0', 16);
      if (!Number.isFinite(n) || n < 0 || n > 0xffff) return null;
      value = (value << 16n) + BigInt(n);
    }
    return { family: 6, value };
  }
  return null;
}

export interface Cidr {
  family: 4 | 6;
  base: bigint;
  mask: bigint;
  source: string;
}

export function parseCidr(cidr: string): Cidr | null {
  const [addr, bitsRaw] = cidr.trim().split('/');
  if (!addr) return null;
  const ip = parseIp(addr);
  if (!ip) return null;
  const width = ip.family === 4 ? 32 : 128;
  const bits = bitsRaw === undefined ? width : Number(bitsRaw);
  if (!Number.isInteger(bits) || bits < 0 || bits > width) return null;
  const all = (1n << BigInt(width)) - 1n;
  const mask = bits === 0 ? 0n : (all << BigInt(width - bits)) & all;
  return { family: ip.family, base: ip.value & mask, mask, source: cidr.trim() };
}

export function parseCidrList(input: string | string[]): Cidr[] {
  const items = Array.isArray(input) ? input : input.split(/[\s,]+/);
  return items.map((c) => parseCidr(c)).filter((c): c is Cidr => c !== null);
}

export function ipInCidrs(ip: string | undefined | null, cidrs: Cidr[]): boolean {
  if (!ip) return false;
  const parsed = parseIp(ip);
  if (!parsed) return false;
  return cidrs.some((c) => c.family === parsed.family && (parsed.value & c.mask) === c.base);
}
