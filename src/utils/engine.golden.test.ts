import { describe, expect, it } from 'vitest';
import { goldenState, tx } from '../test/fixtures';
import {
  buildSummary, checkInvariants, computeDelayDays, computeEtaDate, computeTravelGap, evaluateGatekeeper, evaluateJar,
  getBizInflow, getFundBalances, getNetWorth, getPeriodReport, getReceivables, getTrajectory, getTripSpent, getUnallocated,
  getWalletBalances, getEmergencyCoverageTenths,
} from './accountingEngine';
import { getPeriod } from './dateUtils';

const TODAY = '2026-04-30';
const P = getPeriod(TODAY, 1);

describe('F.2 kết quả kỳ vọng (30/04/2026)', () => {
  const s = goldenState();
  it('số dư ví', () => {
    const b = getWalletBalances(s);
    expect(b).toEqual({ BANK: 32_850_000, CASH: 500_000, CARD: 0, SAVINGS: 52_000_000, BIZ: 2_500_000 });
  });
  it('net worth (không gồm BIZ), net worth mở đầu', () => {
    expect(getNetWorth(s)).toBe(85_350_000);
    expect(getNetWorth({ ...s, transactions: [] })).toBe(62_500_000);
  });
  it('số dư 3 quỹ + chưa phân bổ', () => {
    expect(getFundBalances(s)).toEqual({ fund_travel: 4_200_000, fund_biz_capital: 6_000_000, fund_emergency: 50_000_000 });
    expect(getUnallocated(s)).toEqual({ amount: 25_150_000, red: false });
  });
  it('thu/chi tháng 04', () => {
    const r = getPeriodReport(s, P);
    expect(r.income).toBe(30_000_000);
    expect(r.netExpense).toBe(5_150_000);
    expect(r.adjustmentsNet).toBe(0);
  });
  it('hũ chi, Burn Pace ngày 10', () => {
    const sum = buildSummary(s, TODAY);
    const [fixed, guilt] = sum.jars.map((j) => j.status) as [ReturnType<typeof evaluateJar>, ReturnType<typeof evaluateJar>];
    expect(fixed.spent).toBe(3_000_000);
    expect(guilt.spent).toBe(1_350_000);
    expect(guilt.remaining).toBe(3_650_000);
    expect(guilt.red).toBe(false);
    expect(guilt.pctSpentTenths).toBe(270);
    // Burn Pace tại ngày 10/30
    const d10 = evaluateJar({ jarId: 'jar_guilt', limit: 5_000_000, spent: 1_350_000, daysElapsed: 10, totalDays: 30 }, s.config);
    expect(d10.paceTenths).toBe(-63);
    expect(d10.red).toBe(false);
  });
  it('chi từ quỹ du lịch không vào hũ; chuyến thực chi 800,000', () => {
    expect(getTripSpent(s, 'trip_1')).toBe(800_000);
  });
  it('phải thu còn lại = 0', () => {
    expect(getReceivables(s, TODAY).total).toBe(0);
  });
  it('bizInflow 8,000,000 = 26.7% > 20% → cảnh báo', () => {
    const b = getBizInflow(s, P);
    expect(b.inflow).toBe(8_000_000);
    expect(b.ratioPermille).toBe(267);
    expect(b.warn).toBe(true);
  });
  it('bizInflow có thu thêm được miễn trần (ví dụ 5.9)', () => {
    const s2 = goldenState();
    s2.fundMoves.find((m) => m.id === 'T6')!.amount = 10_000_000;
    s2.transactions = s2.transactions.filter((t) => t.id !== 'T7');
    s2.transactions.push(tx({ id: 'X1', date: '2026-04-25', type: 'INCOME', amount: 6_000_000, walletId: 'BANK', category: 'Công' }));
    const b = getBizInflow(s2, P);
    expect(b.inflowAdj).toBe(4_000_000);
    expect(b.ratioPermille).toBe(133);
    expect(b.warn).toBe(false);
  });
  it('quỹ đạo L0 + ETA 2026-06-05, tiến độ 33.3%', () => {
    const t = getTrajectory(s, TODAY)!;
    expect(t.expected).toBe(6_000_000);
    expect(t.actual).toBe(6_000_000);
    expect(t.level).toBe('L0');
    expect(t.eta).toEqual({ kind: 'DATE', date: '2026-06-05', paydays: 2 });
    expect(t.progressPermille).toBe(333);
  });
  it('bất biến I2: ΔNW = 22,850,000', () => {
    expect(getNetWorth(s) - getNetWorth({ ...s, transactions: [] })).toBe(22_850_000);
  });
  it('Gatekeeper: mua 4,000,000 jar_guilt ngày 30/04', () => {
    const g = evaluateGatekeeper(s, { amount: 4_000_000, jarId: 'jar_guilt', today: TODAY });
    expect(g.triggers).toEqual(['THRESHOLD', 'OVER_LIMIT']);
    expect(g.jarRemainingBefore).toBe(3_650_000);
    expect(g.overage).toBe(350_000);
    expect(g.delayBizDays).toBe(2);
    expect(g.travelGap).toBe(0);
    expect(g.tripId).toBe('trip_1');
  });
  it('bất biến I1–I8 không vi phạm trên bộ vàng', () => {
    expect(checkInvariants(s, TODAY)).toEqual([]);
  });
  it('Quỹ Dự phòng đủ mấy tháng (×10)', () => {
    expect(getEmergencyCoverageTenths(s)).toBe(20); // 50tr ÷ 25tr = 2.0 tháng (số giả)
  });
});

describe('F.5 vector Burn Pace / quỹ đạo / độ trễ', () => {
  const cfg = goldenState().config;
  const jar = (spent: number, day: number, jarId: 'jar_guilt' | 'jar_fixed' = 'jar_guilt', limit = 5_000_000) =>
    evaluateJar({ jarId, limit, spent, daysElapsed: day, totalDays: 30 }, cfg);
  it('Pace đỏ', () => { const j = jar(2_500_000, 10); expect(j.paceTenths).toBe(167); expect(j.red).toBe(true); expect(j.redReason).toBe('PACE'); });
  it('chưa đủ ngày', () => { const j = jar(2_000_000, 4); expect(j.red).toBe(false); expect(j.insufficientData).toBe(true); });
  it('ngưỡng 75% đỏ', () => { const j = jar(3_750_000, 20); expect(j.red).toBe(true); expect(j.redReason).toBe('PCT'); });
  it('sát ngưỡng pace xanh', () => { const j = jar(2_250_000, 10); expect(j.paceTenths).toBe(117); expect(j.red).toBe(false); });
  it('hũ fixed vượt 1đ đỏ, đúng hạn mức xanh', () => {
    expect(jar(12_000_001, 10, 'jar_fixed', 12_000_000).red).toBe(true);
    expect(jar(12_000_000, 10, 'jar_fixed', 12_000_000).red).toBe(false);
  });
  it('chưa đặt hạn mức → không tính', () => {
    const j = evaluateJar({ jarId: 'jar_guilt', limit: undefined, spent: 1, daysElapsed: 10, totalDays: 30 }, cfg);
    expect(j.hasLimit).toBe(false); expect(j.red).toBe(false);
  });
  it('L1/L2/L3 tại 10/05', () => {
    // actual = 6,000,000 (T6) + FundMove thêm; ép actual bằng FundMove IN/OUT bổ sung
    const withActual = (actual: number) => {
      const x = goldenState();
      x.fundMoves.push({ id: 'M', date: '2026-05-06', fundId: 'fund_biz_capital', direction: actual >= 6_000_000 ? 'IN' : 'OUT', amount: Math.abs(actual - 6_000_000), walletId: 'BANK', note: '', source: 'MANUAL', updatedAt: '', isDeleted: false });
      return getTrajectory(x, '2026-05-10')!;
    };
    expect(withActual(9_000_000)).toMatchObject({ expected: 12_000_000, shortfall: 3_000_000, level: 'L1' });
    expect(withActual(8_000_000)).toMatchObject({ shortfall: 4_000_000, level: 'L2' });
    expect(withActual(5_000_000)).toMatchObject({ shortfall: 7_000_000, level: 'L3' });
    expect(withActual(12_000_000)).toMatchObject({ shortfall: 0, level: 'L0' });
  });
  it('ân hạn ngày lương: 06/05 chưa tính kỳ lương 05/05', () => {
    expect(getTrajectory(goldenState(), '2026-05-06')!.expected).toBe(6_000_000);
    expect(getTrajectory(goldenState(), '2026-05-07')!.expected).toBe(12_000_000);
  });
  it('computeDelayDays', () => {
    expect(computeDelayDays(350_000, 6_000_000)).toBe(2);
    expect(computeDelayDays(0, 6_000_000)).toBe(0);
    expect(computeDelayDays(1, 0)).toBe('KHÔNG_TÍNH_ĐƯỢC');
  });
  it('ETA: đủ vốn / không góp / lẻ / tháng ngắn / cơ bản', () => {
    expect(computeEtaDate(18_000_000, 18_000_000, 6_000_000, 5, '2026-04-30')).toEqual({ kind: 'DONE' });
    expect(computeEtaDate(18_000_000, 6_000_000, 0, 5, '2026-04-30')).toEqual({ kind: 'NO_ETA' });
    expect(computeEtaDate(18_000_000, 6_000_000, 6_000_000, 5, '2026-04-30')).toMatchObject({ date: '2026-06-05' });
    expect(computeEtaDate(12_000_001, 0, 6_000_000, 5, '2026-04-30')).toMatchObject({ date: '2026-07-05', paydays: 3 });
    expect(computeEtaDate(6_000_000, 0, 6_000_000, 31, '2026-05-31')).toMatchObject({ date: '2026-06-30' });
  });
  it('travelGap', () => {
    expect(computeTravelGap({ tripRemaining: 9_200_000, fundTravelBalance: 4_200_000, travelContribution: 0, paydaysBeforeTrip: 0, overage: 0 })).toBe(5_000_000);
  });
});
