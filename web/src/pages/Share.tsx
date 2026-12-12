import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { ResolveResult } from '@tidepool/shared';
import { LogoMark } from '../components/Logo';
import { Button, Empty } from '../components/ui';
import { errorMessage, post } from '../lib/api';
import { routeFor } from './Search';

/** Target for the share sheet (Android share_target, iOS Shortcut): /share?url=…&text=… */
export function Share() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const input = [params.get('url'), params.get('text'), params.get('title')].filter(Boolean).join(' ').trim();

  useEffect(() => {
    if (!input) return;
    let cancelled = false;
    post<ResolveResult>('/api/resolve', { url: input })
      .then((r) => !cancelled && navigate(routeFor(r), { replace: true }))
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [input, navigate]);

  if (!input) return <Empty title="Nothing was shared">Share a song link from another app to find it here.</Empty>;
  if (error)
    return (
      <Empty title="Couldn’t find that" action={<Link to={`/search?q=${encodeURIComponent(params.get('title') ?? '')}`}><Button variant="primary">Search instead</Button></Link>}>
        {error}
      </Empty>
    );
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center text-center">
      <LogoMark size={64} className="animate-pulse" />
      <p className="mt-4 text-lg font-semibold">Looking for that on Tidal…</p>
    </div>
  );
}

export function NotFound() {
  return (
    <Empty title="That page washed away" action={<Link to="/"><Button variant="primary">Back to Today</Button></Link>}>
      The link might be old, or the page moved.
    </Empty>
  );
}
