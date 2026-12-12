import type { MouseEvent } from 'react';
import { ArrowDown, Check, Clock, RotateCcw } from 'lucide-react';
import type { LibraryStatus, RequestKind, RequestRef } from '@tidepool/shared';
import { useCreateRequest } from '../lib/hooks';
import { useLiveRequest } from '../state/live';

interface Props {
  kind: RequestKind;
  id: string;
  lib?: LibraryStatus;
  req?: RequestRef | null;
  variant?: 'pill' | 'icon';
  label?: string;
  className?: string;
  source?: 'manual' | 'deck' | 'digest';
}

type View =
  | { state: 'have' }
  | { state: 'get'; partial: boolean }
  | { state: 'waiting' }
  | { state: 'queued' }
  | { state: 'downloading'; pct: number }
  | { state: 'finishing' }
  | { state: 'ready' }
  | { state: 'failed' };

function view(lib: LibraryStatus | undefined, req: RequestRef | null | undefined): View {
  if (req) {
    switch (req.status) {
      case 'pending_approval':
        return { state: 'waiting' };
      case 'queued':
        return { state: 'queued' };
      case 'downloading':
        return { state: 'downloading', pct: req.progress?.total ? Math.round((req.progress.current / req.progress.total) * 100) : 8 };
      case 'processing':
      case 'importing':
        return { state: 'finishing' };
      case 'available':
        return { state: 'ready' };
      case 'failed':
        return { state: 'failed' };
      default:
        break;
    }
  }
  if (lib?.state === 'full') return { state: 'have' };
  return { state: 'get', partial: lib?.state === 'partial' };
}

function Wave() {
  return (
    <svg className="tide__wave" viewBox="0 0 120 8" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 8V4c10 0 10-4 20-4s10 4 20 4 10-4 20-4 10 4 20 4 10-4 20-4 10 4 20 4v4Z" fill="currentColor" />
    </svg>
  );
}

/**
 * The download button. While a download runs, water rises inside it — the Tidepool tide.
 */
export function GetButton({ kind, id, lib, req, variant = 'pill', label, className = '', source = 'manual' }: Props) {
  const live = useLiveRequest(kind, id);
  const create = useCreateRequest();
  // A finished live request wins; otherwise prefer whichever is newer (live updates beat page data).
  const effectiveReq = live ?? req ?? null;
  const v = view(lib, effectiveReq);
  const busy = create.isPending;

  const onClick = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (v.state === 'get' || v.state === 'failed') create.mutate({ kind, id, source });
  };

  const level =
    v.state === 'downloading' ? `${Math.max(10, v.pct)}%` : v.state === 'queued' ? '10%' : v.state === 'finishing' || v.state === 'ready' ? '100%' : '0%';
  const showTide = ['queued', 'downloading', 'finishing'].includes(v.state);

  const text =
    v.state === 'have'
      ? 'In your library'
      : v.state === 'waiting'
        ? 'Waiting for an OK'
        : v.state === 'queued'
          ? 'On its way'
          : v.state === 'downloading'
            ? `Getting it… ${v.pct}%`
            : v.state === 'finishing'
              ? 'Almost there'
              : v.state === 'ready'
                ? 'Ready to play'
                : v.state === 'failed'
                  ? 'Try again'
                  : (label ?? (v.partial ? 'Get the rest' : kind === 'album' ? 'Get album' : kind === 'playlist' ? 'Get playlist' : kind === 'artist' ? 'Get everything' : 'Get'));

  const interactive = v.state === 'get' || v.state === 'failed';
  const tone =
    v.state === 'get'
      ? v.partial
        ? 'bg-sand text-sand-ink'
        : 'bg-glass text-glass-ink'
      : v.state === 'failed'
        ? 'bg-coral text-coral-ink'
        : v.state === 'have' || v.state === 'ready'
          ? 'bg-transparent text-glass ring-1 ring-inset ring-glass/50'
          : v.state === 'waiting'
            ? 'bg-transparent text-sand ring-1 ring-inset ring-sand/50'
            : 'bg-surface-2 text-ink ring-1 ring-inset ring-line-strong';

  const Icon =
    v.state === 'have' || v.state === 'ready' ? Check : v.state === 'waiting' ? Clock : v.state === 'failed' ? RotateCcw : ArrowDown;

  if (variant === 'icon') {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={!interactive || busy}
        aria-label={text}
        title={text}
        className={`relative inline-flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full transition-transform active:scale-90 ${
          v.state === 'get' ? (v.partial ? 'text-sand ring-1 ring-inset ring-sand/40' : 'text-glass ring-1 ring-inset ring-glass/40') : ''
        } ${v.state === 'have' || v.state === 'ready' ? 'text-glass' : ''} ${v.state === 'waiting' ? 'text-sand' : ''} ${
          v.state === 'failed' ? 'text-coral ring-1 ring-inset ring-coral/50' : ''
        } ${showTide ? 'text-ink ring-1 ring-inset ring-line-strong' : ''} ${className}`}
      >
        {showTide && (
          <span className="tide" style={{ ['--level' as string]: level }}>
            <span className="tide__water">
              <Wave />
            </span>
          </span>
        )}
        <Icon className={`relative h-[18px] w-[18px] ${busy ? 'animate-pulse' : ''}`} strokeWidth={2.4} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!interactive || busy}
      className={`relative inline-flex h-12 min-w-[9.5rem] items-center justify-center gap-2 overflow-hidden rounded-full px-6 text-[0.98rem] font-semibold transition-transform active:scale-[0.97] disabled:cursor-default ${tone} ${className}`}
    >
      {showTide && (
        <span className="tide" style={{ ['--level' as string]: level }}>
          <span className="tide__water">
            <Wave />
          </span>
        </span>
      )}
      <Icon className={`relative h-[18px] w-[18px] ${busy ? 'animate-pulse' : ''}`} strokeWidth={2.4} />
      <span className="relative numeric">{text}</span>
    </button>
  );
}
