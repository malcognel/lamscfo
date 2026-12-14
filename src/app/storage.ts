// StorageAdapter: lớp lưu cục bộ (offline-first). Mặc định localStorage; test dùng bản bộ nhớ.
import type { AppData, Settings, SyncMeta } from './model';
import { SCHEMA_VERSION, defaultSettings, emptyMeta } from './model';

export interface StoredBundle { data: AppData | null; meta: SyncMeta; settings: Settings }

export interface StorageAdapter {
  load(): StoredBundle;
  saveData(data: AppData, meta: SyncMeta): void;
  saveSettings(settings: Settings): void;
  clearData(): void;
}

const K_DATA = 'cfo.data.v4';
const K_META = 'cfo.meta.v4';
const K_SET = 'cfo.settings.v4';

interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

function parse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}

/** Di trú: schemaVersion cũ → mới. Hiện chỉ có v4; hàm giữ chỗ để bản sau không phá dữ liệu cục bộ. */
export function migrate(raw: { schemaVersion?: number; data?: AppData } | null): AppData | null {
  if (!raw || !raw.data) return null;
  if ((raw.schemaVersion ?? 0) > SCHEMA_VERSION) throw new Error('Dữ liệu cục bộ mới hơn bản app này. Hãy cập nhật app.');
  return { ...raw.data, recurring: raw.data.recurring ?? [] };
}

export class KeyValueStorage implements StorageAdapter {
  constructor(private kv: KV) {}
  load(): StoredBundle {
    const data = migrate(parse(this.kv.getItem(K_DATA)));
    const meta = { ...emptyMeta(), ...(parse<SyncMeta>(this.kv.getItem(K_META)) ?? {}) };
    const settings = { ...defaultSettings(), ...(parse<Settings>(this.kv.getItem(K_SET)) ?? {}) };
    return { data, meta, settings };
  }
  saveData(data: AppData, meta: SyncMeta): void {
    this.kv.setItem(K_DATA, JSON.stringify({ schemaVersion: SCHEMA_VERSION, data }));
    this.kv.setItem(K_META, JSON.stringify(meta));
  }
  saveSettings(settings: Settings): void { this.kv.setItem(K_SET, JSON.stringify(settings)); }
  clearData(): void { this.kv.removeItem(K_DATA); this.kv.removeItem(K_META); }
}

export class MemoryKv implements KV {
  private m = new Map<string, string>();
  getItem(k: string): string | null { return this.m.get(k) ?? null; }
  setItem(k: string, v: string): void { this.m.set(k, v); }
  removeItem(k: string): void { this.m.delete(k); }
}

export const localStorageAdapter = (): StorageAdapter => new KeyValueStorage(window.localStorage);
