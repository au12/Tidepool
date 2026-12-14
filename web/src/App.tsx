import { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import type { Me, ThemeName } from '@tidepool/shared';
import { Shell } from './components/Shell';
import { LogoMark } from './components/Logo';
import { Login } from './pages/Login';
import { Home } from './pages/Home';
import { Today } from './pages/Today';
import { Discover } from './pages/Discover';
import { Search } from './pages/Search';
import { Album } from './pages/Album';
import { Artist } from './pages/Artist';
import { Mix, Playlist } from './pages/Playlist';
import { Browse } from './pages/Browse';
import { Albums, Artists, Favorites, Genre, Genres, LibraryIndex, Playlists, Songs } from './pages/LibraryPages';
import { NdAlbumPage, NdArtistPage, NdPlaylistPage } from './pages/LibraryDetail';
import { SmartPlaylistEditor } from './pages/SmartPlaylist';
import { Spinner } from './components/ui';
import { NotFound, Share } from './pages/Share';
import { queryClient, useMe } from './lib/hooks';
import { setCsrf, setUnauthorizedHandler } from './lib/api';
import { connectEvents } from './lib/events';
import { restoreQueueFromServer, setPlaybackPrefs } from './state/player';

// Less-visited screens load on demand so the first paint on a phone stays light.
const Downloads = lazy(() => import('./pages/Library').then((m) => ({ default: m.Library })));
const ImportPage = lazy(() => import('./pages/Library').then((m) => ({ default: m.ImportPage })));
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));
const Admin = lazy(() => import('./pages/Admin').then((m) => ({ default: m.Admin })));
const RadioPage = lazy(() => import('./pages/Radio').then((m) => ({ default: m.RadioPage })));
const FamilyPage = lazy(() => import('./pages/Family').then((m) => ({ default: m.FamilyPage })));
const FamilyPlaylistPage = lazy(() => import('./pages/Family').then((m) => ({ default: m.FamilyPlaylistPage })));
const LibraryTools = lazy(() => import('./pages/LibraryTools').then((m) => ({ default: m.LibraryTools })));

/** Resolve "system" to a theme: Samurai when the device is dark, Steel when it is light. */
export function resolveTheme(pref: Me['prefs']['theme'] | undefined, prefersLight: boolean): ThemeName {
  if (!pref || pref === 'system') return prefersLight ? 'steel' : 'samurai';
  return pref;
}

function useTheme(me: Me | null | undefined) {
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      const theme = resolveTheme(me?.prefs.theme, mq.matches);
      const root = document.documentElement;
      root.dataset.theme = theme;
      root.dataset.scheme = theme === 'steel' ? 'light' : 'dark';
      const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg || '#0a1744');
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [me?.prefs.theme]);
  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', !!me?.prefs.reduceMotion);
  }, [me?.prefs.reduceMotion]);
  useEffect(() => {
    if (me) setPlaybackPrefs(me.prefs);
  }, [me]);
}

function Splash() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <LogoMark size={64} className="animate-pulse" />
    </div>
  );
}

/** Old links (notifications, bookmarks) pointed at /library?tab=… for what is now Downloads. */
function LibraryRoute() {
  const { search } = useLocation();
  if (new URLSearchParams(search).has('tab')) return <Navigate to={`/downloads${search}`} replace />;
  return <LibraryIndex />;
}

function Authed({ me }: { me: Me }) {
  useEffect(() => connectEvents(), []);
  useEffect(() => {
    void restoreQueueFromServer();
  }, []);
  return (
    <Shell me={me}>
      <Suspense fallback={<div className="flex justify-center py-24"><Spinner /></div>}>
        <Routes>
          <Route path="/" element={<Home me={me} />} />
          <Route path="/today" element={<Today me={me} />} />
          <Route path="/discover" element={<Discover me={me} />} />
          <Route path="/search" element={<Search />} />
          <Route path="/album/:id" element={<Album me={me} />} />
          <Route path="/artist/:id" element={<Artist />} />
          <Route path="/playlist/:id" element={<Playlist />} />
          <Route path="/mix/:id" element={<Mix />} />
          <Route path="/browse/:path" element={<Browse />} />
          <Route path="/library" element={<LibraryRoute />} />
          <Route path="/library/albums" element={<Albums />} />
          <Route path="/library/album/:id" element={<NdAlbumPage />} />
          <Route path="/library/artists" element={<Artists />} />
          <Route path="/library/artist/:id" element={<NdArtistPage />} />
          <Route path="/library/songs" element={<Songs />} />
          <Route path="/library/genres" element={<Genres />} />
          <Route path="/library/genre/:name" element={<Genre />} />
          <Route path="/library/favorites" element={<Favorites />} />
          <Route path="/library/playlists" element={<Playlists />} />
          <Route path="/library/playlist/:id" element={<NdPlaylistPage />} />
          <Route path="/library/smart/:id" element={<SmartPlaylistEditor />} />
          <Route path="/downloads" element={<Downloads me={me} />} />
          <Route path="/library/import/:id" element={<ImportPage />} />
          <Route path="/downloads/import/:id" element={<ImportPage />} />
          <Route path="/settings" element={<Settings me={me} />} />
          <Route path="/admin" element={<Admin me={me} />} />
          <Route path="/admin/library" element={<LibraryTools me={me} />} />
          <Route path="/radio" element={<RadioPage />} />
          <Route path="/family" element={<FamilyPage me={me} />} />
          <Route path="/family/playlist/:id" element={<FamilyPlaylistPage me={me} />} />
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

  return <BrowserRouter>{me.isLoading ? <Splash /> : me.data ? <Authed me={me.data} /> : <Login />}</BrowserRouter>;
}
