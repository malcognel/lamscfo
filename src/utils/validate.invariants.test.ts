import { describe, expect, it } from 'vitest';
import { goldenState, tx } from '../test/fixtures';
import type { FundMove, LedgerState, Transaction } from '../types/finance';
import { buildSummary, checkInvariants, getJarLimit, getJarSpent, getUnallocated, getWalletBalances, resolveJarForCategory } from './accountingEngine';
import { getPeriod } from './dateUtils';
import { CONFIRM_TEXT, validateFundMove, validateTransaction, validateWallet } from './validate';

const TODAY = '2026-04-30';
const ctx = () => ({ ...goldenState(), today: TODAY });
const codes = (t: Transaction, c = ctx()) => validateTransaction(t, c).filter((i) => i.severity === 'ERROR').map((i) => i.code);
const base = { id: 'N1', date: '2026-04-25', type: 'EXPENSE' as const, amount: 100_000, walletId: 'BANK', jarId: 'jar_guilt' as const };

describe('V1–V12', () => {
  it('giao dịch hợp lệ', () => expect(codes(tx(base))).toEqual([]));
  it('V1 số tiền', () => { expect(codes(tx({ ...base, amount: 0 }))).toContain('V1'); expect(codes(tx({ ...base, amount: 1.5 }))).toContain('V1'); expect(codes(tx({ ...base, amount: -5 }))).toContain('V1'); });
  it('V2 ngày', () => { expect(codes(tx({ ...base, date: '2026-05-01' }))).toContain('V2'); expect(codes(tx({ ...base, date: '2026-02-30' }))).toContain('V2'); });
  it('V3 chuyển khoản', () => {
    expect(codes(tx({ ...base, type: 'TRANSFER', jarId: undefined }))).toContain('V3');
    expect(codes(tx({ ...base, type: 'TRANSFER', jarId: undefined, toWalletId: 'BANK' }))).toContain('V3');
    expect(codes(tx({ ...base, toWalletId: 'CASH' }))).toContain('V3');
    expect(codes(tx({ ...base, type: 'TRANSFER', jarId: undefined, toWalletId: 'CASH' }))).toEqual([]);
  });
  it('V4 chi cá nhân cần đúng một nơi chịu', () => {
    expect(codes(tx({ ...base, jarId: undefined }))).toContain('V4');
    expect(codes(tx({ ...base, fundId: 'fund_travel' }))).toContain('V4');
    expect(codes(tx({ ...base, jarId: undefined, fundId: 'fund_travel' }))).toEqual([]);
    expect(codes(tx({ ...base, jarId: undefined, fundId: 'fund_biz_capital' }))).toContain('V4');
    expect(codes(tx({ ...base, source: 'ADJUSTMENT', jarId: undefined }))).toEqual([]);
  });
  it('V5 ví kinh doanh không có hũ', () => expect(codes(tx({ ...base, walletId: 'BIZ' }))).toContain('V5'));
  it('V6 Quỹ Dự phòng khóa cứng', () => {
    expect(codes(tx({ ...base, jarId: undefined, fundId: 'fund_emergency' }))).toContain('V6');
    expect(codes(tx({ ...base, type: 'TRANSFER', jarId: undefined, toWalletId: 'BIZ', fundId: 'fund_emergency' }))).toContain('V6');
  });
  it('V7 tất toán', () => {
    const settle = (amount: number, settlesId = 'T9') => tx({ id: 'S2', date: '2026-04-26', type: 'ADVANCE', amount, walletId: 'CASH', settlesId });
    expect(codes(settle(100_000, 'T9'))).toContain('V7'); // T9 đã tất toán đủ bởi T10
    const c = ctx();
    c.transactions = c.transactions.filter((t) => t.id !== 'T10');
    expect(codes(settle(400_000), c)).toEqual([]);
    expect(codes(settle(400_001), c)).toContain('V7');
    expect(codes(settle(1, 'khong-co'), c)).toContain('V7');
    expect(codes(settle(1, 'T10'), ctx())).toContain('V7'); // trỏ vào bản tất toán, không phải gốc
  });
  it('V8 FundMove & chuyển có quỹ', () => {
    expect(codes(tx({ ...base, type: 'TRANSFER', jarId: undefined, toWalletId: 'BIZ', fundId: 'fund_biz_capital' }))).toEqual([]);
    expect(codes(tx({ ...base, type: 'TRANSFER', jarId: undefined, toWalletId: 'CASH', fundId: 'fund_biz_capital' }))).toContain('V8');
    const mv = (p: Partial<FundMove>): FundMove => ({ id: 'M1', date: '2026-04-25', fundId: 'fund_travel', direction: 'IN', amount: 1_000, walletId: 'BANK', note: '', source: 'MANUAL', updatedAt: '', isDeleted: false, ...p });
    expect(validateFundMove(mv({}), ctx())).toEqual([]);
    expect(validateFundMove(mv({ walletId: 'BIZ' }), ctx()).map((i) => i.code)).toContain('V8');
    expect(validateFundMove(mv({ direction: 'OUT', amount: 99_000_000 }), ctx())[0]).toMatchObject({ code: 'V8', severity: 'WARN' });
  });
  it('V9 hoàn tiền phải gắn hũ/quỹ du lịch', () => {
    const r = { ...base, type: 'INCOME' as const, category: 'Hoàn tiền', jarId: undefined };
    expect(codes(tx(r))).toContain('V9');
    expect(codes(tx({ ...r, jarId: 'jar_guilt' }))).toEqual([]);
    expect(codes(tx({ ...r, fundId: 'fund_travel', tripId: 'trip_1' }))).toEqual([]);
  });
  it('V10 tripId', () => {
    expect(codes(tx({ ...base, tripId: 'trip_1' }))).toContain('V10');
    expect(codes(tx({ ...base, jarId: undefined, fundId: 'fund_travel', tripId: 'khong-co' }))).toContain('V10');
  });
  it('V11 thu nhập cá nhân không gắn hũ/quỹ', () => expect(codes(tx({ ...base, type: 'INCOME', category: 'Lương' }))).toContain('V11'));
  it('V12 không thẻ tín dụng khi P0.10 = KHÔNG', () => {
    const c = ctx();
    c.config.hasCreditCard = false;
    expect(codes(tx({ ...base, walletId: 'CARD' }), c)).toContain('V12');
    expect(validateWallet(c.wallets.find((w) => w.id === 'CARD')!, c).map((i) => i.code)).toContain('V12');
  });
  it('ví không tồn tại', () => expect(codes(tx({ ...base, walletId: 'XXX' }))).toContain('WALLET'));
  it('validateWallet: BUSINESS không net worth, âm chỉ thẻ, không số thẻ trong tên', () => {
    const c = ctx();
    const w = c.wallets[0]!;
    expect(validateWallet({ ...w, type: 'BUSINESS', includeInNetWorth: true }, c)).not.toEqual([]);
    expect(validateWallet({ ...w, openingBalance: -1 }, c)).not.toEqual([]);
    expect(validateWallet({ ...w, name: 'Visa 4111111111111111' }, c)).not.toEqual([]);
    expect(validateWallet(w, c)).toEqual([]);
  });
});

describe('Quỹ Dự phòng: giảm số dư (P0.19)', () => {
  const out = (p: Partial<FundMove> = {}): FundMove => ({ id: 'E1', date: '2026-04-25', fundId: 'fund_emergency', direction: 'OUT', amount: 1_000_000, walletId: 'SAVINGS', note: '', source: 'ADJUSTMENT', updatedAt: '', isDeleted: false, ...p });
  const v = (m: FundMove, c = ctx(), text?: string) => validateFundMove(m, c, { confirmText: text }).filter((i) => i.severity === 'ERROR').map((i) => i.code);
  it('rút thường bị chặn', () => expect(v(out({ source: 'MANUAL' }), ctx(), CONFIRM_TEXT)).toContain('V6'));
  it('điều chỉnh giảm cần gõ đúng XÁC NHẬN', () => {
    expect(v(out())).toContain('V6');
    expect(v(out(), ctx(), 'xác nhận')).toContain('V6');
    expect(v(out(), ctx(), CONFIRM_TEXT)).toEqual([]);
  });
  it('CHẶN_TUYỆT_ĐỐI: không còn đường giảm', () => {
    const c = ctx();
    c.config.emergencyAdjustPolicy = 'CHẶN_TUYỆT_ĐỐI';
    expect(v(out(), c, CONFIRM_TEXT)).toContain('V6');
  });
  it('tăng số dư luôn cho phép', () => expect(v(out({ direction: 'IN', source: 'MANUAL' }))).toEqual([]));
});

describe('Bất biến I1–I8: phát hiện vi phạm', () => {
  const codesOf = (s: LedgerState) => checkInvariants(s, TODAY).map((x) => x.code);
  it('sạch trên dữ liệu hợp lệ', () => expect(codesOf(goldenState())).toEqual([]));
  it('I3 giao dịch sai luật', () => {
    const s = goldenState();
    s.transactions.push(tx({ id: 'BAD', date: '2026-04-25', type: 'EXPENSE', amount: 5, walletId: 'BANK' }));
    expect(codesOf(s)).toContain('I3');
  });
  it('I4 tất toán vượt gốc', () => {
    const s = goldenState();
    s.transactions.push(tx({ id: 'S3', date: '2026-04-25', type: 'ADVANCE', amount: 1, walletId: 'CASH', settlesId: 'T9' }));
    expect(codesOf(s)).toContain('I4');
  });
  it('I5 dòng tiền ra khỏi Quỹ Dự phòng', () => {
    const s = goldenState();
    s.fundMoves.push({ id: 'E', date: '2026-04-25', fundId: 'fund_emergency', direction: 'OUT', amount: 1, walletId: 'SAVINGS', note: '', source: 'MANUAL', updatedAt: '', isDeleted: false });
    expect(codesOf(s)).toContain('I5');
  });
  it('I6 trùng id', () => {
    const s = goldenState();
    s.transactions.push({ ...s.transactions[0]! });
    expect(codesOf(s)).toContain('I6');
  });
  it('I6 xóa mềm không tính trùng', () => {
    const s = goldenState();
    s.transactions.push({ ...s.transactions[0]!, isDeleted: true });
    expect(codesOf(s)).not.toContain('I6');
  });
  it('I7 tiêu vào tiền quỹ → unallocated < 0 → cảnh báo đỏ', () => {
    const s = goldenState();
    s.transactions.push(tx({ id: 'BIG', date: '2026-04-29', type: 'EXPENSE', amount: 30_000_000, walletId: 'SAVINGS', jarId: 'jar_guilt' }));
    const u = getUnallocated(s);
    expect(u.amount).toBe(25_150_000 - 30_000_000);
    expect(u.red).toBe(true);
    expect(codesOf(s)).toContain('I7');
    expect(buildSummary(s, TODAY).unallocated.red).toBe(true);
  });
  it('I8 quỹ âm', () => {
    const s = goldenState();
    s.transactions.push(tx({ id: 'TR', date: '2026-04-29', type: 'EXPENSE', amount: 9_000_000, walletId: 'BANK', fundId: 'fund_travel' }));
    expect(codesOf(s)).toContain('I8');
  });
});

describe('Hạn mức theo thời điểm, hoàn tiền, xóa mềm, ADJUSTMENT', () => {
  it('đổi hạn mức giữa kỳ không làm đổi kỳ cũ', () => {
    const s = goldenState();
    s.jarConfigs.push({ id: 'jar_guilt@2026-06', jarId: 'jar_guilt', effectiveFrom: '2026-06', name: 'x', monthlyLimit: 3_000_000, updatedAt: '', isDeleted: false });
    expect(getJarLimit(s.jarConfigs, 'jar_guilt', '2026-04')).toBe(5_000_000);
    expect(getJarLimit(s.jarConfigs, 'jar_guilt', '2026-05')).toBe(5_000_000);
    expect(getJarLimit(s.jarConfigs, 'jar_guilt', '2026-06')).toBe(3_000_000);
    expect(getJarLimit(s.jarConfigs, 'jar_guilt', '2026-03')).toBeUndefined();
  });
  it('hoàn tiền giảm chi hũ; ví cộng lại', () => {
    const s = goldenState();
    s.transactions.push(tx({ id: 'R1', date: '2026-04-28', type: 'INCOME', amount: 100_000, walletId: 'BANK', category: 'Hoàn tiền', jarId: 'jar_guilt' }));
    expect(getJarSpent(s, 'jar_guilt', getPeriod(TODAY, 1))).toBe(1_250_000);
    expect(getWalletBalances(s).BANK).toBe(32_950_000);
    expect(checkInvariants(s, TODAY)).toEqual([]);
  });
  it('hoàn tiền chuyến đi trả lại quỹ du lịch', () => {
    const s = goldenState();
    s.transactions.push(tx({ id: 'R2', date: '2026-04-28', type: 'INCOME', amount: 100_000, walletId: 'BANK', category: 'Hoàn tiền', fundId: 'fund_travel', tripId: 'trip_1' }));
    expect(buildSummary(s, TODAY).funds.fund_travel).toBe(4_300_000);
    expect(checkInvariants(s, TODAY)).toEqual([]);
  });
  it('xóa mềm: giao dịch đã xóa không vào số dư/báo cáo', () => {
    const s = goldenState();
    s.transactions.find((t) => t.id === 'T2')!.isDeleted = true;
    expect(getWalletBalances(s).BANK).toBe(35_850_000);
    expect(checkInvariants(s, TODAY)).toEqual([]);
  });
  it('ADJUSTMENT: đổi số dư, không vào Thu/Chi/hũ, I2 vẫn khớp', () => {
    const s = goldenState();
    s.transactions.push(tx({ id: 'A1', date: '2026-04-29', type: 'INCOME', amount: 70_000, walletId: 'CASH', category: 'Điều chỉnh số dư', source: 'ADJUSTMENT' }));
    s.transactions.push(tx({ id: 'A2', date: '2026-04-29', type: 'EXPENSE', amount: 20_000, walletId: 'CASH', category: 'Điều chỉnh số dư', source: 'ADJUSTMENT' }));
    expect(getWalletBalances(s).CASH).toBe(550_000);
    expect(checkInvariants(s, TODAY)).toEqual([]);
  });
  it('quẹt thẻ ghi chi ngay, ví thẻ âm; trả sao kê là TRANSFER', () => {
    const s = goldenState();
    s.transactions.push(tx({ id: 'C1', date: '2026-04-29', type: 'EXPENSE', amount: 700_000, walletId: 'CARD', jarId: 'jar_fixed' }));
    expect(getWalletBalances(s).CARD).toBe(-700_000);
    expect(checkInvariants(s, TODAY)).toEqual([]);
  });
  it('Gatekeeper chi ngoài hũ: cả khoản là overage', async () => {
    const { evaluateGatekeeper } = await import('./accountingEngine');
    const g = evaluateGatekeeper(goldenState(), { amount: 1_200_000, today: TODAY });
    expect(g.overage).toBe(1_200_000);
    expect(g.triggers).toEqual(['THRESHOLD']);
    expect(g.delayBizDays).toBe(6);
  });
  it('resolveJarForCategory: quy tắc theo mức tiền, rồi ánh xạ, rồi chưa biết', () => {
    const { config } = goldenState();
    expect(resolveJarForCategory('Ăn uống', 99_999, config)).toBe('jar_fixed');
    expect(resolveJarForCategory('Ăn uống', 100_000, config)).toBe('jar_guilt');
    expect(resolveJarForCategory('Cafe', 1, config)).toBe('jar_guilt');
    expect(resolveJarForCategory('Lạ hoắc', 1, config)).toBeUndefined();
  });
});
