import { create } from 'zustand';

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error' | 'love';
  message: string;
  image?: string | null;
  action?: { label: string; href?: string; onClick?: () => void };
  /** How long it stays up, in ms. */
  duration?: number;
}

interface ToastState {
  toasts: Toast[];
  push: (t: Omit<Toast, 'id'>) => void;
  dismiss: (id: number) => void;
}

let seq = 1;

export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  push: (t) => {
    const id = seq++;
    set({ toasts: [...get().toasts.slice(-2), { ...t, id }] });
    setTimeout(() => get().dismiss(id), t.duration ?? (t.kind === 'error' ? 6000 : 3800));
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((x) => x.id !== id) }),
}));

export const toast = {
  info: (message: string, extra: Partial<Omit<Toast, 'id' | 'kind' | 'message'>> = {}) => useToasts.getState().push({ kind: 'info', message, ...extra }),
  success: (message: string, extra: Partial<Omit<Toast, 'id' | 'kind' | 'message'>> = {}) => useToasts.getState().push({ kind: 'success', message, ...extra }),
  error: (message: string, extra: Partial<Omit<Toast, 'id' | 'kind' | 'message'>> = {}) => useToasts.getState().push({ kind: 'error', message, ...extra }),
  love: (message: string, extra: Partial<Omit<Toast, 'id' | 'kind' | 'message'>> = {}) => useToasts.getState().push({ kind: 'love', message, ...extra }),
};
