import { describe, expect, it } from 'vitest';
import { goldenState, tx } from '../test/fixtures';
import { buildComparison, listPeriods } from './compare';

const st = () => {
  const s = goldenState();
  s.transactions = [
    tx({ id: 'a1', date: '2026-01-05', type: 'INCOME', amount: 40_000_000, walletId: 'BANK', category: 'Lương' }),
    tx({ id: 'a2', date: '2026-01-10', type: 'EXPENSE', amount: 10_000_000, walletId: 'BANK', category: 'Nhà ở', jarId: 'jar_fixed' }),
    tx({ id: 'a3', date: '2026-02-10', type: 'EXPENSE', amount: 30_000_000, walletId: 'BANK', category: 'Quà tặng', jarId: 'jar_guilt' }),
    tx({ id: 'a4', date: '2026-02-11', type: 'EXPENSE', amount: 2_000_000, walletId: 'BANK', category: 'Du lịch', fundId: 'fund_travel' }),
    tx({ id: 'a5', date: '2026-03-01', type: 'EXPENSE', amount: 10_000_000, walletId: 'BANK', category: 'Nhà ở', jarId: 'jar_fixed' }),
    tx({ id: 'a6', date: '2026-03-02', type: 'EXPENSE', amount: 5_000_000, walletId: 'BIZ', category: 'Nguyên liệu' }), // ví kinh doanh: không tính
    tx({ id: 'a7', date: '2026-03-03', type: 'TRANSFER', amount: 7_000_000, walletId: 'BANK', toWalletId: 'SAVINGS', category: 'Gửi tiết kiệm' }), // không tính
    tx({ id: 'a8', date: '2026-01-12', type: 'EXPENSE', amount: 1_000_000, walletId: 'BANK', category: 'Quà tặng', jarId: 'jar_guilt', isDeleted: true }),
  ];
  return s;
};

describe('so sánh kỳ', () => {
  it('liệt kê kỳ từ tháng có dữ liệu đầu tiên đến kỳ hiện tại', () => {
    expect(listPeriods(st(), '2026-03-20').map((p) => p.key)).toEqual(['2026-01', '2026-02', '2026-03']);
    expect(listPeriods({ ...st(), transactions: [] }, '2026-03-20')).toEqual([]);
  });
  it('thu/chi/hũ/quỹ từng kỳ; ví kinh doanh, chuyển ví và giao dịch đã xóa không tính', () => {
    const c = buildComparison(st(), '2026-04-10');
    const [jan, feb, mar] = c.rows;
    expect(jan).toMatchObject({ income: 40_000_000, expense: 10_000_000, net: 30_000_000, jarFixed: 10_000_000, jarGuilt: 0 });
    expect(feb).toMatchObject({ income: 0, expense: 32_000_000, jarGuilt: 30_000_000, travel: 2_000_000 });
    expect(mar).toMatchObject({ expense: 10_000_000 });
    expect(c.rows.at(-1)!.partial).toBe(true); // 04/2026 đang chạy dở
  });
  it('thống kê chỉ tính kỳ đã khép; cờ vượt trung bình +15%', () => {
    const c = buildComparison(st(), '2026-04-10');
    expect(c.stats.months).toBe(3);
    expect(c.stats.avgExpense).toBe(17_333_333);
    expect(c.stats.medianExpense).toBe(10_000_000);
    expect(c.stats.maxExpenseKey).toBe('2026-02');
    expect(c.stats.minExpenseKey).toBe('2026-01');
    expect(c.aboveAvg).toEqual(['2026-02']);
  });
  it('bảng danh mục: sắp theo tổng giảm dần, perMonth theo thứ tự kỳ', () => {
    const c = buildComparison(st(), '2026-04-10', { topCategories: 2 });
    expect(c.categories.map((x) => x.name)).toEqual(['Quà tặng', 'Nhà ở']);
    expect(c.categories[0]!.perMonth).toEqual([0, 30_000_000, 0, 0]);
    expect(c.categories[1]!.total).toBe(20_000_000);
  });
});
