import { create } from 'zustand';
import type { DownloadRequest, RequestKind, RequestRef } from '@tidepool/shared';

/**
 * Live view of requests, fed by the SSE stream and by our own POSTs, so every "Get"
 * button on screen tracks its download without refetching pages.
 */
interface LiveState {
  byKey: Record<string, RequestRef & { listenUrl?: string | null }>;
  upsert: (r: DownloadRequest) => void;
  get: (kind: RequestKind, id: string) => (RequestRef & { listenUrl?: string | null }) | undefined;
}

export const useLive = create<LiveState>((set, get) => ({
  byKey: {},
  upsert: (r) =>
    set({
      byKey: {
        ...get().byKey,
        [`${r.kind}:${r.tidalId}`]: { id: r.id, status: r.status, progress: r.progress ?? null, listenUrl: r.listenUrl },
      },
    }),
  get: (kind, id) => get().byKey[`${kind}:${id}`],
}));

export function useLiveRequest(kind: RequestKind, id: string) {
  return useLive((s) => s.byKey[`${kind}:${id}`]);
}
