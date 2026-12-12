import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { startAuthentication, browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { Copy, Fingerprint, KeyRound } from 'lucide-react';
import type { LoginResult, Me } from '@tidepool/shared';
import { LogoMark } from '../components/Logo';
import { Button, TextField } from '../components/ui';
import { errorMessage, post, setCsrf, ApiError } from '../lib/api';
import { useAuthConfig } from '../lib/hooks';

type Step = { kind: 'password' } | { kind: 'mfa'; token: string } | { kind: 'enroll'; token: string; secret: string; qrSvg: string } | { kind: 'codes'; codes: string[]; me: Me };

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden px-5 py-12">
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="absolute left-1/2 top-[18%] h-[42rem] w-[42rem] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(134,235,212,0.10),transparent_62%)]" />
      </div>
      <div className="relative w-full max-w-sm">{children}</div>
    </div>
  );
}

export function Login() {
  const qc = useQueryClient();
  const config = useAuthConfig();
  const [step, setStep] = useState<Step>({ kind: 'password' });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const finish = (me: Me) => {
    setCsrf(me.csrf);
    qc.setQueryData(['me'], me);
  };

  const handle = (r: LoginResult & { recoveryCodes?: string[] }) => {
    if (r.status === 'ok') {
      if (r.recoveryCodes?.length) setStep({ kind: 'codes', codes: r.recoveryCodes, me: r.me });
      else finish(r.me);
    } else if (r.status === 'mfa') {
      setCode('');
      setStep({ kind: 'mfa', token: r.mfaToken });
    } else if (r.status === 'enroll') {
      setCode('');
      setStep({ kind: 'enroll', token: r.enrollToken, secret: r.secret, qrSvg: r.qrSvg });
    }
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const signIn = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => handle(await post<LoginResult>('/api/auth/login', { username: username.trim(), password })));
  };

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (step.kind !== 'mfa' && step.kind !== 'enroll') return;
    const url = step.kind === 'mfa' ? '/api/auth/mfa' : '/api/auth/enroll';
    void run(async () => handle(await post<LoginResult & { recoveryCodes?: string[] }>(url, { token: step.token, code: code.trim() })));
  };

  const passkey = () =>
    run(async () => {
      const { challengeId, options } = await post<{ challengeId: string; options: Parameters<typeof startAuthentication>[0]['optionsJSON'] }>('/api/auth/passkey/options');
      let response;
      try {
        response = await startAuthentication({ optionsJSON: options });
      } catch {
        throw new Error('Passkey sign-in was canceled.');
      }
      try {
        handle(await post<LoginResult>('/api/auth/passkey/verify', { challengeId, response }));
      } catch (err) {
        if (err instanceof ApiError && err.code === 'reauth_required') throw new Error(err.message);
        throw err;
      }
    });

  const canPasskey = config.data?.passkeys && browserSupportsWebAuthn();

  if (step.kind === 'codes') {
    return (
      <Frame>
        <h1 className="text-[2rem] font-[760]">Save your recovery codes</h1>
        <p className="mt-3 text-ink-2">If you ever lose your phone, each of these codes gets you in once. Keep them somewhere safe, like your password manager.</p>
        <ol className="mt-6 grid grid-cols-2 gap-2 rounded-3xl bg-surface p-4 numeric">
          {step.codes.map((c) => (
            <li key={c} className="rounded-xl bg-bg px-3 py-2 text-center text-lg font-semibold tracking-wide">
              {c}
            </li>
          ))}
        </ol>
        <Button variant="secondary" className="mt-4 w-full" onClick={() => void navigator.clipboard?.writeText(step.codes.join('\n'))}>
          <Copy className="h-4 w-4" />
          Copy codes
        </Button>
        <Button variant="primary" size="lg" className="mt-3 w-full" onClick={() => finish(step.me)}>
          I’ve saved them
        </Button>
      </Frame>
    );
  }

  return (
    <Frame>
      <div className="mb-10 text-center">
        <LogoMark size={76} className="mx-auto" />
        <h1 className="mt-5 text-[2.75rem] font-[780] tracking-[-0.035em]">Tidepool</h1>
        <p className="mt-1 text-lg text-ink-2">Little discoveries, washed up daily.</p>
      </div>

      {config.data && !config.data.navidrome ? (
        <Setup />
      ) : step.kind === 'password' ? (
        <form onSubmit={signIn} className="grid gap-4" noValidate>
          <TextField label="Navidrome username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} required />
          <TextField label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          {error && (
            <p role="alert" className="rounded-2xl bg-coral/12 px-4 py-3 text-sm font-semibold text-coral">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!username || !password} className="mt-1 w-full">
            Sign in
          </Button>
          {canPasskey && (
            <Button variant="secondary" size="lg" onClick={() => void passkey()} disabled={busy} className="w-full">
              <Fingerprint className="h-5 w-5" />
              Sign in with a passkey
            </Button>
          )}
          <p className="text-center text-sm text-ink-3">Use the same sign-in you use for Navidrome.</p>
        </form>
      ) : (
        <form onSubmit={submitCode} className="grid gap-4" noValidate>
          {step.kind === 'enroll' ? (
            <>
              <div>
                <h2 className="text-2xl font-[720]">Turn on two-step sign-in</h2>
                <p className="mt-2 text-ink-2">Admin accounts need it. Scan this with an authenticator app (Apple Passwords, 1Password, Google Authenticator), then enter the 6-digit code it shows.</p>
              </div>
              <div className="mx-auto rounded-3xl bg-white p-3">
                <img src={`data:image/svg+xml;utf8,${encodeURIComponent(step.qrSvg)}`} alt="QR code for your authenticator app" className="h-48 w-48" />
              </div>
              <p className="text-center text-sm text-ink-2">
                Can’t scan? Enter this key: <span className="font-semibold tracking-wider text-ink numeric break-all">{step.secret.match(/.{1,4}/g)?.join(' ')}</span>
              </p>
            </>
          ) : (
            <div>
              <h2 className="text-2xl font-[720]">{useRecovery ? 'Use a recovery code' : 'Enter your code'}</h2>
              <p className="mt-2 text-ink-2">{useRecovery ? 'Type one of the recovery codes you saved when you set up two-step sign-in.' : 'Open your authenticator app and enter the 6-digit code for Tidepool.'}</p>
            </div>
          )}
          <TextField
            label={useRecovery ? 'Recovery code' : '6-digit code'}
            inputMode={useRecovery ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            autoFocus
            maxLength={useRecovery ? 12 : 6}
            value={code}
            onChange={(e) => setCode(useRecovery ? e.target.value : e.target.value.replace(/\D/g, ''))}
          />
          {error && (
            <p role="alert" className="rounded-2xl bg-coral/12 px-4 py-3 text-sm font-semibold text-coral">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" size="lg" loading={busy} disabled={useRecovery ? code.length < 8 : code.length !== 6} className="w-full">
            {step.kind === 'enroll' ? 'Turn it on' : 'Continue'}
          </Button>
          {step.kind === 'mfa' && (
            <button type="button" onClick={() => setUseRecovery((v) => !v)} className="inline-flex items-center justify-center gap-2 text-sm font-semibold text-ink-2 hover:text-ink">
              <KeyRound className="h-4 w-4" />
              {useRecovery ? 'Use my authenticator instead' : 'Use a recovery code instead'}
            </button>
          )}
          <button type="button" onClick={() => setStep({ kind: 'password' })} className="text-sm text-ink-3 hover:text-ink-2">
            Start over
          </button>
        </form>
      )}
    </Frame>
  );
}

function Setup() {
  const qc = useQueryClient();
  const [url, setUrl] = useState('http://');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post('/api/setup', { navidromeUrl: url.trim() });
      await qc.invalidateQueries({ queryKey: ['auth-config'] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} className="grid gap-4">
      <div>
        <h2 className="text-2xl font-[720]">Connect Navidrome</h2>
        <p className="mt-2 text-ink-2">Tidepool signs people in with their Navidrome accounts. Enter the address Tidepool can reach Navidrome at on your network. This only works from your home network.</p>
      </div>
      <TextField label="Navidrome address" placeholder="http://10.0.10.5:4533" value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" autoCapitalize="none" />
      {error && <p className="rounded-2xl bg-coral/12 px-4 py-3 text-sm font-semibold text-coral">{error}</p>}
      <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">
        Connect
      </Button>
    </form>
  );
}
