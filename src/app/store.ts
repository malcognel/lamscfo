// Store không phụ thuộc React: giữ Core {data, meta} + Settings, lưu debounce qua StorageAdapter. React đọc qua useSyncExternalStore.
import type { Core } from './mutations';
import { requeue } from './mutations';
import type { Settings } from './model';
import { emptyData } from './model';
import type { StorageAdapter } from './storage';
import { nowIsoSaigon, todayInSaigon } from '../utils/dateUtils';

export type SyncStatus = 'IDLE' | 'OFFLINE' | 'SYNCING' | 'BACKOFF' | 'AUTH_ERROR' | 'BLOCKED';
export interface AppState {
  core: Core;
  settings: Settings;
  syncStatus: SyncStatus;
  syncMessage?: string;
  loadError?: string;
}

export interface StoreOptions { now?: () => Date; saveDelayMs?: number }

export class AppStore {
  private state: AppState;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private dirtyData = false;
  private dirtySettings = false;
  private readonly now: () => Date;
  private readonly delay: number;

  constructor(private storage: StorageAdapter, opts: StoreOptions = {}) {
    this.now = opts.now ?? (() => new Date());
    this.delay = opts.saveDelayMs ?? 250;
    let loadError: string | undefined;
    let bundle: ReturnType<StorageAdapter['load']> | undefined;
    try { bundle = storage.load(); } catch (e) { loadError = e instanceof Error ? e.message : 'Không đọc được dữ liệu cục bộ.'; }
    const today = this.today();
    this.state = {
      core: { data: bundle?.data ?? emptyData(today, this.nowIso()), meta: bundle?.meta ?? { pending: {}, cursor: 0, configUpdatedAt: '' } },
      settings: bundle?.settings ?? { webAppUrl: '', appSecret: '', theme: 'light', recentCategories: [] },
      syncStatus: 'IDLE', loadError,
    };
    // Nếu nạp lỗi (dữ liệu mới hơn app) thì KHÔNG ghi đè dữ liệu cục bộ.
    this.readOnly = !!loadError;
  }
  private readOnly: boolean;

  today = (): string => todayInSaigon(this.now());
  nowIso = (): string => nowIsoSaigon(this.now());
  getState = (): AppState => this.state;
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };

  private emit(): void { for (const l of this.listeners) l(); }
  private schedule(): void {
    if (this.readOnly) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.delay);
  }
  flush(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    if (this.readOnly) return;
    if (this.dirtyData) { this.storage.saveData(this.state.core.data, this.state.core.meta); this.dirtyData = false; }
    if (this.dirtySettings) { this.storage.saveSettings(this.state.settings); this.dirtySettings = false; }
  }

  /** Thay Core (sau mutation hoặc kết quả đồng bộ). */
  commit(core: Core): void {
    if (core === this.state.core) return;
    this.state = { ...this.state, core };
    this.dirtyData = true; this.schedule(); this.emit();
  }
  /** Đổi sổ bằng hàm thuần trên Core mới nhất. */
  update(fn: (c: Core) => Core): void { this.commit(fn(this.state.core)); }
  updateSettings(patch: Partial<Settings>): void {
    this.state = { ...this.state, settings: { ...this.state.settings, ...patch } };
    this.dirtySettings = true; this.schedule(); this.emit();
  }
  setSync(syncStatus: SyncStatus, syncMessage?: string): void {
    if (this.state.syncStatus === syncStatus && this.state.syncMessage === syncMessage) return;
    this.state = { ...this.state, syncStatus, syncMessage }; this.emit();
  }
  requeueRecord(entity: Parameters<typeof requeue>[1], id: string): void { this.update((c) => requeue(c, entity, id)); }
  /** Thay toàn bộ dữ liệu (khôi phục backup thay thế / xóa sạch). */
  replaceAll(core: Core): void { this.readOnly = false; this.commit(core); }
}
