// Test lớp dữ liệu app (Bước 4): mutations, sync, pin, backup, storage. Chỉ dùng số giả.
import { describe, expect, it } from 'vitest';
import { goldenState, tx } from '../test/fixtures';
import { emptyData, emptyMeta, SCHEMA_VERSION } from './model';
import type { Core } from './mutations';
import { addImported, markFailed, markSynced, pendingCount, restoreTransaction, retryFailed, saveFundMove, saveTransaction, saveWallet, softDeleteTransaction, saveConfig } from './mutations';
import { applyResponse, backoffMs, buildBatch, mergePulled, normalizePulled, PUSH_MAX } from './sync';
import { afterFailure, afterSuccess, createPinRecord, isLocked, isValidPinFormat, LOCK_MS, verifyPin } from './pin';
import { makeBackup, mergeBackupData, needsBackupBanner, verifyBackup } from './backup';
import { KeyValueStorage, MemoryKv } from './storage';
import { getWalletBalance } from '../utils/accountingEngine';

const NOW = '2026-04-20T10:00:00+07:00';
const TODAY = '2026-04-20';
const core = (): Core => ({ data: { ...goldenState(), recurring: [] }, meta: emptyMeta() });
const newTx = (id: string, over: object = {}) => tx({ id, date: '2026-04-18', type: 'EXPENSE', amount: 45_000, walletId: 'BANK', category: 'Cafe', jarId: 'jar_guilt', syncStatus: 'PENDING', ...over });

describe('mutations', () => {
  it('lưu giao dịch hợp lệ: PENDING + vào chỉ mục pending, số dư đổi', () => {
    const before = getWalletBalance(core().data, 'BANK');
    const r = saveTransaction(core(), newTx('t_new'), TODAY, NOW);
    expect(r.ok).toBe(true);
    expect(r.core.meta.pending.Transactions).toEqual(['t_new']);
    expect(r.core.data.transactions.find((t) => t.id === 't_new')?.syncStatus).toBe('PENDING');
    expect(getWalletBalance(r.core.data, 'BANK')).toBe(before - 45_000);
  });
  it('từ chối giao dịch vi phạm (số âm, tương lai) và không đổi sổ', () => {
    const c = core();
    const bad = saveTransaction(c, newTx('t_bad', { amount: 0 }), TODAY, NOW);
    expect(bad.ok).toBe(false);
    expect(bad.core).toBe(c);
    expect(saveTransaction(c, newTx('t_fut', { date: '2026-04-25' }), TODAY, NOW).ok).toBe(false);
  });
  it('updatedAt không bao giờ lùi', () => {
    const r1 = saveTransaction(core(), newTx('t1'), TODAY, '2026-04-20T10:00:00+07:00');
    const r2 = saveTransaction(r1.core, newTx('t1', { note: 'sửa' }), TODAY, '2026-04-20T09:00:00+07:00');
    const a = Date.parse(r1.core.data.transactions.find((t) => t.id === 't1')!.updatedAt);
    const b = Date.parse(r2.core.data.transactions.find((t) => t.id === 't1')!.updatedAt);
    expect(b).toBeGreaterThan(a);
  });
  it('xóa mềm rồi khôi phục: giữ bản ghi, đổi số dư', () => {
    const r = saveTransaction(core(), newTx('t1'), TODAY, NOW).core;
    const bal = getWalletBalance(r.data, 'BANK');
    const del = softDeleteTransaction(r, 't1', '2026-04-20T10:05:00+07:00');
    expect(del.data.transactions.some((t) => t.id === 't1' && t.isDeleted)).toBe(true);
    expect(getWalletBalance(del.data, 'BANK')).toBe(bal + 45_000);
    const back = restoreTransaction(del, 't1', '2026-04-20T10:06:00+07:00');
    expect(getWalletBalance(back.data, 'BANK')).toBe(bal);
  });
  it('Quỹ Dự phòng: rút bị chặn, góp được', () => {
    const m = { id: 'fm1', date: TODAY, fundId: 'fund_emergency' as const, direction: 'OUT' as const, amount: 1_000_000, walletId: 'BANK', note: '', source: 'MANUAL' as const, updatedAt: NOW, isDeleted: false };
    expect(saveFundMove(core(), m, TODAY, NOW).ok).toBe(false);
    expect(saveFundMove(core(), { ...m, direction: 'IN' }, TODAY, NOW).ok).toBe(true);
  });
  it('ví BUSINESS luôn includeInNetWorth=false', () => {
    const w = { ...core().data.wallets[4]!, includeInNetWorth: true };
    const r = saveWallet(core(), w, NOW);
    expect(r.core.data.wallets.find((x) => x.id === w.id)?.includeInNetWorth).toBe(false);
  });
  it('addImported bỏ trùng id; markSynced/markFailed/retryFailed', () => {
    let c = addImported(core(), [newTx('i1'), newTx('i2')], NOW);
    expect(pendingCount(c.meta)).toBe(2);
    c = addImported(c, [newTx('i1')], NOW);
    expect(c.data.transactions.filter((t) => t.id === 'i1')).toHaveLength(1);
    c = markSynced(c, 'Transactions', 'i1');
    expect(c.meta.pending.Transactions).toEqual(['i2']);
    c = markFailed(c, 'Transactions', 'i2', 'VALIDATION_FAILED: x');
    expect(c.data.transactions.find((t) => t.id === 'i2')?.syncStatus).toBe('FAILED');
    expect(pendingCount(c.meta)).toBe(0);
    c = retryFailed(c);
    expect(c.meta.pending.Transactions).toEqual(['i2']);
  });
});

describe('sync', () => {
  it('buildBatch: cấu hình/ví đi trước giao dịch, cắt ở 100, bỏ trường syncStatus', () => {
    let c = saveConfig(core(), { incomeBase: 1 }, NOW);
    c = saveWallet(c, { ...c.data.wallets[0]!, name: 'Đổi tên' }, NOW).core;
    c = addImported(c, Array.from({ length: 150 }, (_, i) => newTx(`b${i}`)), NOW);
    const b = buildBatch(c);
    expect(b.items).toHaveLength(PUSH_MAX);
    expect(b.items[0]!.entity).toBe('Config');
    expect(b.items[1]!.entity).toBe('Wallets');
    expect(JSON.stringify(b.push)).not.toContain('syncStatus');
  });
  it('applyResponse: accepted → SYNCED, rejected → FAILED, cursor tiến', () => {
    let c = addImported(core(), [newTx('a1'), newTx('a2')], NOW);
    const sent = buildBatch(c).items;
    c = applyResponse(c, sent, {
      accepted: [{ entity: 'Transactions', id: 'a1' }],
      rejected: [{ entity: 'Transactions', id: 'a2', code: 'VALIDATION_FAILED', message: 'sai' }],
      conflicts: [], pull: {}, cursor: 7, hasMore: false,
    });
    expect(c.data.transactions.find((t) => t.id === 'a1')?.syncStatus).toBe('SYNCED');
    expect(c.data.transactions.find((t) => t.id === 'a2')?.syncStatus).toBe('FAILED');
    expect(c.meta.cursor).toBe(7);
    expect(pendingCount(c.meta)).toBe(0);
  });
  it('mergePulled: bản PENDING cục bộ mới hơn được giữ; bản server mới hơn thắng bản SYNCED; không xóa vì thiếu', () => {
    const local = saveTransaction(core(), newTx('m1', { note: 'cục bộ' }), TODAY, '2026-04-20T12:00:00+07:00').core;
    const old = { ...newTx('m1', { note: 'server cũ' }), updatedAt: '2026-04-20T11:00:00+07:00' };
    expect(mergePulled(local, 'Transactions', old as never).data.transactions.find((t) => t.id === 'm1')?.note).toBe('cục bộ');
    const synced = markSynced(local, 'Transactions', 'm1');
    const newer = { ...old, note: 'server mới', updatedAt: '2026-04-20T13:00:00+07:00' };
    const merged = mergePulled(synced, 'Transactions', newer as never);
    expect(merged.data.transactions.find((t) => t.id === 'm1')?.note).toBe('server mới');
    expect(merged.data.transactions.length).toBe(synced.data.transactions.length);
  });
  it('normalizePulled bỏ null/serverSeq và chuỗi rỗng của trường tùy chọn', () => {
    const r = normalizePulled('Transactions', { id: 'x', updatedAt: 'y', serverSeq: 3, toWalletId: '', jarId: null, note: '' });
    expect(r).toEqual({ id: 'x', updatedAt: 'y', note: '', syncStatus: 'SYNCED' });
  });
  it('backoff: 2s,4s,8s… trần 5 phút, ±20%', () => {
    expect(backoffMs(1, 0.5)).toBe(2000);
    expect(backoffMs(3, 0.5)).toBe(8000);
    expect(backoffMs(20, 1)).toBe(360_000);
    expect(backoffMs(20, 0)).toBe(240_000);
  });
});

describe('pin', () => {
  it('định dạng 4–6 số; đúng/sai PIN; khóa sau 5 lần sai', async () => {
    expect(isValidPinFormat('1234')).toBe(true);
    expect(isValidPinFormat('12a4')).toBe(false);
    expect(isValidPinFormat('123')).toBe(false);
    const rec = await createPinRecord('2468', 1000);
    expect(rec.hash).not.toContain('2468');
    expect(await verifyPin('2468', rec)).toBe(true);
    expect(await verifyPin('2469', rec)).toBe(false);
    let s = afterSuccess();
    for (let i = 0; i < 4; i++) { s = afterFailure(s, 1000); expect(isLocked(s, 1000)).toBe(false); }
    s = afterFailure(s, 1000);
    expect(isLocked(s, 1000)).toBe(true);
    expect(isLocked(s, 1000 + LOCK_MS)).toBe(false);
  });
});

describe('backup & storage', () => {
  it('backup khứ hồi + phát hiện sửa tệp + không chứa bí mật', async () => {
    const data = { ...goldenState(), recurring: [] };
    const f = await makeBackup(data, NOW);
    expect(f.schemaVersion).toBe(SCHEMA_VERSION);
    expect(JSON.stringify(f)).not.toMatch(/appSecret|webAppUrl|salt/);
    const ok = await verifyBackup(JSON.stringify(f));
    expect(ok.ok).toBe(true);
    const tampered = JSON.stringify({ ...f, data: { ...data, transactions: data.transactions.slice(1) } });
    expect((await verifyBackup(tampered)).ok).toBe(false);
    expect((await verifyBackup('{không phải json')).ok).toBe(false);
  });
  it('mergeBackupData: bản mới hơn thắng, không xóa', () => {
    const a = { ...goldenState(), recurring: [] };
    const b = { ...goldenState(), recurring: [] };
    b.transactions = [{ ...b.transactions[0]!, note: 'mới', updatedAt: '2030-01-01T00:00:00+07:00' }, newTx('extra')];
    const m = mergeBackupData(a, b);
    expect(m.transactions.find((t) => t.id === b.transactions[0]!.id)?.note).toBe('mới');
    expect(m.transactions.length).toBe(a.transactions.length + 1);
  });
  it('banner backup chỉ Chủ nhật khi chưa xuất hôm nay', () => {
    expect(needsBackupBanner(0, TODAY, undefined)).toBe(true);
    expect(needsBackupBanner(0, TODAY, `${TODAY}T08:00:00+07:00`)).toBe(false);
    expect(needsBackupBanner(3, TODAY, undefined)).toBe(false);
  });
  it('storage: lưu rồi nạp lại; dữ liệu bản mới hơn bị từ chối', () => {
    const kv = new MemoryKv();
    const s = new KeyValueStorage(kv);
    const d = emptyData(TODAY, NOW);
    s.saveData(d, emptyMeta());
    expect(s.load().data).toEqual(d);
    kv.setItem('cfo.data.v4', JSON.stringify({ schemaVersion: SCHEMA_VERSION + 1, data: d }));
    expect(() => s.load()).toThrow();
  });
});
