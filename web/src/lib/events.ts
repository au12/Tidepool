import type { Me, ServerEvent } from '@tidepool/shared';
import { queryClient, refreshLibraryViews } from './hooks';
import { useLive } from '../state/live';
import { toast } from '../state/toast';
import { onCastEvent, reattachCast } from './cast';
import { applyCommand, eventsUrl, onConnectDevices, startConnect } from './connect';

let source: EventSource | null = null;
let refreshTimer: number | null = null;

function scheduleLibraryRefresh(): void {
  if (refreshTimer) return;
  refreshTimer = window.setTimeout(() => {
    refreshTimer = null;
    refreshLibraryViews();
  }, 800);
}

/** Live updates from the server (download progress, approvals, imports…). */
export function connectEvents(): () => void {
  if (source) return () => {};
  source = new EventSource(eventsUrl(), { withCredentials: true });
  void reattachCast();
  const stopConnect = startConnect();
  const seenReady = new Set<string>();
  source.onmessage = (ev) => {
    let e: ServerEvent;
    try {
      e = JSON.parse(ev.data) as ServerEvent;
    } catch {
      return;
    }
    switch (e.type) {
      case 'libop':
        void queryClient.invalidateQueries({ queryKey: ['libtools'] });
        if (e.op.status === 'done' && e.op.auto) scheduleLibraryRefresh();
        break;
      case 'request': {
        useLive.getState().upsert(e.request);
        void queryClient.invalidateQueries({ queryKey: ['requests'] });
        if (e.request.status === 'available' && !seenReady.has(e.request.id)) {
          seenReady.add(e.request.id);
          toast.success(`Ready to play: ${e.request.title}`, {
            image: e.request.image,
            action: e.request.listenUrl ? { label: 'Listen', href: e.request.listenUrl } : undefined,
          });
          scheduleLibraryRefresh();
        }
        if (e.request.status === 'failed') toast.error(`${e.request.title} didn’t finish downloading.`);
        if (e.request.status === 'denied') toast.info(`Not approved: ${e.request.title}`);
        break;
      }
      case 'approvals':
        queryClient.setQueryData<Me | null>(['me'], (m) => (m ? { ...m, pendingApprovals: e.pending } : m));
        void queryClient.invalidateQueries({ queryKey: ['approvals'] });
        break;
      case 'library':
        scheduleLibraryRefresh();
        break;
      case 'foryou':
        void queryClient.invalidateQueries({ queryKey: ['foryou'] });
        break;
      case 'import':
        void queryClient.invalidateQueries({ queryKey: ['imports'] });
        void queryClient.invalidateQueries({ queryKey: ['import', e.import.id] });
        break;
      case 'collection':
        void queryClient.invalidateQueries({ queryKey: ['collection'] });
        break;
      case 'cast':
        onCastEvent(e.deviceId, e.state);
        if (!e.state) void queryClient.invalidateQueries({ queryKey: ['cast', 'devices'] });
        break;
      case 'connect':
        onConnectDevices(e.devices);
        break;
      case 'connect-command':
        applyCommand(e.command);
        break;
      case 'notice':
        // Notices often follow background work (e.g. songs added to a playlist); refresh those views.
        void queryClient.invalidateQueries({ queryKey: ['appends'] });
        void queryClient.invalidateQueries({ queryKey: ['playlist'] });
        (e.level === 'error' ? toast.error : e.level === 'success' ? toast.success : toast.info)(e.message);
        break;
    }
  };
  return () => {
    stopConnect();
    source?.close();
    source = null;
  };
}
