import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { Layers, Library, LogOut, Search, Settings, ShieldCheck, Waves } from 'lucide-react';
import type { Me } from '@tidepool/shared';
import { Logo, LogoMark } from './Logo';
import { FullPlayer, MiniPlayer } from './Player';
import { Sheet } from './ui';
import { usePlayer } from '../state/player';
import { useToasts } from '../state/toast';
import { post } from '../lib/api';
import { queryClient } from '../lib/hooks';

const NAV = [
  { to: '/', label: 'Today', icon: Waves, end: true },
  { to: '/discover', label: 'Discover', icon: Layers, end: false },
  { to: '/search', label: 'Search', icon: Search, end: false },
  { to: '/library', label: 'Library', icon: Library, end: false },
];

function Avatar({ me, size = 36 }: { me: Me; size?: number }) {
  const letter = (me.name || me.username).slice(0, 1).toUpperCase();
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center rounded-full bg-surface-2 font-display font-[720] text-glass ring-1 ring-line-strong" style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {letter}
      {me.pendingApprovals > 0 && <span className="absolute -top-0.5 -right-0.5 h-3 w-3 rounded-full bg-coral ring-2 ring-bg" />}
    </span>
  );
}

function AccountSheet({ me, open, onClose }: { me: Me; open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const go = (to: string) => {
    onClose();
    navigate(to);
  };
  const signOut = async () => {
    await post('/api/auth/logout').catch(() => {});
    usePlayer.getState().stop();
    queryClient.clear();
    window.location.assign('/');
  };
  return (
    <Sheet open={open} onClose={onClose} title={me.name}>
      <p className="-mt-2 mb-4 text-sm text-ink-2">Signed in with Navidrome as {me.username}</p>
      <div className="grid gap-1">
        {me.isAdmin && (
          <button type="button" onClick={() => go('/admin')} className="flex h-12 items-center gap-3 rounded-2xl px-3 font-semibold hover:bg-surface-2">
            <ShieldCheck className="h-5 w-5 text-glass" />
            Admin
            {me.pendingApprovals > 0 && <span className="ml-auto rounded-full bg-coral px-2 text-sm leading-6 text-coral-ink numeric">{me.pendingApprovals} waiting</span>}
          </button>
        )}
        <button type="button" onClick={() => go('/settings')} className="flex h-12 items-center gap-3 rounded-2xl px-3 font-semibold hover:bg-surface-2">
          <Settings className="h-5 w-5" />
          Settings
        </button>
        <button type="button" onClick={signOut} className="flex h-12 items-center gap-3 rounded-2xl px-3 font-semibold text-coral hover:bg-surface-2">
          <LogOut className="h-5 w-5" />
          Sign out
        </button>
      </div>
    </Sheet>
  );
}

function Toasts() {
  const toasts = useToasts((s) => s.toasts);
  const dismiss = useToasts((s) => s.dismiss);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[70] flex flex-col items-center gap-2 px-3 pt-[max(env(safe-area-inset-top),0.75rem)] lg:items-end lg:pr-6">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: -16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 500, damping: 34 }}
            className="pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-2xl bg-surface-2/95 px-3 py-2.5 shadow-[0_16px_40px_-16px_rgba(0,0,0,0.7)] ring-1 ring-line-strong backdrop-blur"
            role="status"
          >
            {t.image ? (
              <img src={`/img/${encodeURIComponent(t.image)}/80`} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
            ) : (
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${t.kind === 'error' ? 'bg-coral' : t.kind === 'love' ? 'bg-coral' : t.kind === 'success' ? 'bg-glass' : 'bg-ink-2'}`} />
            )}
            <span className="min-w-0 flex-1 text-[0.95rem] font-semibold leading-snug text-ink">{t.message}</span>
            {t.action &&
              (t.action.href ? (
                <a href={t.action.href} target="_blank" rel="noopener noreferrer" className="shrink-0 rounded-full bg-glass px-3 py-1 text-sm font-bold text-glass-ink">
                  {t.action.label}
                </a>
              ) : (
                <button type="button" onClick={t.action.onClick} className="shrink-0 rounded-full bg-glass px-3 py-1 text-sm font-bold text-glass-ink">
                  {t.action.label}
                </button>
              ))}
            <button type="button" onClick={() => dismiss(t.id)} className="sr-only">
              Dismiss
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

/** Phone: top bar + floating player + tab bar. Desktop: left rail + docked player. */
export function Shell({ me, children }: { me: Me; children: ReactNode }) {
  const [account, setAccount] = useState(false);
  const hasPlayer = usePlayer((s) => !!s.current);
  const location = useLocation();
  const immersive = location.pathname.startsWith('/discover');

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15.5rem_1fr]">
      {/* Desktop rail */}
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line px-4 py-6 lg:flex">
        <Link to="/" className="px-2">
          <Logo />
        </Link>
        <nav className="mt-8 grid gap-1" aria-label="Main">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                `flex h-11 items-center gap-3 rounded-2xl px-3 font-semibold transition ${isActive ? 'bg-surface text-ink' : 'text-ink-2 hover:bg-surface/50 hover:text-ink'}`
              }
            >
              <n.icon className="h-5 w-5" />
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto">
          <button type="button" onClick={() => setAccount(true)} className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-surface/60">
            <Avatar me={me} />
            <span className="min-w-0">
              <span className="block truncate font-semibold">{me.name}</span>
              <span className="block truncate text-sm text-ink-2">{me.pendingApprovals > 0 ? `${me.pendingApprovals} waiting for you` : 'Account & settings'}</span>
            </span>
          </button>
        </div>
      </aside>

      <div className="min-w-0">
        {/* Phone top bar */}
        {!immersive && (
          <header className="safe-top sticky top-0 z-30 flex items-center justify-between bg-[var(--tab)] px-4 pb-2 backdrop-blur-xl lg:hidden">
            <Link to="/" aria-label="Tidepool home" className="flex items-center gap-2">
              <LogoMark size={30} />
              <span className="font-display text-xl font-[720] tracking-[-0.03em]">Tidepool</span>
            </Link>
            <button type="button" onClick={() => setAccount(true)} aria-label="Account">
              <Avatar me={me} size={34} />
            </button>
          </header>
        )}

        <main className={`mx-auto w-full max-w-[74rem] px-4 sm:px-8 ${immersive ? '' : 'pt-2 lg:pt-8'} ${hasPlayer ? 'pb-44 lg:pb-28' : 'pb-28 lg:pb-12'}`}>{children}</main>
      </div>

      {/* Player + tabs */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 lg:left-[15.5rem]">
        <MiniPlayer />
        <nav
          aria-label="Main"
          className="pointer-events-auto mt-2 grid grid-cols-4 border-t border-line bg-[var(--tab)] px-2 pt-1.5 pb-[max(env(safe-area-inset-bottom),0.5rem)] backdrop-blur-xl lg:hidden"
        >
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `flex flex-col items-center gap-0.5 py-1 text-[0.72rem] font-semibold ${isActive ? 'text-glass' : 'text-ink-3'}`}>
              {({ isActive }) => (
                <>
                  <n.icon className="h-6 w-6" strokeWidth={isActive ? 2.4 : 2} />
                  {n.label}
                </>
              )}
            </NavLink>
          ))}
        </nav>
      </div>

      <FullPlayer />
      <Toasts />
      <AccountSheet me={me} open={account} onClose={() => setAccount(false)} />
    </div>
  );
}

export function PageTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mt-4 mb-6 flex items-end justify-between gap-4 lg:mt-0">
      <h1 className="text-[2.25rem] font-[760] leading-none sm:text-[2.75rem]">{children}</h1>
      {action}
    </div>
  );
}
