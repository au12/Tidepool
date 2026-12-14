import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import path from 'node:path';

let masterKey: Buffer | null = null;

/**
 * Loads the 32-byte master key from SECRET_KEY or /config/secret.key,
 * generating a fresh one on first start. Everything sensitive at rest
 * (Navidrome credentials, TOTP secrets, integration tokens) is sealed with it.
 */
export function initSecretKey(configDir: string): void {
  const fromEnv = process.env.SECRET_KEY?.trim();
  if (fromEnv) {
    masterKey = createHash('sha256').update(fromEnv, 'utf8').digest();
    return;
  }
  const file = path.join(configDir, 'secret.key');
  if (existsSync(file)) {
    const raw = readFileSync(file, 'utf8').trim();
    masterKey = Buffer.from(raw, 'base64');
    if (masterKey.length !== 32) throw new Error('secret.key is corrupt (expected 32 bytes, base64)');
    return;
  }
  masterKey = randomBytes(32);
  writeFileSync(file, masterKey.toString('base64') + '\n', { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* best effort on odd filesystems */
  }
}

/** The master key as base64, for passphrase-locked backups. */
export function exportMasterKey(): string {
  return key().toString('base64');
}

function key(): Buffer {
  if (!masterKey) throw new Error('secret key not initialised');
  return masterKey;
}

/** Derive a purpose-specific subkey so one key never serves two roles. */
export function subkey(purpose: string): Buffer {
  return createHmac('sha256', key()).update(`tidepool:${purpose}`).digest();
}

/** AES-256-GCM seal → "v1.<iv>.<tag>.<ciphertext>" (base64url parts). */
export function seal(plaintext: string, purpose = 'seal'): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', subkey(purpose), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}

export function unseal(sealed: string, purpose = 'seal'): string {
  const [v, ivB, tagB, ctB] = sealed.split('.');
  if (v !== 'v1' || !ivB || !tagB || ctB === undefined) throw new Error('bad sealed value');
  const decipher = createDecipheriv('aes-256-gcm', subkey(purpose), Buffer.from(ivB, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ctB, 'base64url')), decipher.final()]).toString('utf8');
}

export function tryUnseal(sealed: string | null | undefined, purpose = 'seal'): string | null {
  if (!sealed) return null;
  try {
    return unseal(sealed, purpose);
  } catch {
    return null;
  }
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function sha256(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

export function md5(input: string): string {
  return createHash('md5').update(input, 'utf8').digest('hex');
}

export function hmac(purpose: string, data: string): string {
  return createHmac('sha256', subkey(purpose)).update(data).digest('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function uuid(): string {
  return globalThis.crypto.randomUUID();
}
