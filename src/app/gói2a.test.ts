// Test Gói 2A: máy tính số tiền, lọc nâng cao, xuất CSV, quản lý nhóm, xóa nhiều, điều chỉnh số dư. Chỉ dùng số giả.
import { describe, expect, it } from 'vitest';
import { goldenState, tx } from '../test/fixtures';
import { emptyMeta } from './model';
import type { Core } from './mutations';
import { adjustWalletBalance, renameCategory, restoreMany, saveCategory, setCategoryJar, softDeleteMany } from './mutations';
import { inferJar, listCategories, pickerCategories } from './categories';
import { evalAmountExpr, frequentAmounts } from '../utils/amountExpr';
import { emptyFilter, isFilterActive, matchesFilter, totalsOf } from '../utils/txFilter';
import { buildCsv } from '../utils/exportCsv';
import { getWalletBalance } from '../utils/accountingEngine';

const NOW = '2026-04-20T10:00:00+07:00';
const core = (): Core => ({ data: { ...goldenState(), recurring: [] }, meta: emptyMeta() });
let n = 0;
const nid = (p: string) => `${p}_${++n}`;

describe('máy tính trong ô số tiền', () => {
  const ok = (s: string) => { const r = evalAmountExpr(s); return r.kind === 'OK' ? r.amount : r.kind; };
  it('số đơn giữ cách đọc cũ', () => { expect(ok('55k')).toBe(55_000); expect(ok('3tr5')).toBe(3_500_000); });
  it('cộng, trừ', () => { expect(ok('55k + 20k')).toBe(75_000); expect(ok('500k - 120k')).toBe(380_000); });
  it('nhân chia trước, chia làm tròn nửa lên bằng số nguyên', () => {
    expect(ok('100k + 50k x 3')).toBe(250_000);
    expect(ok('450k / 4')).toBe(112_500);
    expect(ok('100k / 3')).toBe(33_333);
    expect(ok('200k / 3')).toBe(66_667);
  });
  it('lỗi: chia 0, kết quả không dương, thiếu toán hạng', () => {
    expect(ok('10k / 0')).toBe('ERROR'); expect(ok('10k - 20k')).toBe('ERROR'); expect(ok('10k +')).toBe('ERROR');
  });
  it('trống', () => expect(ok('  ')).toBe('EMPTY'));
  it('số tiền hay dùng: cần ≥ 2 lần, ưu tiên cùng nhóm', () => {
    const mk = (id: string, amount: number, category: string, date = '2026-04-10') => tx({ id, date, type: 'EXPENSE', amount, walletId: 'BANK', category });
    const txs = [mk('a', 35_000, 'Cafe'), mk('b', 35_000, 'Cafe'), mk('c', 70_000, 'Ăn uống'), mk('d', 70_000, 'Ăn uống'), mk('e', 70_000, 'Ăn uống'), mk('f', 99_000, 'Khác')];
    expect(frequentAmounts(txs, 'Cafe', 'EXPENSE', '2026-04-20')).toEqual([35_000, 70_000]);
    expect(frequentAmounts(txs, '', 'EXPENSE', '2026-04-20')).toEqual([70_000, 35_000]);
  });
});

describe('lọc nâng cao', () => {
  const t1 = tx({ id: '1', date: '2026-04-10', type: 'EXPENSE', amount: 50_000, walletId: 'BANK', category: 'Cafe', note: 'Sáng' });
  const t2 = tx({ id: '2', date: '2026-04-12', type: 'INCOME', amount: 5_000_000, walletId: 'BANK', category: 'Lương' });
  it('rỗng thì không lọc', () => { expect(isFilterActive(emptyFilter())).toBe(false); expect(matchesFilter(t1, emptyFilter())).toBe(true); });
  it('theo số tiền, nhóm, ngày, loại, chữ', () => {
    expect(matchesFilter(t1, { ...emptyFilter(), min: 60_000 })).toBe(false);
    expect(matchesFilter(t2, { ...emptyFilter(), max: 1_000_000 })).toBe(false);
    expect(matchesFilter(t1, { ...emptyFilter(), cats: ['Cafe', 'Lương'] })).toBe(true);
    expect(matchesFilter(t1, { ...emptyFilter(), from: '2026-04-11' })).toBe(false);
    expect(matchesFilter(t2, { ...emptyFilter(), to: '2026-04-12' })).toBe(true);
    expect(matchesFilter(t1, { ...emptyFilter(), types: ['INCOME'] })).toBe(false);
    expect(matchesFilter(t1, { ...emptyFilter(), text: 'sáng' })).toBe(true);
  });
  it('tổng kết quả loại điều chỉnh số dư', () => {
    const adj = tx({ id: '3', date: '2026-04-12', type: 'EXPENSE', amount: 999, walletId: 'BANK', source: 'ADJUSTMENT' });
    expect(totalsOf([t1, t2, adj])).toEqual({ count: 3, income: 5_000_000, expense: 50_000 });
  });
});

describe('xuất CSV', () => {
  it('có BOM, tiêu đề, số có dấu, chống chèn công thức, escape dấu phẩy', () => {
    const s = goldenState();
    const rows = [
      tx({ id: 'x1', date: '2026-04-10', type: 'EXPENSE', amount: 45_000, walletId: 'BANK', category: '=HYPERLINK("x")', note: 'cafe, sáng' }),
      tx({ id: 'x2', date: '2026-04-11', type: 'INCOME', amount: 2_000_000, walletId: 'CASH', category: 'Lương' }),
      tx({ id: 'x3', date: '2026-04-12', type: 'TRANSFER', amount: 100_000, walletId: 'BANK', toWalletId: 'CASH', category: 'Chuyển ví nội bộ' }),
    ];
    const csv = buildCsv(rows, s.wallets);
    expect(csv.startsWith('﻿Ngày,Loại,Nhóm,Số tiền')).toBe(true);
    const lines = csv.trim().split('\r\n');
    expect(lines[1]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(lines[1]).toContain('-45000');
    expect(lines[1]).toContain('"cafe, sáng"');
    expect(lines[2]).toContain(',2000000,');
    expect(lines[3]).toContain(',100000,VND,BANK,CASH');
  });
  it('bỏ giao dịch đã xóa mềm', () => {
    const csv = buildCsv([tx({ id: 'd', date: '2026-04-10', type: 'EXPENSE', amount: 1, walletId: 'BANK', isDeleted: true })], goldenState().wallets);
    expect(csv.trim().split('\r\n')).toHaveLength(1);
  });
});

describe('quản lý nhóm', () => {
  it('liệt kê: mặc định + nhóm có trong sổ + đếm giao dịch', () => {
    const c = core();
    c.data.transactions.push(tx({ id: 'n1', date: '2026-04-10', type: 'EXPENSE', amount: 1000, walletId: 'BANK', category: 'Tiền thuê nhà', jarId: 'jar_fixed' }));
    const list = listCategories(c.data, 'EXPENSE');
    expect(list.find((x) => x.name === 'Tiền thuê nhà')?.count).toBe(1);
    expect(list.find((x) => x.name === 'Cafe')).toBeTruthy();
    expect(list.find((x) => x.name === 'Ăn uống')?.amountRule).toBe(true);
  });
  it('thêm nhóm mới, ẩn nhóm, nhóm cha; bộ chọn bỏ nhóm ẩn và hiển thị "Con · Cha"', () => {
    let c = core();
    let r = saveCategory(c, { name: 'Gốm', type: 'EXPENSE' }, NOW); expect(r.error).toBeUndefined(); c = r.core;
    r = saveCategory(c, { name: 'Đất sét', type: 'EXPENSE', parent: 'Gốm' }, NOW); c = r.core;
    r = saveCategory(c, { name: 'Spa', type: 'EXPENSE', hidden: true }, NOW); c = r.core;
    expect(c.meta.pending.Config).toBeTruthy();
    const pick = pickerCategories(c.data, 'EXPENSE', []);
    expect(pick.find((x) => x.name === 'Đất sét')?.label).toBe('Đất sét · Gốm');
    expect(pick.find((x) => x.name === 'Spa')).toBeUndefined();
  });
  it('từ chối tên rỗng, tên bắt đầu bằng ký tự công thức, tự làm cha của chính nó', () => {
    const c = core();
    expect(saveCategory(c, { name: ' ', type: 'EXPENSE' }, NOW).error).toBeTruthy();
    expect(saveCategory(c, { name: '=SUM(1)', type: 'EXPENSE' }, NOW).error).toBeTruthy();
    expect(saveCategory(c, { name: 'A', type: 'EXPENSE', parent: 'A' }, NOW).error).toBeTruthy();
  });
  it('đổi tên: cập nhật mọi giao dịch cùng loại, chuyển hũ mặc định, ẩn tên cũ, không đụng hũ đã ghi', () => {
    let c = core();
    c.data.transactions.push(tx({ id: 'r1', date: '2026-04-10', type: 'EXPENSE', amount: 1000, walletId: 'BANK', category: 'Cafe', jarId: 'jar_guilt' }));
    c.data.transactions.push(tx({ id: 'r2', date: '2026-04-10', type: 'INCOME', amount: 1000, walletId: 'BANK', category: 'Cafe' }));
    const before = c.data.transactions.filter((t) => t.category === 'Cafe' && t.type === 'EXPENSE' && t.source !== 'ADJUSTMENT').length;
    const r = renameCategory(c, 'Cafe', 'Cà phê', 'EXPENSE', NOW); expect(r.error).toBeUndefined(); c = r.core;
    expect(r.changed).toBe(before);
    expect(c.data.transactions.find((t) => t.id === 'r1')).toMatchObject({ category: 'Cà phê', jarId: 'jar_guilt', syncStatus: 'PENDING' });
    expect(c.data.transactions.find((t) => t.id === 'r2')?.category).toBe('Cafe');
    expect(c.data.config.categoryJarMap['Cà phê']).toBe('jar_guilt');
    expect(c.data.config.categoryJarMap.Cafe).toBeUndefined();
    expect(listCategories(c.data, 'EXPENSE').find((x) => x.name === 'Cafe')?.hidden).toBe(true);
    expect(c.meta.pending.Transactions).toContain('r1');
  });
  it('không đổi tên nhóm hệ thống hoặc nhóm có quy tắc tách hũ; gộp vào nhóm có sẵn giữ hũ của nhóm đích', () => {
    const c = core();
    expect(renameCategory(c, 'Hoàn tiền', 'X', 'INCOME', NOW).error).toBeTruthy();
    expect(renameCategory(c, 'Ăn uống', 'X', 'EXPENSE', NOW).error).toBeTruthy();
    expect(renameCategory(c, 'Cafe', 'Ăn uống', 'EXPENSE', NOW).error).toBeTruthy();
    const m = renameCategory(c, 'Cafe', 'Nhà ở', 'EXPENSE', NOW);
    expect(m.core.data.config.categoryJarMap['Nhà ở']).toBe('jar_fixed');
  });
  it('đặt hũ mặc định cho nhóm', () => {
    const c = setCategoryJar(core(), 'Quà tặng', 'jar_guilt', NOW);
    expect(c.data.config.categoryJarMap['Quà tặng']).toBe('jar_guilt');
    expect(setCategoryJar(c, 'Quà tặng', undefined, NOW).data.config.categoryJarMap['Quà tặng']).toBeUndefined();
  });
});

describe('xóa nhiều và Hoàn tác', () => {
  it('xóa mềm nhiều, bỏ qua id không có hoặc đã xóa, hoàn tác khôi phục đúng số dư', () => {
    const c = core();
    c.data.transactions.push(tx({ id: 'm1', date: '2026-04-10', type: 'EXPENSE', amount: 10_000, walletId: 'BANK', category: 'Cafe', jarId: 'jar_guilt' }));
    c.data.transactions.push(tx({ id: 'm2', date: '2026-04-11', type: 'EXPENSE', amount: 20_000, walletId: 'BANK', category: 'Cafe', jarId: 'jar_guilt' }));
    const before = getWalletBalance(c.data, 'BANK');
    const del = softDeleteMany(c, ['m1', 'm2', 'khong-co'], NOW);
    expect(del.deleted).toEqual(['m1', 'm2']);
    expect(getWalletBalance(del.core.data, 'BANK')).toBe(before + 30_000);
    expect(del.core.meta.pending.Transactions).toEqual(expect.arrayContaining(['m1', 'm2']));
    const back = restoreMany(del.core, del.deleted, NOW);
    expect(getWalletBalance(back.data, 'BANK')).toBe(before);
  });
});

describe('điều chỉnh số dư', () => {
  it('tạo giao dịch ADJUSTMENT đúng chênh lệch, không đổi báo cáo thu/chi', () => {
    const c = core();
    const now = getWalletBalance(c.data, 'CASH');
    const up = adjustWalletBalance(c, 'CASH', now + 70_000, '2026-04-20', NOW, nid);
    expect(up.delta).toBe(70_000);
    const rec = up.core.data.transactions[up.core.data.transactions.length - 1]!;
    expect(rec).toMatchObject({ type: 'INCOME', amount: 70_000, source: 'ADJUSTMENT', category: 'Điều chỉnh số dư' });
    expect(getWalletBalance(up.core.data, 'CASH')).toBe(now + 70_000);
    const down = adjustWalletBalance(up.core, 'CASH', now - 5_000, '2026-04-20', NOW, nid);
    expect(down.core.data.transactions[down.core.data.transactions.length - 1]).toMatchObject({ type: 'EXPENSE', amount: 75_000 });
    expect(getWalletBalance(down.core.data, 'CASH')).toBe(now - 5_000);
  });
  it('đúng số rồi thì không tạo gì; ví không tồn tại thì bỏ qua', () => {
    const c = core();
    expect(adjustWalletBalance(c, 'CASH', getWalletBalance(c.data, 'CASH'), '2026-04-20', NOW, nid).delta).toBe(0);
    expect(adjustWalletBalance(c, 'NOPE', 5, '2026-04-20', NOW, nid).core).toBe(c);
  });
});

describe('gợi ý hũ theo lịch sử nhóm', () => {
  it('lấy hũ hay dùng nhất, bỏ qua dòng đã xóa và dòng không có hũ', () => {
    const base = { type: 'EXPENSE' as const, amount: 50_000, walletId: 'BANK', category: 'Nhóm thử' };
    const d = { transactions: [
      tx({ ...base, id: 'a1', date: '2026-04-01', jarId: 'jar_guilt' }),
      tx({ ...base, id: 'a2', date: '2026-04-02', jarId: 'jar_guilt' }),
      tx({ ...base, id: 'a3', date: '2026-04-03', jarId: 'jar_fixed' }),
      tx({ ...base, id: 'a4', date: '2026-04-04', jarId: 'jar_fixed', isDeleted: true }),
      tx({ ...base, id: 'a5', date: '2026-04-05', jarId: 'jar_fixed', isDeleted: true }),
    ] };
    expect(inferJar(d, 'Nhóm thử')).toBe('jar_guilt');
    expect(inferJar(d, 'Nhóm chưa có')).toBeUndefined();
  });
});
