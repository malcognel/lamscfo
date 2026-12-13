// Trạng thái "đã lưu lên Google": thuần hàm, không phụ thuộc React. Dữ liệu luôn lưu trên máy trước, rồi đẩy nền lên Google Sheets.
import type { SyncStatus } from './store';

export type SaveState =
  | { kind: 'NOT_CONNECTED' }
  | { kind: 'SAVED'; at: string }
  | { kind: 'SAVING'; pending: number }
  | { kind: 'WAITING'; pending: number; reason: 'OFFLINE' | 'AUTH' | 'BLOCKED' | 'RETRY'; lastSavedAt?: string }
  | { kind: 'IDLE_NEVER' };

export interface SaveInput { configured: boolean; syncStatus: SyncStatus; pending: number; lastSyncAt?: string }

export function computeSaveState(i: SaveInput): SaveState {
  if (!i.configured) return { kind: 'NOT_CONNECTED' };
  if (i.syncStatus === 'AUTH_ERROR') return { kind: 'WAITING', pending: i.pending, reason: 'AUTH', lastSavedAt: i.lastSyncAt };
  if (i.syncStatus === 'BLOCKED') return { kind: 'WAITING', pending: i.pending, reason: 'BLOCKED', lastSavedAt: i.lastSyncAt };
  if (i.pending > 0) {
    if (i.syncStatus === 'OFFLINE') return { kind: 'WAITING', pending: i.pending, reason: 'OFFLINE', lastSavedAt: i.lastSyncAt };
    if (i.syncStatus === 'BACKOFF') return { kind: 'WAITING', pending: i.pending, reason: 'RETRY', lastSavedAt: i.lastSyncAt };
    return { kind: 'SAVING', pending: i.pending };
  }
  if (i.syncStatus === 'SYNCING') return { kind: 'SAVING', pending: 0 };
  return i.lastSyncAt ? { kind: 'SAVED', at: i.lastSyncAt } : { kind: 'IDLE_NEVER' };
}

/** "10:53 13/12" từ chuỗi ISO giờ Sài Gòn (nowIsoSaigon). */
export function formatSavedAt(iso: string): string {
  return `${iso.slice(11, 16)} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

export function saveLabel(s: SaveState): string {
  switch (s.kind) {
    case 'NOT_CONNECTED': return 'Chưa kết nối Google: dữ liệu mới chỉ lưu trên máy này';
    case 'SAVED': return `Đã lưu lên Google lúc ${formatSavedAt(s.at)}`;
    case 'SAVING': return s.pending > 0 ? `Đang lưu lên Google (${s.pending} bản ghi)` : 'Đang lưu lên Google';
    case 'IDLE_NEVER': return 'Đã kết nối Google, chưa có lần lưu nào';
    case 'WAITING': {
      const base = s.reason === 'OFFLINE' ? 'Đang offline' : s.reason === 'AUTH' ? 'Sai APP_SECRET, chưa lưu được' : s.reason === 'BLOCKED' ? 'Google chặn lượt lưu' : 'Lưu lên Google lỗi, sẽ tự thử lại';
      return `${base}: ${s.pending} bản ghi đang chờ${s.lastSavedAt ? ` · lần lưu cuối ${formatSavedAt(s.lastSavedAt)}` : ''}`;
    }
  }
}

/** Màu chấm: ok = đã lưu, warn = đang lưu/chờ, red = cần xử lý. */
export function saveTone(s: SaveState): 'ok' | 'warn' | 'red' {
  if (s.kind === 'SAVED') return 'ok';
  if (s.kind === 'SAVING' || s.kind === 'IDLE_NEVER') return 'warn';
  if (s.kind === 'WAITING') return s.reason === 'AUTH' || s.reason === 'BLOCKED' ? 'red' : 'warn';
  return 'red';
}

/** Dữ liệu coi là đã có trên Google (và được Apps Script backup hằng tuần) khi lần lưu cuối không quá `days` ngày và không còn bản ghi chờ. */
export function cloudProtected(s: SaveState, today: string, days = 3): boolean {
  if (s.kind !== 'SAVED') return false;
  const a = Date.parse(`${s.at.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${today}T00:00:00Z`);
  return Number.isFinite(a) && b - a <= days * 86_400_000;
}
