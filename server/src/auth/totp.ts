import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';
import { randomBytes } from 'node:crypto';
import { sha256 } from '../lib/crypto.js';

const PERIOD = 30;

export function newSecret(): string {
  return new OTPAuth.Secret({ size: 20 }).base32;
}

function totp(secretB32: string, label: string): OTPAuth.TOTP {
  return new OTPAuth.TOTP({
    issuer: 'Tidepool',
    label,
    algorithm: 'SHA1',
    digits: 6,
    period: PERIOD,
    secret: OTPAuth.Secret.fromBase32(secretB32),
  });
}

export function otpauthUrl(secretB32: string, username: string): string {
  return totp(secretB32, username).toString();
}

export async function qrSvg(url: string): Promise<string> {
  return QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#08111f', light: '#ffffff' } });
}

/**
 * Verify a 6-digit code (±1 step for clock drift). Returns the time step on success so the
 * caller can refuse a replay of the same code.
 */
export function verifyTotp(secretB32: string, code: string, lastStep: number): { ok: true; step: number } | { ok: false } {
  const clean = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return { ok: false };
  const delta = totp(secretB32, 'x').validate({ token: clean, window: 1 });
  if (delta === null) return { ok: false };
  const step = Math.floor(Date.now() / 1000 / PERIOD) + delta;
  if (step <= lastStep) return { ok: false };
  return { ok: true, step };
}

/** Ten single-use recovery codes, e.g. "k3f9-2x7q". Only hashes are stored. */
export function newRecoveryCodes(): { codes: string[]; hashes: string[] } {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const codes: string[] = [];
  for (let i = 0; i < 10; i++) {
    const bytes = randomBytes(8);
    let s = '';
    for (const b of bytes) s += alphabet[b % alphabet.length];
    codes.push(`${s.slice(0, 4)}-${s.slice(4, 8)}`);
  }
  return { codes, hashes: codes.map((c) => sha256(c)) };
}

export function consumeRecoveryCode(hashes: string[], code: string): string[] | null {
  const norm = code.trim().toLowerCase().replace(/\s+/g, '');
  const withDash = norm.includes('-') ? norm : `${norm.slice(0, 4)}-${norm.slice(4)}`;
  const h = sha256(withDash);
  const idx = hashes.indexOf(h);
  if (idx < 0) return null;
  return hashes.filter((_, i) => i !== idx);
}
