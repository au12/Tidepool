import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  TidarrInstance,
  AdminSettings,
  AdminStatus,
  AdminUser,
  AlbumDetail,
  ArtistDetail,
  AuditEntry,
  BrowsePage,
  BrowseSection,
  CollectionOverview,
  CreateRequestResult,
  DeckPage,
  DownloadRequest,
  FollowInfo,
  ForYou,
  ImportDetail,
  ImportSummary,
  Me,
  MirrorInfo,
  PlaylistAppendInfo,
  MixDetail,
  PlaylistDetail,
  RequestKind,
  SearchResults,
  SecurityOverview,
  Track,
  UserPrefs,
} from '@tidepool/shared';
import { ApiError, get, patch, post } from './api';
import { useLive } from '../state/live';
import { toast } from '../state/toast';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      retry: (count, err) => !(err instanceof ApiError && err.status > 0 && err.status < 500) && count < 2,
      refetchOnWindowFocus: false,
    },
  },
});

export const useMe = () =>
  useQuery<Me | null>({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await get<Me>('/api/me');
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 5 * 60_000,
    retry: 1,
  });

export const useAuthConfig = () =>
  useQuery({ queryKey: ['auth-config'], queryFn: () => get<{ passkeys: boolean; navidrome: boolean; tidarr: boolean }>('/api/auth/config'), staleTime: Infinity });

export const useForYou = () => useQuery({ queryKey: ['foryou'], queryFn: () => get<ForYou>('/api/foryou'), staleTime: 5 * 60_000 });
export const useSearch = (q: string) =>
  useQuery({ queryKey: ['search', q], queryFn: ({ signal }) => get<SearchResults>(`/api/search?q=${encodeURIComponent(q)}`, signal), enabled: q.trim().length > 0, staleTime: 2 * 60_000 });
export const useAlbum = (id: string) => useQuery({ queryKey: ['album', id], queryFn: () => get<AlbumDetail>(`/api/album/${id}`) });
export const useArtist = (id: string) => useQuery({ queryKey: ['artist', id], queryFn: () => get<ArtistDetail>(`/api/artist/${id}`) });
export const usePlaylist = (id: string) => useQuery({ queryKey: ['playlist', id], queryFn: () => get<PlaylistDetail>(`/api/playlist/${id}`) });
export const useMix = (id: string) => useQuery({ queryKey: ['mix', id], queryFn: () => get<MixDetail>(`/api/mix/${id}`) });
export const useBrowse = (path: string) => useQuery({ queryKey: ['browse', path], queryFn: () => get<BrowsePage>(`/api/browse?path=${encodeURIComponent(path)}`), staleTime: 15 * 60_000 });
export const useBrowseMore = (path: string | null) =>
  useQuery({ queryKey: ['browse-more', path], queryFn: () => get<BrowseSection | null>(`/api/browse/more?path=${encodeURIComponent(path!)}`), enabled: !!path });
export const useRequests = (scope: 'mine' | 'all' = 'mine') =>
  useQuery({ queryKey: ['requests', scope], queryFn: () => get<DownloadRequest[]>(`/api/requests?scope=${scope}`), staleTime: 20_000 });
export const useSaved = () => useQuery({ queryKey: ['saved'], queryFn: () => get<Track[]>('/api/saved') });
export const useFollows = () => useQuery({ queryKey: ['follows'], queryFn: () => get<FollowInfo[]>('/api/follows') });
export const useMirrors = () => useQuery({ queryKey: ['mirrors'], queryFn: () => get<MirrorInfo[]>('/api/mirrors') });
export const useAppends = () => useQuery({ queryKey: ['appends'], queryFn: () => get<PlaylistAppendInfo[]>('/api/appends') });
export const useImports = () => useQuery({ queryKey: ['imports'], queryFn: () => get<ImportSummary[]>('/api/imports') });
export const useImport = (id: string) =>
  useQuery({
    queryKey: ['import', id],
    queryFn: () => get<ImportDetail>(`/api/imports/${id}`),
    refetchInterval: (q) => (q.state.data && ['fetching', 'matching'].includes(q.state.data.status) ? 2500 : false),
  });
export const useCollection = () =>
  useQuery({ queryKey: ['collection'], queryFn: () => get<CollectionOverview>('/api/collection'), refetchInterval: (q) => (q.state.data?.syncing ? 4000 : false) });
export const useSecurity = () => useQuery({ queryKey: ['security'], queryFn: () => get<SecurityOverview>('/api/me/security') });
export const useDeck = (source: string) =>
  useQuery({ queryKey: ['deck', source], queryFn: () => get<DeckPage>(`/api/deck?source=${encodeURIComponent(source)}`), staleTime: 0, gcTime: 0 });

export const useApprovals = (enabled: boolean) =>
  useQuery({ queryKey: ['approvals'], queryFn: () => get<DownloadRequest[]>('/api/admin/approvals'), enabled });
export const useAdminSettings = (enabled: boolean) => useQuery({ queryKey: ['admin-settings'], queryFn: () => get<AdminSettings>('/api/admin/settings'), enabled, retry: false });
export const useAdminStatus = (enabled: boolean) =>
  useQuery({ queryKey: ['admin-status'], queryFn: () => get<AdminStatus>('/api/admin/status'), enabled, retry: false, refetchInterval: 15_000 });
export const useAdminUsers = (enabled: boolean) => useQuery({ queryKey: ['admin-users'], queryFn: () => get<AdminUser[]>('/api/admin/users'), enabled, retry: false });
export const useTidarrInstances = (enabled: boolean) =>
  useQuery({ queryKey: ['admin-tidarr'], queryFn: () => get<TidarrInstance[]>('/api/admin/tidarr'), enabled, retry: false });
export const useAudit = (enabled: boolean) => useQuery({ queryKey: ['audit'], queryFn: () => get<AuditEntry[]>('/api/admin/audit?limit=300'), enabled, retry: false });

/** Refetch anything that shows library badges (after a download lands). */
export function refreshLibraryViews(qc: QueryClient = queryClient): void {
  void qc.invalidateQueries({
    predicate: (q) => ['album', 'artist', 'playlist', 'mix', 'search', 'browse', 'foryou', 'saved', 'collection', 'mirrors', 'appends'].includes(String(q.queryKey[0])),
  });
}

export function useCreateRequest() {
  const qc = useQueryClient();
  const upsert = useLive((s) => s.upsert);
  return useMutation({
    mutationFn: (v: { kind: RequestKind; id: string; source?: 'manual' | 'deck' | 'digest' }) => post<CreateRequestResult>('/api/requests', v),
    onSuccess: (r) => {
      upsert(r.request);
      void qc.invalidateQueries({ queryKey: ['requests'] });
      if (r.request.status === 'pending_approval') toast.info(`Asked for an OK: ${r.request.title}`, { image: r.request.image });
      else if (r.deduped) toast.info(`Already on its way: ${r.request.title}`, { image: r.request.image });
      else toast.success(`On its way: ${r.request.title}`, { image: r.request.image });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        toast.info(err.message);
        refreshLibraryViews(qc);
      } else toast.error(err instanceof Error ? err.message : 'Couldn’t start that download.');
    },
  });
}

export function useUpdatePrefs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: Partial<UserPrefs>) => patch<UserPrefs>('/api/me/prefs', p),
    onSuccess: (prefs) => qc.setQueryData<Me | null>(['me'], (m) => (m ? { ...m, prefs } : m)),
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Couldn’t save that.'),
  });
}

export function useFeedback() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { trackId: string; verdict: 'love' | 'skip' | 'unlove'; source?: string }) => post<{ downloaded: boolean }>('/api/feedback', v),
    onSuccess: (r, v) => {
      if (v.verdict !== 'skip') void qc.invalidateQueries({ queryKey: ['saved'] });
      if (r.downloaded) void qc.invalidateQueries({ queryKey: ['requests'] });
    },
  });
}
