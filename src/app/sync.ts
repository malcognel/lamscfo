// Đồng bộ: phần thuần (dựng lô, áp phản hồi, hợp nhất theo D.4). Phần gọi mạng ở syncRunner.ts.
import type { Fund, FundMove, JarConfig, RecurringRule, Transaction, Trip, Wallet } from '../types/finance';
import type { Core } from './mutations';
import { markFailed, markSynced } from './mutations';
import type { EntityName } from './model';
import { CONFIG_RECORD_ID, ENTITY_ORDER } from './model';

export const PUSH_MAX = 100;
export type WireRecord = Record<string, unknown> & { id: string; updatedAt: string };
export interface BatchItem { entity: EntityName; id: string }
export interface Batch { push: Partial<Record<EntityName, WireRecord[]>>; items: BatchItem[] }

const tsOf = (s: string | undefined): number => {
  const t = s ? Date.parse(s) : NaN;
  return Number.isNaN(t) ? 0 : t;
};

const clean = (o: object): WireRecord => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined && k !== 'syncStatus' && k !== 'syncError') out[k] = v;
  return out as WireRecord;
};

export function lookupRecord(core: Core, entity: EntityName, id: string): WireRecord | undefined {
  const d = core.data;
  switch (entity) {
    case 'Transactions': { const r = d.transactions.find((x) => x.id === id); return r && clean(r); }
    case 'Wallets': { const r = d.wallets.find((x) => x.id === id); return r && clean(r); }
    case 'Jars': { const r = d.jarConfigs.find((x) => x.id === id); return r && clean(r); }
    case 'Funds': { const r = d.funds.find((x) => x.id === id); return r && clean(r); }
    case 'FundMoves': { const r = d.fundMoves.find((x) => x.id === id); return r && clean(r); }
    case 'Trips': { const r = d.trips.find((x) => x.id === id); return r && clean(r); }
    case 'Recurring': { const r = d.recurring.find((x) => x.id === id); return r && clean(r); }
    case 'Config':
      return { id: CONFIG_RECORD_ID, value: JSON.stringify(d.config), updatedAt: core.meta.configUpdatedAt, isDeleted: false };
  }
}

/** Lô ≤ 100 bản ghi; ví/cấu hình đi trước giao dịch (D.3), trong cùng loại theo updatedAt tăng dần. */
export function buildBatch(core: Core, max: number = PUSH_MAX): Batch {
  const push: Batch['push'] = {};
  const items: BatchItem[] = [];
  for (const entity of ENTITY_ORDER) {
    const recs = (core.meta.pending[entity] ?? []).map((id) => lookupRecord(core, entity, id)).filter((r): r is WireRecord => !!r);
    recs.sort((a, b) => tsOf(a.updatedAt) - tsOf(b.updatedAt));
    for (const r of recs) {
      if (items.length >= max) break;
      (push[entity] ??= []).push(r);
      items.push({ entity, id: r.id });
    }
  }
  return { push, items };
}

const OPTIONAL_TEXT = new Set(['toWalletId', 'jarId', 'fundId', 'tripId', 'settlesId', 'recurringRuleId', 'importBatchId', 'goalStartDate', 'endDate', 'endMonth', 'tags', 'withWho']);

/** Bản ghi từ server: null/'' của trường tùy chọn → bỏ; bỏ serverSeq. */
export function normalizePulled(entity: EntityName, raw: Record<string, unknown>): WireRecord {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'serverSeq' || v === null || v === undefined) continue;
    if (v === '' && OPTIONAL_TEXT.has(k)) continue;
    o[k] = v;
  }
  if (entity === 'Transactions') {
    o.syncStatus = 'SYNCED';
    if (o.isRecurring === false) delete o.isRecurring;
    if (o.excludeFromReport === false) delete o.excludeFromReport;
  }
  return o as WireRecord;
}

export interface SyncResponse {
  accepted: Array<{ entity: EntityName; id: string }>;
  rejected: Array<{ entity: EntityName; id: string; code: string; message: string }>;
  conflicts: Array<{ entity: EntityName; id: string; winner: string; record: Record<string, unknown> }>;
  pull: Partial<Record<string, Array<Record<string, unknown>>>>;
  cursor: number;
  hasMore: boolean;
}

const isPending = (core: Core, entity: EntityName, id: string): boolean => (core.meta.pending[entity] ?? []).includes(id);

function upsertLocal<T extends { id: string }>(xs: T[], rec: T): T[] {
  return xs.some((x) => x.id === rec.id) ? xs.map((x) => (x.id === rec.id ? rec : x)) : [...xs, rec];
}

/** D.4 luật 7–8: bản server thay bản cục bộ nếu cục bộ đã SYNCED hoặc server mới hơn; PENDING mới hơn thì giữ. Không xóa gì chỉ vì server thiếu. */
export function mergePulled(core: Core, entity: EntityName, rawRecord: Record<string, unknown>): Core {
  const rec = normalizePulled(entity, rawRecord);
  const id = rec.id;
  if (typeof id !== 'string') return core;

  if (entity === 'Config') {
    const localTs = tsOf(core.meta.configUpdatedAt);
    const pending = isPending(core, 'Config', id);
    if (pending && localTs > tsOf(rec.updatedAt)) return core;
    if (!pending && localTs >= tsOf(rec.updatedAt) && localTs > 0) return core;
    try {
      const cfg = JSON.parse(String(rec.value));
      const meta = { ...core.meta, configUpdatedAt: rec.updatedAt };
      return markSynced({ data: { ...core.data, config: { ...core.data.config, ...cfg } }, meta }, 'Config', id);
    } catch { return core; }
  }

  const local = lookupRecord(core, entity, id);
  if (local) {
    const localNewer = tsOf(local.updatedAt) > tsOf(rec.updatedAt);
    if (isPending(core, entity, id) && localNewer) return core;
    if (!isPending(core, entity, id) && tsOf(local.updatedAt) > tsOf(rec.updatedAt)) return core; // server cũ hơn bản đã SYNCED: giữ
  }
  const d = core.data;
  let next: Core['data'] = d;
  switch (entity) {
    case 'Transactions': next = { ...d, transactions: upsertLocal(d.transactions, rec as unknown as Transaction) }; break;
    case 'Wallets': next = { ...d, wallets: upsertLocal(d.wallets, rec as unknown as Wallet) }; break;
    case 'Jars': next = { ...d, jarConfigs: upsertLocal(d.jarConfigs, rec as unknown as JarConfig) }; break;
    case 'Funds': next = { ...d, funds: upsertLocal(d.funds, rec as unknown as Fund) }; break;
    case 'FundMoves': next = { ...d, fundMoves: upsertLocal(d.fundMoves, rec as unknown as FundMove) }; break;
    case 'Trips': next = { ...d, trips: upsertLocal(d.trips, rec as unknown as Trip) }; break;
    case 'Recurring': next = { ...d, recurring: upsertLocal(d.recurring, rec as unknown as RecurringRule) }; break;
  }
  return markSynced({ data: next, meta: core.meta }, entity, id);
}

const ENTITY_KEYS: EntityName[] = ['Config', 'Wallets', 'Jars', 'Funds', 'Trips', 'Recurring', 'Transactions', 'FundMoves'];

/** Áp phản hồi SYNC_ALL cho lô đã gửi: accepted → SYNCED; rejected → FAILED; conflicts → hợp nhất theo D.4; rồi nhận pull. */
export function applyResponse(core: Core, sent: BatchItem[], resp: SyncResponse): Core {
  let c = core;
  const rejected = new Set(resp.rejected.map((r) => `${r.entity}:${r.id}`));
  for (const r of resp.rejected) c = markFailed(c, r.entity, r.id, `${r.code}: ${r.message}`);
  for (const cf of resp.conflicts) {
    c = mergePulled(c, cf.entity, cf.record);
    c = markSynced(c, cf.entity, cf.id); // server giữ bản của nó hoặc bản mình cũ hơn: không đẩy lại
  }
  const accepted = new Set(resp.accepted.map((a) => `${a.entity}:${a.id}`));
  for (const s of sent) if (accepted.has(`${s.entity}:${s.id}`) && !rejected.has(`${s.entity}:${s.id}`)) c = markSynced(c, s.entity, s.id);
  for (const entity of ENTITY_KEYS) for (const rec of resp.pull[entity] ?? []) c = mergePulled(c, entity, rec);
  return { data: c.data, meta: { ...c.meta, cursor: Math.max(c.meta.cursor, resp.cursor) } };
}

/** Backoff D.1: 2s, 4s, 8s, … tối đa 5 phút, ±20%. attempt bắt đầu từ 1. */
export function backoffMs(attempt: number, rand: number = Math.random()): number {
  const base = Math.min(2000 * 2 ** (attempt - 1), 300_000);
  return Math.round(base * (0.8 + 0.4 * rand));
}
export const MAX_NETWORK_FAILURES = 6;

/** Đánh dấu toàn bộ bản ghi hiện có là PENDING (sau khôi phục backup thay thế, hoặc lần đồng bộ đầu). */
export function markAllPending(core: Core): Core {
  const pending: Core['meta']['pending'] = {};
  const d = core.data;
  pending.Wallets = d.wallets.map((x) => x.id);
  pending.Jars = d.jarConfigs.map((x) => x.id);
  pending.Funds = d.funds.map((x) => x.id);
  pending.Trips = d.trips.map((x) => x.id);
  pending.Recurring = d.recurring.map((x) => x.id);
  pending.Transactions = d.transactions.map((x) => x.id);
  pending.FundMoves = d.fundMoves.map((x) => x.id);
  pending.Config = [CONFIG_RECORD_ID];
  return {
    data: { ...d, transactions: d.transactions.map((t) => ({ ...t, syncStatus: 'PENDING' as const })) },
    meta: { ...core.meta, pending, configUpdatedAt: core.meta.configUpdatedAt || new Date().toISOString() },
  };
}
