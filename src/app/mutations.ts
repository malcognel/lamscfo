// Thay đổi sổ dưới dạng hàm thuần: nhận Core {data, meta}, trả Core mới + vấn đề kiểm tra. Mọi thay đổi tăng updatedAt, đánh dấu PENDING.
import type { Config, Fund, FundMove, JarConfig, Transaction, Trip, ValidationIssue, Wallet } from '../types/finance';
import { validateFundMove, validateTransaction, validateWallet, hasErrors } from '../utils/validate';
import type { AppData, EntityName, SyncMeta } from './model';
import { CONFIG_RECORD_ID } from './model';
import { nowIsoSaigon } from '../utils/dateUtils';

export interface Core { data: AppData; meta: SyncMeta }
export interface Outcome { core: Core; issues: ValidationIssue[]; ok: boolean }

const withPending = (meta: SyncMeta, entity: EntityName, id: string): SyncMeta => {
  const list = meta.pending[entity] ?? [];
  return list.includes(id) ? meta : { ...meta, pending: { ...meta.pending, [entity]: [...list, id] } };
};
const dropPending = (meta: SyncMeta, entity: EntityName, id: string): SyncMeta => {
  const list = meta.pending[entity];
  if (!list || !list.includes(id)) return meta;
  return { ...meta, pending: { ...meta.pending, [entity]: list.filter((x) => x !== id) } };
};
const upsert = <T extends { id: string }>(xs: T[], rec: T): T[] => (xs.some((x) => x.id === rec.id) ? xs.map((x) => (x.id === rec.id ? rec : x)) : [...xs, rec]);
/** updatedAt không bao giờ lùi (D.4 luật 2). */
export const bump = (prev: string | undefined, now: string): string => {
  const p = prev ? Date.parse(prev) : NaN;
  return !Number.isNaN(p) && p >= Date.parse(now) ? nowIsoSaigon(new Date(p + 1000)) : now;
};
const ctxOf = (core: Core, today: string) => ({ ...core.data, today });
const reject = (core: Core, issues: ValidationIssue[]): Outcome => ({ core, issues, ok: false });

export function saveTransaction(core: Core, t: Transaction, today: string, now: string): Outcome {
  const prev = core.data.transactions.find((x) => x.id === t.id);
  const rec: Transaction = { ...t, createdAt: prev?.createdAt ?? t.createdAt ?? now, updatedAt: bump(prev?.updatedAt, now), syncStatus: 'PENDING', syncError: undefined };
  // kiểm tra trên sổ đã loại bản cũ của chính nó (V7 tính tổng tất toán)
  const others = core.data.transactions.filter((x) => x.id !== t.id);
  const issues = rec.isDeleted ? [] : validateTransaction(rec, { ...core.data, transactions: others, today });
  if (hasErrors(issues)) return reject(core, issues);
  return {
    ok: true, issues,
    core: { data: { ...core.data, transactions: upsert(core.data.transactions, rec) }, meta: withPending(core.meta, 'Transactions', rec.id) },
  };
}

/** Xóa mềm; trả về bản ghi mới để Hoàn tác 10 giây khôi phục. */
export function softDeleteTransaction(core: Core, id: string, now: string): Core {
  const prev = core.data.transactions.find((x) => x.id === id);
  if (!prev) return core;
  const rec: Transaction = { ...prev, isDeleted: true, updatedAt: bump(prev.updatedAt, now), syncStatus: 'PENDING' };
  return { data: { ...core.data, transactions: upsert(core.data.transactions, rec) }, meta: withPending(core.meta, 'Transactions', id) };
}

export function restoreTransaction(core: Core, id: string, now: string): Core {
  const prev = core.data.transactions.find((x) => x.id === id);
  if (!prev) return core;
  const rec: Transaction = { ...prev, isDeleted: false, updatedAt: bump(prev.updatedAt, now), syncStatus: 'PENDING' };
  return { data: { ...core.data, transactions: upsert(core.data.transactions, rec) }, meta: withPending(core.meta, 'Transactions', id) };
}

export function saveFundMove(core: Core, m: FundMove, today: string, now: string, confirmText?: string): Outcome {
  const prev = core.data.fundMoves.find((x) => x.id === m.id);
  const rec: FundMove = { ...m, updatedAt: bump(prev?.updatedAt, now) };
  const issues = rec.isDeleted ? [] : validateFundMove(rec, ctxOf(core, today), { confirmText });
  if (hasErrors(issues)) return reject(core, issues);
  return { ok: true, issues, core: { data: { ...core.data, fundMoves: upsert(core.data.fundMoves, rec) }, meta: withPending(core.meta, 'FundMoves', rec.id) } };
}

export function saveWallet(core: Core, w: Wallet, now: string): Outcome {
  const prev = core.data.wallets.find((x) => x.id === w.id);
  const rec: Wallet = { ...w, includeInNetWorth: w.type === 'BUSINESS' ? false : w.includeInNetWorth, updatedAt: bump(prev?.updatedAt, now) };
  const issues = validateWallet(rec, core.data);
  if (hasErrors(issues)) return reject(core, issues);
  return { ok: true, issues, core: { data: { ...core.data, wallets: upsert(core.data.wallets, rec) }, meta: withPending(core.meta, 'Wallets', rec.id) } };
}

export function saveFund(core: Core, f: Fund, now: string): Core {
  const prev = core.data.funds.find((x) => x.id === f.id);
  const rec: Fund = { ...f, updatedAt: bump(prev?.updatedAt, now) };
  return { data: { ...core.data, funds: upsert(core.data.funds, rec) }, meta: withPending(core.meta, 'Funds', rec.id) };
}

export function saveJarConfig(core: Core, j: JarConfig, now: string): Core {
  const prev = core.data.jarConfigs.find((x) => x.id === j.id);
  const rec: JarConfig = { ...j, updatedAt: bump(prev?.updatedAt, now) };
  return { data: { ...core.data, jarConfigs: upsert(core.data.jarConfigs, rec) }, meta: withPending(core.meta, 'Jars', rec.id) };
}

export function saveTrip(core: Core, t: Trip, now: string): Core {
  const prev = core.data.trips.find((x) => x.id === t.id);
  const rec: Trip = { ...t, updatedAt: bump(prev?.updatedAt, now) };
  return { data: { ...core.data, trips: upsert(core.data.trips, rec) }, meta: withPending(core.meta, 'Trips', rec.id) };
}

export function saveConfig(core: Core, patch: Partial<Config>, now: string): Core {
  const config = { ...core.data.config, ...patch };
  return {
    data: { ...core.data, config },
    meta: withPending({ ...core.meta, configUpdatedAt: bump(core.meta.configUpdatedAt, now) }, 'Config', CONFIG_RECORD_ID),
  };
}

/** Nhập CSV theo lô: ghi thẳng các giao dịch đã qua kiểm tra V1–V12 của Importer (bỏ trùng id). */
export function addImported(core: Core, txs: Transaction[], now: string): Core {
  const have = new Set(core.data.transactions.map((t) => t.id));
  const fresh = txs.filter((t) => !have.has(t.id)).map((t) => ({ ...t, syncStatus: 'PENDING' as const, updatedAt: now, createdAt: t.createdAt || now }));
  let meta = core.meta;
  for (const t of fresh) meta = withPending(meta, 'Transactions', t.id);
  return { data: { ...core.data, transactions: [...core.data.transactions, ...fresh] }, meta };
}

export function replaceTransactions(core: Core, txs: Transaction[]): Core {
  let meta = core.meta;
  const before = new Map(core.data.transactions.map((t) => [t.id, t]));
  for (const t of txs) if (before.get(t.id) !== t) meta = withPending(meta, 'Transactions', t.id);
  return { data: { ...core.data, transactions: txs }, meta };
}

/** Đánh dấu một lô đã được server nhận (SYNCED) hoặc từ chối (FAILED). */
export function markSynced(core: Core, entity: EntityName, id: string): Core {
  const meta = dropPending(core.meta, entity, id);
  if (entity !== 'Transactions') return { ...core, meta };
  return { data: { ...core.data, transactions: core.data.transactions.map((t) => (t.id === id && t.syncStatus !== 'SYNCED' ? { ...t, syncStatus: 'SYNCED' as const, syncError: undefined } : t)) }, meta };
}

export function markFailed(core: Core, entity: EntityName, id: string, message: string): Core {
  const meta = dropPending(core.meta, entity, id);
  if (entity !== 'Transactions') return { ...core, meta: { ...meta, lastError: message } };
  return { data: { ...core.data, transactions: core.data.transactions.map((t) => (t.id === id ? { ...t, syncStatus: 'FAILED' as const, syncError: message } : t)) }, meta: { ...meta, lastError: message } };
}

/** Người dùng sửa bản FAILED → lưu lại là PENDING (saveTransaction đã làm). Hàm này thử lại thủ công. */
export function retryFailed(core: Core): Core {
  let meta = core.meta;
  const transactions = core.data.transactions.map((t) => {
    if (t.syncStatus !== 'FAILED') return t;
    meta = withPending(meta, 'Transactions', t.id);
    return { ...t, syncStatus: 'PENDING' as const, syncError: undefined };
  });
  return { data: { ...core.data, transactions }, meta };
}

export const pendingCount = (meta: SyncMeta): number => Object.values(meta.pending).reduce((s, l) => s + (l?.length ?? 0), 0);

/** Bản ghi bị sửa khi lô cũ đang bay: đưa lại vào hàng đợi để không mất chỉnh sửa. */
export function requeue(core: Core, entity: EntityName, id: string): Core {
  const meta = withPending(core.meta, entity, id);
  if (entity !== 'Transactions') return { ...core, meta };
  return { data: { ...core.data, transactions: core.data.transactions.map((t) => (t.id === id ? { ...t, syncStatus: 'PENDING' as const } : t)) }, meta };
}
