import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BlendMix, FamilyMember, FamilyPlaylist, FamilyPlaylistDetail, NowPlayingEntry } from '@tidepool/shared';
import { del, get, patch, post } from './api';

export const useFamilyPlaylists = () => useQuery({ queryKey: ['family', 'playlists'], queryFn: () => get<FamilyPlaylist[]>('/api/household/playlists') });

export const useFamilyPlaylist = (id: string | undefined) =>
  useQuery({ queryKey: ['family', 'playlist', id], queryFn: () => get<FamilyPlaylistDetail>(`/api/household/playlists/${encodeURIComponent(id!)}`), enabled: !!id });

export const useFamilyPeople = () => useQuery({ queryKey: ['family', 'people'], queryFn: () => get<{ sharing: boolean; others: FamilyMember[] }>('/api/household/people') });

export const useNowPlaying = (enabled: boolean) =>
  useQuery({ queryKey: ['family', 'now'], queryFn: () => get<NowPlayingEntry[]>('/api/household/now'), enabled, refetchInterval: 30_000 });

export const fetchBlend = (withIds: string[]) => get<BlendMix>(`/api/household/blend${withIds.length ? `?with=${withIds.map(encodeURIComponent).join(',')}` : ''}`);

export function useFamilyActions() {
  const qc = useQueryClient();
  const refresh = (id?: string) => {
    void qc.invalidateQueries({ queryKey: ['song-playlists'] });
    void qc.invalidateQueries({ queryKey: ['family', 'playlists'] });
    if (id) void qc.invalidateQueries({ queryKey: ['family', 'playlist', id] });
  };
  return {
    create: useMutation({
      mutationFn: (b: { name: string; songIds?: string[] }) => post<FamilyPlaylist>('/api/household/playlists', b),
      onSuccess: () => refresh(),
    }),
    add: useMutation({
      mutationFn: (b: { id: string; songIds: string[] }) => post<{ added: number }>(`/api/household/playlists/${encodeURIComponent(b.id)}/songs`, { songIds: b.songIds }),
      onSuccess: (_, b) => refresh(b.id),
    }),
    remove: useMutation({
      mutationFn: (b: { id: string; songId: string }) => del(`/api/household/playlists/${encodeURIComponent(b.id)}/songs/${encodeURIComponent(b.songId)}`),
      onSuccess: (_, b) => refresh(b.id),
    }),
    reorder: useMutation({
      mutationFn: (b: { id: string; songIds: string[] }) => patch(`/api/household/playlists/${encodeURIComponent(b.id)}`, { songIds: b.songIds }),
      onSuccess: (_, b) => refresh(b.id),
    }),
    rename: useMutation({
      mutationFn: (b: { id: string; name: string }) => patch(`/api/household/playlists/${encodeURIComponent(b.id)}`, { name: b.name }),
      onSuccess: (_, b) => refresh(b.id),
    }),
    remove_playlist: useMutation({
      mutationFn: (id: string) => del(`/api/household/playlists/${encodeURIComponent(id)}`),
      onSuccess: () => refresh(),
    }),
  };
}
