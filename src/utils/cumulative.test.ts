import { describe, expect, it } from 'vitest';
import { goldenState, tx } from '../test/fixtures';
import { averageCumulative, cumulate, dailyAmounts } from './cumulative';

const st = () => {
  const s = goldenState();
  s.transactions = [
    tx({ id: 'c1', date: '2026-03-01', type: 'EXPENSE', amount: 100, walletId: 'BANK' }),
    tx({ id: 'c2', date: '2026-03-03', type: 'EXPENSE', amount: 50, walletId: 'BANK' }),
    tx({ id: 'c3', date: '2026-03-03', type: 'INCOME', amount: 20, walletId: 'BANK', category: 'Hoàn tiền' }),
    tx({ id: 'c4', date: '2026-03-02', type: 'INCOME', amount: 1000, walletId: 'BANK', category: 'Lương' }),
    tx({ id: 'c5', date: '2026-03-02', type: 'EXPENSE', amount: 999, walletId: 'BIZ' }), // ví kinh doanh: bỏ
    tx({ id: 'c6', date: '2026-03-02', type: 'EXPENSE', amount: 999, walletId: 'BANK', excludeFromReport: true }),
    tx({ id: 'c7', date: '2026-03-02', type: 'EXPENSE', amount: 999, walletId: 'BANK', isDeleted: true }),
    tx({ id: 'c8', date: '2026-04-01', type: 'EXPENSE', amount: 7, walletId: 'BANK' }), // ngoài kỳ
  ];
  return s;
};

describe('lũy kế theo ngày', () => {
  it('chi ròng từng ngày, bỏ ví kinh doanh, khoản loại khỏi báo cáo và đã xóa', () => {
    expect(dailyAmounts(st(), '2026-03-01', '2026-03-05', 'EXPENSE')).toEqual([100, 0, 30, 0]);
  });
  it('thu không tính hoàn tiền', () => {
    expect(dailyAmounts(st(), '2026-03-01', '2026-03-05', 'INCOME')).toEqual([0, 1000, 0, 0]);
  });
  it('cộng dồn và trung bình các kỳ, kỳ ngắn giữ giá trị cuối', () => {
    expect(cumulate([1, 2, 3])).toEqual([1, 3, 6]);
    expect(averageCumulative([[10, 0, 0], [0, 10]], 3)).toEqual([5, 10, 10]);
    expect(averageCumulative([], 2)).toEqual([0, 0]);
  });
});
