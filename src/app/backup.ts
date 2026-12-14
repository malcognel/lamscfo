// Backup JSON (K2 7.6): schemaVersion, exportedAt, toàn bộ thực thể (kể cả xóa mềm), checksum SHA-256. KHÔNG chứa appSecret/webAppUrl/PIN.
import type { AppData } from './model';
import { SCHEMA_VERSION } from './model';

export interface BackupFile { schemaVersion: number; exportedAt: string; checksum: string; data: AppData }

export async function sha256Hex(text: string): Promise<string> {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export async function makeBackup(data: AppData, exportedAt: string): Promise<BackupFile> {
  return { schemaVersion: SCHEMA_VERSION, exportedAt, checksum: await sha256Hex(JSON.stringify(data)), data };
}

export type BackupCheck = { ok: true; file: BackupFile } | { ok: false; reason: string };

/** File lỗi → từ chối toàn bộ, không ghi một phần. */
export async function verifyBackup(text: string): Promise<BackupCheck> {
  let f: Partial<BackupFile>;
  try { f = JSON.parse(text) as Partial<BackupFile>; } catch { return { ok: false, reason: 'Tệp không phải JSON hợp lệ.' }; }
  if (!f || typeof f !== 'object' || !f.data || typeof f.checksum !== 'string') return { ok: false, reason: 'Thiếu dữ liệu hoặc checksum.' };
  if (f.schemaVersion !== SCHEMA_VERSION) return { ok: false, reason: `schemaVersion ${String(f.schemaVersion)} không khớp (cần ${SCHEMA_VERSION}).` };
  const d = f.data;
  for (const k of ['wallets', 'funds', 'fundMoves', 'transactions', 'jarConfigs', 'trips'] as const) {
    if (!Array.isArray(d[k])) return { ok: false, reason: `Thiếu mảng ${k}.` };
  }
  if (!d.config || typeof d.config !== 'object') return { ok: false, reason: 'Thiếu config.' };
  if ((await sha256Hex(JSON.stringify(d))) !== f.checksum) return { ok: false, reason: 'Checksum không khớp: tệp bị sửa hoặc hỏng.' };
  if (d.recurring !== undefined && !Array.isArray(d.recurring)) return { ok: false, reason: 'Mảng recurring sai kiểu.' };
  return { ok: true, file: { ...(f as BackupFile), data: { ...d, recurring: d.recurring ?? [] } } };
}

export const backupFileName = (today: string): string => `backup_${today.replace(/-/g, '')}.json`;

/** Gộp theo updatedAt (mặc định): bản mới hơn thắng; không xóa gì. */
export function mergeBackupData(current: AppData, incoming: AppData): AppData {
  const ts = (s: string): number => { const t = Date.parse(s); return Number.isNaN(t) ? 0 : t; };
  const merge = <T extends { id: string; updatedAt: string }>(a: T[], b: T[]): T[] => {
    const m = new Map(a.map((x) => [x.id, x]));
    for (const x of b) { const cur = m.get(x.id); if (!cur || ts(x.updatedAt) > ts(cur.updatedAt)) m.set(x.id, x); }
    return [...m.values()];
  };
  return {
    wallets: merge(current.wallets, incoming.wallets), funds: merge(current.funds, incoming.funds),
    fundMoves: merge(current.fundMoves, incoming.fundMoves), transactions: merge(current.transactions, incoming.transactions),
    jarConfigs: merge(current.jarConfigs, incoming.jarConfigs), trips: merge(current.trips, incoming.trips),
    recurring: merge(current.recurring ?? [], incoming.recurring ?? []),
    config: { ...incoming.config, ...current.config },
  };
}

/**
 * Chủ nhật & chưa xuất backup tay → hiện banner (K2 7.6). dow: 0 = Chủ nhật.
 * Khi dữ liệu đã được lưu lên Google (cloudOk) thì không nhắc: Apps Script tự backup hằng tuần; backup tay chỉ còn là phương án phụ.
 */
export function needsBackupBanner(todayDow: number, today: string, lastBackupAt?: string, cloudOk = false): boolean {
  if (cloudOk || todayDow !== 0) return false;
  if (!lastBackupAt) return true;
  return lastBackupAt.slice(0, 10) !== today;
}
