import { describe, expect, it } from 'vitest';
import { goldenState, tx } from '../test/fixtures';
import { elapsedDays, sliceTotals, splitRange } from './report';
import { topExpenseCategories } from './topCategories';

describe('chia kỳ báo cáo', () => {
  it('tháng 12/2026 (1/12 là thứ Ba): tuần theo thứ Hai, cắt biên kỳ', () => {
    expect(splitRange('MONTH', '2026-12-01', '2027-01-01').map((s) => s.label)).toEqual(['1-6', '7-13', '14-20', '21-27', '28-31']);
  });
  it('kỳ bắt đầu giữa tuần và kết thúc sớm', () => {
    const s = splitRange('MONTH', '2026-11-05', '2026-12-05');
    expect(s[0]).toMatchObject({ from: '2026-11-05', to: '2026-11-09', label: '5-8' });
    expect(s[s.length - 1]).toMatchObject({ to: '2026-12-05', label: '30-4' });
  });
  it('quý và năm chia theo tháng', () => {
    expect(splitRange('QUARTER', '2026-10-01', '2027-01-01').map((s) => s.label)).toEqual(['T10', 'T11', 'T12']);
    expect(splitRange('YEAR', '2026-01-01', '2027-01-01')).toHaveLength(12);
  });
  it('thu chi từng khoảng cộng lại bằng cả kỳ', () => {
    const st = goldenState();
    st.transactions = [
      tx({ id: 'r1', date: '2026-12-02', type: 'EXPENSE', amount: 100, walletId: 'BANK' }),
      tx({ id: 'r2', date: '2026-12-09', type: 'EXPENSE', amount: 50, walletId: 'BANK' }),
      tx({ id: 'r3', date: '2026-12-09', type: 'INCOME', amount: 400, walletId: 'BANK', category: 'Lương' }),
    ];
    const t = sliceTotals(st, splitRange('MONTH', '2026-12-01', '2027-01-01'));
    expect(t.map((x) => x.expense)).toEqual([100, 50, 0, 0, 0]);
    expect(t.reduce((s, x) => s + x.net, 0)).toBe(250);
  });
  it('trung bình hàng ngày chia theo số ngày đã qua, không vượt cả kỳ', () => {
    expect(elapsedDays('2026-12-01', '2027-01-01', '2026-12-14')).toBe(14);
    expect(elapsedDays('2026-11-01', '2026-12-01', '2026-12-14')).toBe(30);
  });
  it('nhóm thu nhiều nhất không tính hoàn tiền', () => {
    const st = goldenState();
    st.transactions = [
      tx({ id: 'i1', date: '2026-12-02', type: 'INCOME', amount: 900, walletId: 'BANK', category: 'Lương' }),
      tx({ id: 'i2', date: '2026-12-03', type: 'INCOME', amount: 100, walletId: 'BANK', category: 'Hoàn tiền' }),
    ];
    expect(topExpenseCategories(st, '2026-12-01', '2027-01-01', 5, 'INCOME').items).toEqual([{ name: 'Lương', amount: 900, pct: 100 }]);
  });
});
