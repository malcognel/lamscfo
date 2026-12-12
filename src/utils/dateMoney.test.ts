import { describe, expect, it } from 'vitest';
import { computeCogs } from './accountingEngine';
import { daysElapsedInPeriod, getPeriod, nextPaydays, paydaysBetween, todayInSaigon, nowIsoSaigon, addDays, daysBetween } from './dateUtils';
import { formatVnd, formatVndShort, parseVndAmount } from './moneyParser';
import { scrubPII } from './scrubPII';

describe('F.6 kỳ báo cáo', () => {
  it('tháng lịch', () => expect(getPeriod('2026-02-15', 1)).toEqual({ key: '2026-02', start: '2026-02-01', endExclusive: '2026-03-01', totalDays: 28 }));
  it('monthStartDay=25, ngày 10/12 → kỳ 2026-11', () =>
    expect(getPeriod('2026-12-10', 25)).toEqual({ key: '2026-11', start: '2026-11-25', endExclusive: '2026-12-25', totalDays: 30 }));
  it('monthStartDay=25, ngày 25/12 → kỳ 2026-12', () => expect(getPeriod('2026-12-25', 25).key).toBe('2026-12'));
  it('ngày lương 31, tháng 4 → 30/04', () => expect(paydaysBetween('2026-04-01', '2026-05-01', 31)).toEqual(['2026-04-30']));
  it('ngày lương trong [01/04, 30/06)', () =>
    expect(paydaysBetween('2026-04-01', '2026-06-30', 5)).toEqual(['2026-04-05', '2026-05-05', '2026-06-05']));
  it('daysElapsed tính cả hôm nay, chặn tối đa', () => {
    const p = getPeriod('2026-04-10', 1);
    expect(daysElapsedInPeriod(p, '2026-04-10')).toBe(10);
    expect(daysElapsedInPeriod(p, '2026-06-01')).toBe(30);
    expect(daysElapsedInPeriod(p, '2026-03-31')).toBe(0);
  });
  it('monthStartDay 31 trong tháng 2 lấy ngày cuối', () => expect(getPeriod('2026-02-28', 31).start).toBe('2026-02-28'));
  it('nextPaydays sau hôm nay (> today)', () => expect(nextPaydays('2026-04-05', 2, 5)).toEqual(['2026-05-05', '2026-06-05']));
  it('Asia/Saigon', () => {
    const d = new Date('2026-04-30T18:30:00Z'); // 01:30 ngày 01/05 giờ VN
    expect(todayInSaigon(d)).toBe('2026-05-01');
    expect(nowIsoSaigon(d)).toBe('2026-05-01T01:30:00+07:00');
  });
  it('addDays/daysBetween qua năm nhuận', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(daysBetween('2026-12-31', '2027-01-02')).toBe(2);
  });
});

describe('F.3 parseVndAmount', () => {
  const ok = (s: string, amount: number, needsConfirm = false) => expect(parseVndAmount(s)).toEqual({ kind: 'OK', amount, needsConfirm });
  it('hợp lệ', () => {
    ok('55k', 55_000); ok('55 k', 55_000); ok('2tr', 2_000_000); ok('2 triệu', 2_000_000);
    ok('1tr2', 1_200_000); ok('1tr25', 1_250_000); ok('1.5tr', 1_500_000); ok('1,5tr', 1_500_000); ok('15.5tr', 15_500_000);
    ok('800 nghìn', 800_000); ok('800 ngàn', 800_000); ok('2k5', 2_500);
    ok('800.000', 800_000); ok('800,000', 800_000); ok('1.200.000đ', 1_200_000); ok('1,200,000', 1_200_000);
  });
  it('cần xác nhận', () => { ok('2 củ', 2_000_000, true); ok('3 lít', 300_000, true); });
  it('mơ hồ', () => {
    expect(parseVndAmount('500').kind).toBe('AMBIGUOUS');
    expect(parseVndAmount('1.5').kind).toBe('AMBIGUOUS');
  });
  it('từ chối', () => {
    for (const s of ['0', '-50k', 'abc', '1.500tr', '', '0k']) expect(parseVndAmount(s).kind).toBe('REJECTED');
  });
  it('luôn ra số nguyên', () => {
    for (const s of ['1tr25', '15.5tr', '2k5', '3 lít', '1tr250']) {
      const r = parseVndAmount(s);
      expect(r.kind === 'OK' && Number.isInteger(r.amount)).toBe(true);
    }
  });
  it('số lẻ dưới 1đ bị từ chối', () => expect(parseVndAmount('2k5555').kind).toBe('REJECTED'));
});

describe('F.4 COGS và hiển thị tiền', () => {
  const base = { sellingPrice: 0, materialCost: 0, packagingCost: 0, platformFeePercent: 0, fixedMonthlyCost: 0 };
  it('chuẩn', () =>
    expect(computeCogs({ ...base, sellingPrice: 250_000, materialCost: 70_000, packagingCost: 8_000, platformFeePercent: 8, fixedMonthlyCost: 3_000_000 }))
      .toEqual({ feeVnd: 20_000, unitCost: 98_000, contribution: 152_000, netMarginTenths: 608, breakEvenUnits: 20 }));
  it('lỗ', () => {
    const r = computeCogs({ ...base, sellingPrice: 100_000, materialCost: 90_000, packagingCost: 5_000, platformFeePercent: 10, fixedMonthlyCost: 1_000_000 });
    expect(r.unitCost).toBe(105_000);
    expect(r.contribution).toBe(-5_000);
    expect(r.breakEvenUnits).toBe('KHÔNG_HÒA_VỐN');
  });
  it('làm tròn nửa lên', () => {
    expect(computeCogs({ ...base, sellingPrice: 10_010, platformFeePercent: 5 }).feeVnd).toBe(501);
    expect(computeCogs({ ...base, sellingPrice: 33_333, platformFeePercent: 7.5 }).feeVnd).toBe(2_500);
  });
  it('không chi phí cố định → hòa vốn 0', () => expect(computeCogs({ ...base, sellingPrice: 100_000, materialCost: 10_000 }).breakEvenUnits).toBe(0));
  it('kiểm: 19 đơn vị chưa đủ, 20 đủ', () => { expect(19 * 152_000).toBeLessThan(3_000_000); expect(20 * 152_000).toBeGreaterThanOrEqual(3_000_000); });
  it('formatVnd', () => { expect(formatVnd(15_500_000)).toBe('15,500,000đ'); expect(formatVnd(-1_000)).toBe('-1,000đ'); });
  it('formatVndShort', () => {
    const cases: Array<[number, string]> = [[15_500_000, '15.5tr'], [15_000_000, '15tr'], [1_234_567, '1.2tr'], [1_250_000, '1.3tr'], [850_000, '850k'], [55_500, '56k'], [999, '999đ'], [999_999, '1tr']];
    for (const [n, s] of cases) expect(formatVndShort(n)).toBe(s);
  });
});

describe('scrubPII', () => {
  it('che chuỗi ≥ 12 số và SĐT, giữ số tiền', () => {
    expect(scrubPII('chuyen 123456789012 cho')).toBe('chuyen *** cho');
    expect(scrubPII('goi 0912 345 678 nhe')).toBe('goi [sđt] nhe');
    expect(scrubPII('+84 912345678')).toBe('[sđt]');
    expect(scrubPII('mua 1,200,000 va 800.000')).toBe('mua 1,200,000 va 800.000');
  });
});
