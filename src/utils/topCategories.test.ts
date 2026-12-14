import { describe, expect, it } from 'vitest';
import { goldenState, tx } from '../test/fixtures';
import { topExpenseCategories } from './topCategories';

describe('chi tiêu nhiều nhất', () => {
  it('sắp theo số tiền, tính % trên tổng, bỏ ví kinh doanh và khoản loại khỏi báo cáo', () => {
    const s = goldenState();
    s.transactions = [
      tx({ id: 'k1', date: '2026-03-01', type: 'EXPENSE', amount: 600, walletId: 'BANK', category: 'Nhà ở' }),
      tx({ id: 'k2', date: '2026-03-02', type: 'EXPENSE', amount: 300, walletId: 'BANK', category: 'Ăn uống' }),
      tx({ id: 'k3', date: '2026-03-02', type: 'EXPENSE', amount: 100, walletId: 'CASH', category: 'Cafe' }),
      tx({ id: 'k4', date: '2026-03-02', type: 'EXPENSE', amount: 9999, walletId: 'BIZ', category: 'Nguyên liệu' }),
      tx({ id: 'k5', date: '2026-03-02', type: 'EXPENSE', amount: 9999, walletId: 'BANK', category: 'Quà tặng', excludeFromReport: true }),
      tx({ id: 'k6', date: '2026-04-02', type: 'EXPENSE', amount: 5, walletId: 'BANK', category: 'Cafe' }),
    ];
    const r = topExpenseCategories(s, '2026-03-01', '2026-04-01', 2);
    expect(r.total).toBe(1000);
    expect(r.items).toEqual([{ name: 'Nhà ở', amount: 600, pct: 60 }, { name: 'Ăn uống', amount: 300, pct: 30 }]);
  });
  it('khoảng không có chi: rỗng', () => {
    expect(topExpenseCategories(goldenState(), '2030-01-01', '2030-02-01', 3)).toEqual({ items: [], total: 0 });
  });
});
