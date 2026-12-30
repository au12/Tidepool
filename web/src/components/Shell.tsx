import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { Disc3, Download, Heart, Home, Library, LogOut, Mic2, Music2, Plus, RadioTower, Search, Settings, ShieldCheck, Sparkles, Tags, Users, Wrench } from 'lucide-react';
import type { Me } from '@tidepool/shared';
import { ACTIVE_REQUEST_STATUSES } from '@tidepool/shared';
import { Logo, LogoMark } from './Logo';
import { FullPlayer, MiniPlayer, PlayerBar, SidePanelView } from './Player';
import { ReplaceQueueSheet } from './PlayerExtras';
import { ConnectBanner } from './Connect';
import { Artwork } from './Artwork';
import { Sheet } from './ui';
import { usePlayer } from '../state/player';
import { useToasts } from '../state/toast';
import { post } from '../lib/api';
import { queryClient, useRequests } from '../lib/hooks';
import { useNdPlaylists } from '../lib/subsonic';
import { NewPlaylistButton } from '../pages/LibraryPages';

const TABS = [
  { to: '/', label: 'Home', icon: Home, match: (p: string) => p === '/' },
  { to: '/search', label: 'Search', icon: Search, match: (p: string) => p.startsWith('/search') },
  { to: '/library', label: 'Library', icon: Library, match: (p: string) => p.startsWith('/library') || p.startsWith('/downloads') },
  { to: '/today', label: 'Discover', icon: Sparkles, match: (p: string) => p.startsWith('/today') || p.startsWith('/discover') },
];

const LIBRARY = [
  { to: '/library/albums', label: 'Albums', icon: Disc3 },
  { to: '/library/artists', label: 'Artists', icon: Mic2 },
  { to: '/library/songs', label: 'Songs', icon: Music2 },
  { to: '/library/genres', label: 'Genres', icon: Tags },
  { to: '/library/favorites', label: 'Favorites', icon: Heart },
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
        {me.isAdmin && (
          <button type="button" onClick={() => go('/admin/library')} className="flex h-12 items-center gap-3 rounded-2xl px-3 font-semibold hover:bg-surface-2">
            <Wrench className="h-5 w-5 text-glass" />
            Fix library
          </button>
        )}
        <button type="button" onClick={() => go('/settings')} className="flex h-12 items-center gap-3 rounded-2xl px-3 font-semibold hover:bg-surface-2">
          <Settings className="h-5 w-5" />
          Settings and themes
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
                <button type="button" onClick={() => { dismiss(t.id); t.action?.onClick?.(); }} className="shrink-0 rounded-full bg-glass px-3 py-1 text-sm font-bold text-glass-ink">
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

function RailLink({ to, icon: Icon, label, end, active, badge }: { to: string; icon: typeof Home; label: string; end?: boolean; active?: boolean; badge?: number }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `flex h-10 items-center gap-3 rounded-xl px-3 font-semibold transition ${(active ?? isActive) ? 'bg-surface text-ink' : 'text-ink-2 hover:bg-surface/50 hover:text-ink'}`
      }
    >
      <Icon className="h-[1.2rem] w-[1.2rem] shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {!!badge && <span className="rounded-full bg-glass px-1.5 text-xs leading-5 font-bold text-glass-ink numeric">{badge}</span>}
    </NavLink>
  );
}

function Sidebar({ me, onAccount }: { me: Me; onAccount: () => void }) {
  const { pathname } = useLocation();
  const playlists = useNdPlaylists();
  const requests = useRequests();
  const active = (requests.data ?? []).filter((r) => ACTIVE_REQUEST_STATUSES.includes(r.status)).length;
  return (
    <aside className="sticky top-0 hidden h-[calc(100dvh-5.5rem)] flex-col border-r border-line bg-side lg:flex">
      <Link to="/" className="px-6 pt-5 pb-4">
        <Logo />
      </Link>
      <div className="thin-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        <nav aria-label="Main" className="grid gap-0.5">
          <RailLink to="/" icon={Home} label="Home" end />
          <RailLink to="/search" icon={Search} label="Search" />
          <RailLink to="/today" icon={Sparkles} label="Discover" active={pathname.startsWith('/today') || pathname.startsWith('/discover')} />
          <RailLink to="/family" icon={Users} label="Family" />
          <RailLink to="/radio" icon={RadioTower} label="Radio" />
        </nav>
        <p className="mt-6 mb-1.5 px-3 text-xs font-bold tracking-[0.08em] text-ink-3 uppercase">Library</p>
        <nav aria-label="Library" className="grid gap-0.5">
          {LIBRARY.map((l) => (
            <RailLink key={l.to} {...l} />
          ))}
          <RailLink to="/downloads" icon={Download} label="Downloads" badge={active} />
        </nav>
        <div className="mt-6 mb-1.5 flex items-center justify-between pr-1 pl-3">
          <Link to="/library/playlists" className="text-xs font-bold tracking-[0.08em] text-ink-3 uppercase hover:text-ink">
            Playlists
          </Link>
          <NewPlaylistButton compact />
        </div>
        <nav aria-label="Playlists" className="grid gap-0.5">
          {(playlists.data ?? []).map((p) => (
            <NavLink
              key={p.id}
              to={`/library/playlist/${p.id}`}
              className={({ isActive }) => `flex h-11 items-center gap-2.5 rounded-xl px-2 text-[0.95rem] font-semibold transition ${isActive ? 'bg-surface text-ink' : 'text-ink-2 hover:bg-surface/50 hover:text-ink'}`}
            >
              <Artwork image={p.coverArt ? `nd:${p.coverArt}` : null} size={64} className="h-8 w-8 shrink-0 rounded-md" />
              <span className="min-w-0 truncate">{p.name}</span>
            </NavLink>
          ))}
          {playlists.data && !playlists.data.length && (
            <Link to="/library/playlists" className="flex h-10 items-center gap-2 px-3 text-sm text-ink-3 hover:text-ink">
              <Plus className="h-4 w-4" />
              Make your first playlist
            </Link>
          )}
        </nav>
      </div>
      <button type="button" onClick={onAccount} className="mx-3 mb-3 flex items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-surface/60">
        <Avatar me={me} />
        <span className="min-w-0">
          <span className="block truncate font-semibold">{me.name}</span>
          <span className="block truncate text-sm text-ink-2">{me.pendingApprovals > 0 ? `${me.pendingApprovals} waiting for you` : 'Settings and themes'}</span>
        </span>
      </button>
    </aside>
  );
}

/** Space plays/pauses, arrows seek, Shift+arrows skip, M mutes. Ignored while typing. */
function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(el.tagName))) return;
      const p = usePlayer.getState();
      if (!p.current) return;
      if (e.code === 'Space') {
        e.preventDefault();
        p.toggle();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (e.shiftKey) p.next();
        else p.seek(p.position + 10);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey) p.prev();
        else p.seek(p.position - 10);
      } else if (e.key === 'm' || e.key === 'M') p.toggleMute();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Desktop: sidebar, page, queue panel, player bar. Phone: top bar, page, mini player, tab bar. */
export function Shell({ me, children }: { me: Me; children: ReactNode }) {
  const [account, setAccount] = useState(false);
  const hasPlayer = usePlayer((s) => !!s.current);
  const panel = usePlayer((s) => s.panel);
  const location = useLocation();
  const immersive = location.pathname.startsWith('/discover');
  useShortcuts();

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  const showPanel = !!panel && hasPlayer;

  return (
    <div className={`min-h-dvh lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)] ${showPanel ? 'xl:grid-cols-[15.5rem_minmax(0,1fr)_21rem]' : ''}`}>
      <Sidebar me={me} onAccount={() => setAccount(true)} />

      <div className="min-w-0">
        {!immersive && (
          <header className="safe-top sticky top-0 z-30 flex items-center justify-between bg-[var(--tab)] px-4 pb-2 backdrop-blur-xl lg:hidden">
            <Link to="/" aria-label="Tidepool home" className="flex items-center gap-2">
              <LogoMark size={30} />
              <span className="font-display text-xl font-[720] tracking-[-0.03em]">Tidepool</span>
            </Link>
            <button type="button" onClick={() => setAccount(true)} aria-label="Account and settings">
              <Avatar me={me} size={34} />
            </button>
          </header>
        )}
        <main className={`mx-auto w-full max-w-[90rem] px-4 sm:px-8 ${immersive ? '' : 'pt-2 lg:pt-8'} ${hasPlayer ? 'pb-44' : 'pb-28'} lg:pb-32`}>{children}</main>
      </div>

      {showPanel && (
        <aside aria-label="Now playing" className="sticky top-0 hidden h-[calc(100dvh-5.5rem)] border-l border-line bg-side xl:block">
          <SidePanelView />
        </aside>
      )}

      {/* Desktop player bar */}
      <div className="fixed inset-x-0 bottom-0 z-40 hidden lg:block">
        <PlayerBar />
      </div>

      {/* Phone: mini player + tabs */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 lg:hidden">
        <MiniPlayer />
        <nav aria-label="Main" className="pointer-events-auto mt-2 grid grid-cols-4 border-t border-line bg-[var(--tab)] px-2 pt-1.5 pb-[max(env(safe-area-inset-bottom),0.5rem)] backdrop-blur-xl">
          {TABS.map((n) => {
            const on = n.match(location.pathname);
            return (
              <Link key={n.to} to={n.to} aria-current={on ? 'page' : undefined} className={`flex flex-col items-center gap-0.5 py-1 text-[0.72rem] font-semibold ${on ? 'text-glass' : 'text-ink-3'}`}>
                <n.icon className="h-6 w-6" strokeWidth={on ? 2.4 : 2} />
                {n.label}
              </Link>
            );
          })}
        </nav>
      </div>

      <FullPlayer />
      <ReplaceQueueSheet />
      <ConnectBanner />
      <Toasts />
      <AccountSheet me={me} open={account} onClose={() => setAccount(false)} />
    </div>
  );
}

export function PageTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mt-4 mb-6 flex flex-wrap items-end justify-between gap-4 lg:mt-0">
      <h1 className="text-[2.25rem] font-[760] leading-none sm:text-[2.75rem]">{children}</h1>
      {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}
