// Giao dịch định kỳ và hóa đơn (Gói 2B): sinh không trùng, bù kỳ lỡ, xóa/tắt, hóa đơn, đồng bộ, backup. Chỉ số giả.
import { describe, expect, it } from 'vitest';
import { goldenState } from '../test/fixtures';
import type { RecurringRule } from '../types/finance';
import { getRangeReport, getWalletBalance } from '../utils/accountingEngine';
import { legacyFields } from '../utils/recurrence';
import { makeBackup, mergeBackupData, verifyBackup } from './backup';
import { emptyMeta } from './model';
import type { Core } from './mutations';
import { markSynced, pendingCount, softDeleteTransaction } from './mutations';
import { billAlerts, billItems, deleteRule, generateDue, MAX_CREATE_PER_RUN, missingDates, payBill, restoreRule, ruleTxId, saveRule, setRuleActive, validateRule } from './recurring';
import { applyResponse, buildBatch, markAllPending, mergePulled } from './sync';
import { KeyValueStorage, MemoryKv } from './storage';

const NOW = '2026-05-20T09:00:00+07:00';
const TODAY = '2026-05-20';
const core = (): Core => ({ data: { ...goldenState(), recurring: [] }, meta: emptyMeta() });

const rule = (over: Partial<RecurringRule> = {}): RecurringRule => {
  const r: RecurringRule = {
    id: 'rule_a', kind: 'RULE', type: 'EXPENSE', amount: 3_000_000, category: 'Nhà ở', walletId: 'BANK', note: 'Tiền nhà',
    freq: 'MONTH', interval: 1, startDate: '2026-03-05', dayOfMonth: 5, startMonth: '2026-03', active: true, remindDays: 3,
    updatedAt: NOW, isDeleted: false, ...over,
  };
  return { ...r, ...legacyFields(r) };
};
const withRule = (c: Core, r: RecurringRule): Core => {
  const s = saveRule(c, r, TODAY, NOW);
  expect(s.errors).toEqual([]);
  return s.core;
};
const live = (c: Core) => c.data.transactions.filter((t) => t.recurringRuleId && !t.isDeleted);

describe('generateDue', () => {
  it('bù mọi kỳ đã lỡ đúng một lần, id tất định, đúng hũ, đúng nguồn', () => {
    const c0 = withRule(core(), rule());
    const g = generateDue(c0, TODAY, NOW);
    expect(g.created).toEqual(['rec_rule_a_2026-03-05', 'rec_rule_a_2026-04-05', 'rec_rule_a_2026-05-05']);
    const txs = live(g.core).sort((a, b) => (a.date < b.date ? -1 : 1));
    expect(txs.map((t) => t.date)).toEqual(['2026-03-05', '2026-04-05', '2026-05-05']);
    // 'Nhà ở' → hũ cố định theo categoryJarMap
    expect(txs.every((t) => t.jarId === 'jar_fixed' && t.source === 'RECURRING' && t.isRecurring === true && t.syncStatus === 'PENDING' && t.amount === 3_000_000)).toBe(true);
    expect(g.problems).toEqual([]);
  });

  it('chạy lại, hay chạy trên "thiết bị thứ hai" với cùng quy tắc: không thêm giao dịch nào', () => {
    const c0 = withRule(core(), rule());
    const once = generateDue(c0, TODAY, NOW).core;
    const twice = generateDue(once, TODAY, '2026-05-20T10:00:00+07:00');
    expect(twice.created).toEqual([]);
    expect(twice.core).toBe(once);
    // thiết bị 2 sinh độc lập rồi gộp theo id: vẫn 3 giao dịch
    const dev2 = generateDue(c0, TODAY, '2026-05-20T11:00:00+07:00').core;
    let merged = once;
    for (const t of dev2.data.transactions.filter((x) => x.recurringRuleId)) merged = mergePulled(merged, 'Transactions', { ...t, syncStatus: undefined });
    expect(live(merged)).toHaveLength(3);
  });

  it('giao dịch đã xóa mềm không bị sinh lại; sửa riêng giao dịch đã sinh được giữ', () => {
    let c = generateDue(withRule(core(), rule()), TODAY, NOW).core;
    c = softDeleteTransaction(c, ruleTxId('rule_a', '2026-04-05'), NOW);
    const g = generateDue(c, TODAY, '2026-05-20T10:00:00+07:00');
    expect(g.created).toEqual([]);
    expect(live(g.core)).toHaveLength(2);
    expect(missingDates(rule(), g.core.data, TODAY)).toEqual([]);
  });

  it('tắt quy tắc dừng sinh nhưng giữ giao dịch cũ; bật lại bù kỳ lỡ; xóa quy tắc không xóa giao dịch cũ', () => {
    let c = generateDue(withRule(core(), rule()), '2026-04-10', NOW).core;
    expect(live(c)).toHaveLength(2);
    c = setRuleActive(c, 'rule_a', false, NOW);
    expect(generateDue(c, TODAY, NOW).created).toEqual([]);
    c = setRuleActive(c, 'rule_a', true, '2026-05-20T10:00:00+07:00');
    expect(generateDue(c, TODAY, NOW).created).toEqual(['rec_rule_a_2026-05-05']);
    c = deleteRule(c, 'rule_a', '2026-05-20T11:00:00+07:00');
    expect(generateDue(c, '2026-09-01', NOW).created).toEqual([]);
    expect(live(c)).toHaveLength(2);
    c = restoreRule(c, 'rule_a', '2026-05-20T12:00:00+07:00');
    expect(c.data.recurring[0]!.isDeleted).toBe(false);
  });

  it('chưa đến startDate thì chưa sinh; endDate chặn kỳ sau', () => {
    const c0 = withRule(core(), rule({ startDate: '2026-06-05' }));
    expect(generateDue(c0, TODAY, NOW).created).toEqual([]);
    const c1 = withRule(core(), rule({ endDate: '2026-04-30' }));
    expect(generateDue(c1, TODAY, NOW).created).toEqual(['rec_rule_a_2026-03-05', 'rec_rule_a_2026-04-05']);
  });

  it('thu nhập định kỳ vào Thu, chuyển ví định kỳ không vào Thu/Chi, số dư ví đúng', () => {
    let c = core();
    c = withRule(c, rule({ id: 'rule_i', type: 'INCOME', category: 'Lương', amount: 1_000_000, startDate: '2026-05-01', walletId: 'BANK', note: '' }));
    c = withRule(c, rule({ id: 'rule_t', type: 'TRANSFER', category: 'Chuyển ví nội bộ', amount: 500_000, startDate: '2026-05-02', walletId: 'BANK', toWalletId: 'SAVINGS', note: '' }));
    const before = getWalletBalance(c.data, 'BANK');
    const beforeSav = getWalletBalance(c.data, 'SAVINGS');
    const rep0 = getRangeReport(c.data, '2026-05-01', '2026-06-01');
    const g = generateDue(c, TODAY, NOW);
    expect(g.created).toHaveLength(2);
    expect(getWalletBalance(g.core.data, 'BANK')).toBe(before + 1_000_000 - 500_000);
    expect(getWalletBalance(g.core.data, 'SAVINGS')).toBe(beforeSav + 500_000);
    const rep1 = getRangeReport(g.core.data, '2026-05-01', '2026-06-01');
    expect(rep1.income - rep0.income).toBe(1_000_000);
    expect(rep1.netExpense).toBe(rep0.netExpense);
  });

  it('chi ở ví kinh doanh không có hũ; nhóm tách theo số tiền (Ăn uống) dùng đúng hũ', () => {
    let c = withRule(core(), rule({ id: 'rule_b', walletId: 'BIZ', category: 'Phí sàn', amount: 200_000, startDate: '2026-05-10' }));
    c = withRule(c, rule({ id: 'rule_f', category: 'Ăn uống', amount: 150_000, startDate: '2026-05-11', freq: 'DAY', interval: 4 }));
    const g = generateDue(c, TODAY, NOW);
    const biz = live(g.core).find((t) => t.recurringRuleId === 'rule_b')!;
    expect(biz.jarId).toBeUndefined();
    const food = live(g.core).filter((t) => t.recurringRuleId === 'rule_f');
    expect(food.map((t) => t.date)).toEqual(['2026-05-11', '2026-05-15', '2026-05-19']);
    expect(food.every((t) => t.jarId === 'jar_guilt')).toBe(true); // ≥ 100,000đ
  });

  it('kỳ không hợp lệ (ví đã xóa) bị bỏ qua và báo vấn đề, sổ không hỏng', () => {
    let c = withRule(core(), rule());
    c = { ...c, data: { ...c.data, wallets: c.data.wallets.map((w) => (w.id === 'BANK' ? { ...w, isDeleted: true } : w)) } };
    const g = generateDue(c, TODAY, NOW);
    expect(g.created).toEqual([]);
    expect(g.problems).toHaveLength(1);
    expect(g.problems[0]).toMatchObject({ ruleId: 'rule_a', count: 3 });
  });

  it('quy tắc mỗi ngày từ nhiều năm trước bị chặn trần mỗi lần chạy, lần sau chạy tiếp', () => {
    const c0 = withRule(core(), rule({ freq: 'DAY', interval: 1, startDate: '2020-01-01', amount: 1000, category: 'Cafe' }));
    const g1 = generateDue(c0, TODAY, NOW);
    expect(g1.created).toHaveLength(MAX_CREATE_PER_RUN);
    expect(g1.capped).toBe(true);
    const g2 = generateDue(g1.core, TODAY, NOW);
    expect(g2.created).toHaveLength(MAX_CREATE_PER_RUN);
  });

  it('mọi giao dịch sinh ra vào hàng đợi đồng bộ và lô gửi đủ cả quy tắc lẫn giao dịch (quy tắc đi trước)', () => {
    const g = generateDue(withRule(core(), rule()), TODAY, NOW);
    expect(pendingCount(g.core.meta)).toBe(4);
    const b = buildBatch(g.core);
    expect(b.push.Recurring).toHaveLength(1);
    expect(b.push.Transactions).toHaveLength(3);
    expect(b.items.findIndex((i) => i.entity === 'Recurring')).toBeLessThan(b.items.findIndex((i) => i.entity === 'Transactions'));
    expect(b.push.Recurring![0]).toMatchObject({ id: 'rule_a', freq: 'MONTH', interval: 1, startDate: '2026-03-05', dayOfMonth: 5, startMonth: '2026-03', active: true });
  });
});

describe('validateRule / saveRule', () => {
  it('từ chối: số tiền, chu kỳ, ngày, loại ADVANCE, hóa đơn không phải chi, chuyển ví thiếu ví đích, thẻ tín dụng chưa bật', () => {
    const c = core();
    const bad = (over: Partial<RecurringRule>) => validateRule(rule(over), c.data, TODAY, NOW);
    expect(bad({ amount: 0 })).not.toEqual([]);
    expect(bad({ amount: 1.5 })).not.toEqual([]);
    expect(bad({ interval: 0 })).not.toEqual([]);
    expect(bad({ interval: 366 })).not.toEqual([]);
    expect(bad({ startDate: '2026-02-30' })).not.toEqual([]);
    expect(bad({ endDate: '2026-01-01' })).not.toEqual([]);
    expect(bad({ type: 'ADVANCE' })).not.toEqual([]);
    expect(bad({ kind: 'BILL', type: 'INCOME' })).not.toEqual([]);
    expect(bad({ type: 'TRANSFER', toWalletId: undefined, category: '' })).not.toEqual([]);
    expect(bad({ walletId: 'KHONG_CO' })).not.toEqual([]);
    expect(bad({ remindDays: 31 })).not.toEqual([]);
    expect(bad({ category: ' ' })).not.toEqual([]);
    const noCard = { ...c.data, config: { ...c.data.config, hasCreditCard: false } };
    expect(validateRule(rule({ walletId: 'CARD' }), noCard, TODAY, NOW)).not.toEqual([]);
    expect(bad({})).toEqual([]);
  });
  it('lưu giữ legacy fields và tăng updatedAt, không lùi', () => {
    let c = saveRule(core(), rule({ startDate: '2026-03-31', updatedAt: NOW }), TODAY, NOW).core;
    expect(c.data.recurring[0]).toMatchObject({ dayOfMonth: 31, startMonth: '2026-03' });
    c = saveRule(c, { ...c.data.recurring[0]!, amount: 4_000_000 }, TODAY, NOW).core; // cùng 'now' → updatedAt phải nhích
    expect(Date.parse(c.data.recurring[0]!.updatedAt)).toBeGreaterThan(Date.parse(NOW));
  });
  it('sửa số tiền chỉ ảnh hưởng kỳ chưa sinh', () => {
    let c = generateDue(withRule(core(), rule()), '2026-04-10', NOW).core;
    c = saveRule(c, { ...c.data.recurring[0]!, amount: 3_500_000 }, TODAY, NOW).core;
    const g = generateDue(c, TODAY, NOW);
    const by = (d: string) => g.core.data.transactions.find((t) => t.id === ruleTxId('rule_a', d))!.amount;
    expect([by('2026-03-05'), by('2026-04-05'), by('2026-05-05')]).toEqual([3_000_000, 3_000_000, 3_500_000]);
  });
});

describe('hóa đơn', () => {
  const bill = (over: Partial<RecurringRule> = {}) => rule({ id: 'bill_e', kind: 'BILL', category: 'Điện nước', amount: 800_000, startDate: '2026-04-22', remindDays: 3, note: 'Tiền điện', ...over });
  it('hóa đơn không tự sinh giao dịch; hiện quá hạn / sắp đến hạn / hôm nay', () => {
    const c = withRule(core(), bill());
    expect(generateDue(c, TODAY, NOW).created).toEqual([]);
    const items = billItems(c.data, TODAY);
    expect(items.map((i) => [i.dueDate, i.status])).toEqual([['2026-04-22', 'OVERDUE'], ['2026-05-22', 'SOON']]);
    expect(billAlerts(items)).toEqual({ overdue: 1, due: 0, soon: 1 });
    const d = billItems(c.data, '2026-05-22').map((i) => [i.dueDate, i.status]);
    expect(d).toEqual([['2026-04-22', 'OVERDUE'], ['2026-05-22', 'DUE'], ['2026-06-22', 'LATER']]);
  });
  it('trả hóa đơn: số tiền thực tế, ghi đúng id theo kỳ, bấm hai lần không trùng, xóa rồi trả lại được', () => {
    let c = withRule(core(), bill());
    const r = payBill(c, 'bill_e', '2026-04-22', 912_345, '2026-05-20', TODAY, NOW);
    expect(r.ok).toBe(true);
    c = r.core;
    const t = c.data.transactions.find((x) => x.id === 'rec_bill_e_2026-04-22')!;
    expect(t).toMatchObject({ amount: 912_345, date: '2026-05-20', type: 'EXPENSE', source: 'RECURRING', recurringRuleId: 'bill_e', jarId: 'jar_fixed' });
    expect(billItems(c.data, TODAY).map((i) => [i.dueDate, i.status])).toEqual([['2026-04-22', 'PAID'], ['2026-05-22', 'SOON']]);
    expect(payBill(c, 'bill_e', '2026-04-22', 1, '2026-05-20', TODAY, NOW).ok).toBe(false);
    expect(c.data.transactions.filter((x) => x.id === 'rec_bill_e_2026-04-22')).toHaveLength(1);
    c = softDeleteTransaction(c, 'rec_bill_e_2026-04-22', '2026-05-20T10:00:00+07:00');
    expect(billItems(c.data, TODAY)[0]).toMatchObject({ status: 'OVERDUE' });
    const again = payBill(c, 'bill_e', '2026-04-22', 800_000, '2026-05-20', TODAY, '2026-05-20T11:00:00+07:00');
    expect(again.ok).toBe(true);
    expect(again.core.data.transactions.filter((x) => x.id === 'rec_bill_e_2026-04-22')).toHaveLength(1);
    expect(again.core.data.transactions.find((x) => x.id === 'rec_bill_e_2026-04-22')!.isDeleted).toBe(false);
  });
  it('hóa đơn quá hạn quá 31 ngày không còn nhắc; hóa đơn tắt/xóa không hiện', () => {
    const c = withRule(core(), bill({ startDate: '2026-01-10' }));
    expect(billItems(c.data, TODAY).filter((i) => i.status === 'OVERDUE').map((i) => i.dueDate)).toEqual(['2026-05-10']); // 10/4 đã quá 31 ngày
    expect(billItems(setRuleActive(c, 'bill_e', false, NOW).data, TODAY)).toEqual([]);
  });
  it('trả hóa đơn không tồn tại bị từ chối', () => {
    expect(payBill(core(), 'x', '2026-05-01', 1000, TODAY, TODAY, NOW).ok).toBe(false);
  });
});

describe('đồng bộ & backup', () => {
  it('server trả Recurring: bản mới hơn thắng, bản PENDING mới hơn giữ; null/rỗng ở trường tùy chọn bị bỏ', () => {
    let c = withRule(core(), rule());
    const local = c.data.recurring[0]!;
    c = markSynced(c, 'Recurring', 'rule_a');
    const fromServer = { ...local, amount: 9_000_000, updatedAt: '2030-01-01T00:00:00+07:00', endDate: '', endMonth: '', toWalletId: null, jarId: '', serverSeq: 7 };
    const m = mergePulled(c, 'Recurring', fromServer);
    expect(m.data.recurring[0]).toMatchObject({ amount: 9_000_000 });
    expect('endDate' in m.data.recurring[0]!).toBe(false);
    expect('serverSeq' in m.data.recurring[0]!).toBe(false);
    const stale = mergePulled(m, 'Recurring', { ...local, amount: 1, updatedAt: '2020-01-01T00:00:00+07:00' });
    expect(stale.data.recurring[0]!.amount).toBe(9_000_000);
    // phản hồi SYNC_ALL: accepted → hết pending
    const sent = buildBatch(withRule(core(), rule())).items;
    const after = applyResponse(withRule(core(), rule()), sent, { accepted: [{ entity: 'Recurring', id: 'rule_a' }], rejected: [], conflicts: [], pull: {}, cursor: 3, hasMore: false });
    expect(pendingCount(after.meta)).toBe(0);
  });
  it('markAllPending có Recurring; backup khứ hồi, gộp và dữ liệu cũ thiếu recurring vẫn đọc được', async () => {
    const c = withRule(core(), rule());
    expect(markAllPending(c).meta.pending.Recurring).toEqual(['rule_a']);
    const f = await makeBackup(c.data, NOW);
    const v = await verifyBackup(JSON.stringify(f));
    expect(v.ok && v.file.data.recurring).toHaveLength(1);
    const merged = mergeBackupData(core().data, c.data);
    expect(merged.recurring).toHaveLength(1);
    const kv = new MemoryKv();
    const { recurring: _r, ...old } = c.data;
    void _r;
    kv.setItem('cfo.data.v4', JSON.stringify({ schemaVersion: 4, data: old }));
    expect(new KeyValueStorage(kv).load().data!.recurring).toEqual([]);
  });
});
