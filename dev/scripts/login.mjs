// Sign in to a Tidepool running against the dev mock and print a bearer token.
//   node dev/scripts/login.mjs [user] [password]   (admins enroll TOTP on the fly)
import * as OTPAuth from 'otpauth';

const BASE = process.env.TIDEPOOL_URL || 'http://localhost:8433';
const H = { 'content-type': 'application/json', 'x-tidepool-client': 'native', origin: BASE };

export async function login(username = 'adam', password = 'tidepool') {
  const post = async (path, body) => {
    const r = await fetch(BASE + path, { method: 'POST', headers: H, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(`${path}: ${r.status} ${JSON.stringify(j)}`);
    return j;
  };
  let r = await post('/api/auth/login', { username, password });
  if (r.status === 'enroll') {
    const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(r.secret) });
    r = await post('/api/auth/enroll', { token: r.enrollToken, code: totp.generate() });
  }
  if (r.status === 'mfa') throw new Error('This user already has 2FA; reset dev/data to sign in again.');
  return r.token;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(await login(process.argv[2], process.argv[3]));
}
