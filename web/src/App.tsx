import { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router';
import type { Me } from '@tidepool/shared';
import { Shell } from './components/Shell';
import { LogoMark } from './components/Logo';
import { Login } from './pages/Login';
import { Today } from './pages/Today';
import { Discover } from './pages/Discover';
import { Search } from './pages/Search';
import { Album } from './pages/Album';
import { Artist } from './pages/Artist';
import { Mix, Playlist } from './pages/Playlist';
import { Browse } from './pages/Browse';
import { Spinner } from './components/ui';

// Less-visited screens load on demand so the first paint on a phone stays light.
const Library = lazy(() => import('./pages/Library').then((m) => ({ default: m.Library })));
const ImportPage = lazy(() => import('./pages/Library').then((m) => ({ default: m.ImportPage })));
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));
const Admin = lazy(() => import('./pages/Admin').then((m) => ({ default: m.Admin })));
import { NotFound, Share } from './pages/Share';
import { queryClient, useMe } from './lib/hooks';
import { setCsrf, setUnauthorizedHandler } from './lib/api';
import { connectEvents } from './lib/events';

function useTheme(me: Me | null | undefined) {
  useEffect(() => {
    const pref = me?.prefs.theme ?? 'system';
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      const theme = pref === 'system' ? (mq.matches ? 'light' : 'dark') : pref;
      document.documentElement.dataset.theme = theme;
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#EEF6F3' : '#06222B');
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [me?.prefs.theme]);
  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', !!me?.prefs.reduceMotion);
  }, [me?.prefs.reduceMotion]);
}

function Splash() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <LogoMark size={64} className="animate-pulse" />
    </div>
  );
}

function Authed({ me }: { me: Me }) {
  useEffect(() => connectEvents(), []);
  return (
    <Shell me={me}>
      <Suspense fallback={<div className="flex justify-center py-24"><Spinner /></div>}>
      <Routes>
        <Route path="/" element={<Today me={me} />} />
        <Route path="/discover" element={<Discover me={me} />} />
        <Route path="/search" element={<Search />} />
        <Route path="/album/:id" element={<Album me={me} />} />
        <Route path="/artist/:id" element={<Artist />} />
        <Route path="/playlist/:id" element={<Playlist />} />
        <Route path="/mix/:id" element={<Mix />} />
        <Route path="/browse/:path" element={<Browse />} />
        <Route path="/library" element={<Library me={me} />} />
        <Route path="/library/import/:id" element={<ImportPage />} />
        <Route path="/settings" element={<Settings me={me} />} />
        <Route path="/admin" element={<Admin me={me} />} />
        <Route path="/share" element={<Share />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
    </Shell>
  );
}

export function App() {
  const me = useMe();
  useTheme(me.data);
  useEffect(() => {
    setUnauthorizedHandler(() => queryClient.setQueryData(['me'], null));
  }, []);
  useEffect(() => {
    setCsrf(me.data?.csrf ?? null);
  }, [me.data?.csrf]);

  return (
    <BrowserRouter>
      {me.isLoading ? <Splash /> : me.data ? <Authed me={me.data} /> : <Login />}
    </BrowserRouter>
  );
}
