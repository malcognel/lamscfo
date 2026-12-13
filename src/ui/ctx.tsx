// Cầu nối React ↔ store: một store + một syncRunner cho cả app, toast, chế độ riêng tư, khóa PIN.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { AppStore } from '../app/store';
import type { AppState } from '../app/store';
import { SyncRunner } from '../app/syncRunner';
import { localStorageAdapter } from '../app/storage';
import { buildSummary } from '../utils/accountingEngine';
import type { LedgerSummary } from '../utils/accountingEngine';

export const store = new AppStore(localStorageAdapter());
export const runner = new SyncRunner(store);

export const useApp = (): AppState => useSyncExternalStore(store.subscribe, store.getState);
export const useSummary = (): LedgerSummary => {
  const { core } = useApp();
  return useMemo(() => buildSummary(core.data, store.today()), [core.data]);
};

export interface ToastMsg { id: number; text: string; undo?: () => void }
interface Ui {
  privacy: boolean; togglePrivacy: () => void;
  toast: (text: string, undo?: () => void) => void;
  toasts: ToastMsg[]; dismissToast: (id: number) => void;
}
const UiCtx = createContext<Ui>(null as never);
export const useUi = (): Ui => useContext(UiCtx);

let toastSeq = 0;
export function UiProvider({ children }: { children: ReactNode }) {
  const [privacy, setPrivacy] = useState(false);
  const [toasts, setToasts] = useState<ToastMsg[]>([]);
  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback((text: string, undo?: () => void) => {
    const id = ++toastSeq;
    setToasts((t) => [...t.slice(-1), { id, text, undo }]);
    setTimeout(() => dismissToast(id), undo ? 10_000 : 3_500);
  }, [dismissToast]);
  const value = useMemo(() => ({ privacy, togglePrivacy: () => setPrivacy((p) => !p), toast, toasts, dismissToast }), [privacy, toast, toasts, dismissToast]);
  return <UiCtx.Provider value={value}>{children}</UiCtx.Provider>;
}

/** Áp theme lên <html data-theme>. */
export function useTheme(): void {
  const { settings } = useApp();
  useEffect(() => { document.documentElement.setAttribute('data-theme', settings.theme); }, [settings.theme]);
}
