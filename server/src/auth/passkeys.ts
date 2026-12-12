import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import type { PasskeyInfo } from '@tidepool/shared';
import type { Ctx } from '../context.js';
import { isoIn, nowIso } from '../db/index.js';
import { randomToken } from '../lib/crypto.js';
import { badRequest, unauthorized } from '../lib/errors.js';
import type { UserRow } from '../security/sessions.js';

interface PasskeyRow {
  id: string;
  user_id: string;
  public_key: Uint8Array;
  counter: number;
  transports: string | null;
  device_type: string | null;
  backed_up: number;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export class Passkeys {
  constructor(private ctx: Ctx) {}

  /** RP id + origin come from PUBLIC_URL; passkeys need HTTPS (or localhost). */
  rp(): { id: string; origin: string } {
    const pub = this.ctx.settings.get('publicUrl');
    if (!pub) throw badRequest('Passkeys need PUBLIC_URL to be set (Admin → Settings).');
    const u = new URL(pub);
    if (u.protocol !== 'https:' && u.hostname !== 'localhost') throw badRequest('Passkeys need an https:// PUBLIC_URL.');
    return { id: u.hostname, origin: u.origin };
  }

  get available(): boolean {
    try {
      this.rp();
      return true;
    } catch {
      return false;
    }
  }

  list(userId: string): PasskeyInfo[] {
    return this.ctx.db
      .all<PasskeyRow>('SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at', userId)
      .map((p) => ({ id: p.id, name: p.name, createdAt: p.created_at, lastUsedAt: p.last_used_at, backedUp: !!p.backed_up }));
  }

  private storeChallenge(challenge: string, type: 'reg' | 'auth', userId: string | null): string {
    const id = randomToken(18);
    this.ctx.db.run('INSERT INTO webauthn_challenges (id, user_id, challenge, type, expires_at) VALUES (?, ?, ?, ?, ?)', id, userId, challenge, type, isoIn(5 * 60_000));
    return id;
  }

  private takeChallenge(id: string, type: 'reg' | 'auth'): { challenge: string; user_id: string | null } {
    const row = this.ctx.db.get<{ challenge: string; user_id: string | null; type: string; expires_at: string }>(
      'SELECT challenge, user_id, type, expires_at FROM webauthn_challenges WHERE id = ?',
      id,
    );
    this.ctx.db.run('DELETE FROM webauthn_challenges WHERE id = ?', id);
    if (!row || row.type !== type || Date.parse(row.expires_at) < Date.now()) throw badRequest('That passkey prompt expired. Try again.');
    return row;
  }

  async registrationOptions(user: UserRow) {
    const rp = this.rp();
    const existing = this.ctx.db.all<PasskeyRow>('SELECT id, transports FROM passkeys WHERE user_id = ?', user.id);
    const options = await generateRegistrationOptions({
      rpName: 'Tidepool',
      rpID: rp.id,
      userName: user.username,
      userDisplayName: user.name,
      userID: new TextEncoder().encode(user.id),
      attestationType: 'none',
      excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports ? JSON.parse(p.transports) : undefined })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    return { challengeId: this.storeChallenge(options.challenge, 'reg', user.id), options };
  }

  async register(user: UserRow, challengeId: string, response: RegistrationResponseJSON, name: string): Promise<PasskeyInfo> {
    const rp = this.rp();
    const ch = this.takeChallenge(challengeId, 'reg');
    if (ch.user_id !== user.id) throw badRequest('That passkey prompt belongs to someone else.');
    const v = await verifyRegistrationResponse({
      response,
      expectedChallenge: ch.challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.id,
      requireUserVerification: true,
    });
    if (!v.verified) throw badRequest('Passkey could not be verified.');
    const { credential, credentialDeviceType, credentialBackedUp } = v.registrationInfo;
    const label = name.trim().slice(0, 60) || 'Passkey';
    this.ctx.db.run(
      `INSERT INTO passkeys (id, user_id, public_key, counter, transports, device_type, backed_up, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      credential.id,
      user.id,
      credential.publicKey,
      credential.counter,
      JSON.stringify(credential.transports ?? []),
      credentialDeviceType,
      credentialBackedUp,
      label,
      nowIso(),
    );
    return this.list(user.id).find((p) => p.id === credential.id)!;
  }

  async authenticationOptions() {
    const rp = this.rp();
    const options = await generateAuthenticationOptions({ rpID: rp.id, userVerification: 'required' });
    return { challengeId: this.storeChallenge(options.challenge, 'auth', null), options };
  }

  async authenticate(challengeId: string, response: AuthenticationResponseJSON): Promise<UserRow> {
    const rp = this.rp();
    const ch = this.takeChallenge(challengeId, 'auth');
    const pk = this.ctx.db.get<PasskeyRow>('SELECT * FROM passkeys WHERE id = ?', response.id);
    if (!pk) throw unauthorized('That passkey isn’t registered here.');
    const v = await verifyAuthenticationResponse({
      response,
      expectedChallenge: ch.challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.id,
      requireUserVerification: true,
      credential: {
        id: pk.id,
        publicKey: new Uint8Array(pk.public_key),
        counter: pk.counter,
        transports: pk.transports ? JSON.parse(pk.transports) : undefined,
      },
    });
    if (!v.verified) throw unauthorized('Passkey sign-in failed.');
    this.ctx.db.run(
      'UPDATE passkeys SET counter = ?, last_used_at = ?, backed_up = ? WHERE id = ?',
      v.authenticationInfo.newCounter,
      nowIso(),
      v.authenticationInfo.credentialBackedUp,
      pk.id,
    );
    const user = this.ctx.users.get(pk.user_id);
    if (!user) throw unauthorized();
    return user;
  }

  rename(userId: string, id: string, name: string): void {
    this.ctx.db.run('UPDATE passkeys SET name = ? WHERE id = ? AND user_id = ?', name.trim().slice(0, 60) || 'Passkey', id, userId);
  }

  remove(userId: string, id: string): boolean {
    return this.ctx.db.run('DELETE FROM passkeys WHERE id = ? AND user_id = ?', id, userId).changes > 0;
  }
}
