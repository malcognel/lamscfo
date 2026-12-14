import { describe, expect, it } from 'vitest';
import { goldenState, tx } from '../test/fixtures';
import type { Period } from '../types/finance';
import { avgSpentPrev, buildBudget, daysElapsedIn, jarForBudget } from './budget';

const P: Period = { key: '2026-12', start: '2026-12-01', endExclusive: '2027-01-01', totalDays: 31 };

const state = () => {
  const s = goldenState();
  s.config = { ...s.config, categoryJarMap: { 'Nhà ở': 'jar_fixed', Cafe: 'jar_guilt' }, categoryBudgets: { 'Nhà ở': 1000, Cafe: 400, 'Đi chợ': 0 } };
  s.transactions = [
    tx({ id: 'b1', date: '2026-12-02', type: 'EXPENSE', amount: 700, walletId: 'BANK', category: 'Nhà ở' }),
    tx({ id: 'b2', date: '2026-12-03', type: 'EXPENSE', amount: 150, walletId: 'BANK', category: 'Cafe' }),
    tx({ id: 'b3', date: '2026-12-03', type: 'EXPENSE', amount: 90, walletId: 'BANK', category: 'Giải trí' }),
    tx({ id: 'b4', date: '2026-12-03', type: 'EXPENSE', amount: 9999, walletId: 'BIZ', category: 'Cafe' }),
    tx({ id: 'b5', date: '2026-11-30', type: 'EXPENSE', amount: 5, walletId: 'BANK', category: 'Cafe' }),
  ];
  return s;
};

describe('ngân sách theo nhóm', () => {
  it('đếm ngày đã qua theo kỳ', () => {
    expect(daysElapsedIn(P, '2026-11-20')).toBe(0);
    expect(daysElapsedIn(P, '2026-12-01')).toBe(1);
    expect(daysElapsedIn(P, '2026-12-10')).toBe(10);
    expect(daysElapsedIn(P, '2027-02-01')).toBe(31);
  });
  it('hũ: chỉ nhóm gán jar_fixed là cố định, còn lại tính như hưởng thụ', () => {
    const c = state().config;
    expect(jarForBudget('Nhà ở', c)).toBe('jar_fixed');
    expect(jarForBudget('Cafe', c)).toBe('jar_guilt');
    expect(jarForBudget('Nhóm lạ', c)).toBe('jar_guilt');
  });
  it('tổng, còn lại, chi mỗi ngày; bỏ hạn mức 0, ví kinh doanh và chi kỳ khác', () => {
    const b = buildBudget(state(), P, '2026-12-10');
    expect(b.rows.map((r) => r.category)).toEqual(['Nhà ở', 'Cafe']);
    expect(b.totalLimit).toBe(1400);
    expect(b.totalSpent).toBe(850);
    expect(b.remaining).toBe(550);
    expect(b.daysLeft).toBe(21);
    expect(b.perDay).toBe(26); // floor(550 / 21)
    expect(b.pctDay).toBe(32);
    expect(b.unbudgeted).toEqual([{ name: 'Giải trí', amount: 90, pct: 10 }]);
  });
  it('cố định chỉ đỏ khi vượt; hưởng thụ đỏ khi chạy nhanh hơn thời gian quá 15 điểm', () => {
    const s = state();
    const b = buildBudget(s, P, '2026-12-10');
    const house = b.rows.find((r) => r.category === 'Nhà ở')!;
    const cafe = b.rows.find((r) => r.category === 'Cafe')!;
    expect(house.level).toBe('OK'); // 70% nhưng hũ cố định chỉ đỏ khi vượt
    expect(cafe.pct).toBe(38);
    expect(cafe.level).toBe('OK'); // 37.5% đã tiêu so với 32% ngày: lệch 5 điểm
    s.transactions.push(tx({ id: 'b6', date: '2026-12-04', type: 'EXPENSE', amount: 100, walletId: 'BANK', category: 'Cafe' }));
    const b2 = buildBudget(s, P, '2026-12-10');
    expect(b2.rows.find((r) => r.category === 'Cafe')!.level).toBe('WARN'); // 62.5% so với 32%
    s.transactions.push(tx({ id: 'b7', date: '2026-12-05', type: 'EXPENSE', amount: 200, walletId: 'BANK', category: 'Cafe' }));
    const b3 = buildBudget(s, P, '2026-12-10');
    expect(b3.rows.find((r) => r.category === 'Cafe')).toMatchObject({ spent: 450, remaining: -50, level: 'OVER' });
  });
  it('gợi ý hạn mức: trung bình 3 kỳ trước', () => {
    const s = state();
    s.transactions = [
      tx({ id: 'a1', date: '2026-11-05', type: 'EXPENSE', amount: 300, walletId: 'BANK', category: 'Cafe' }),
      tx({ id: 'a2', date: '2026-10-05', type: 'EXPENSE', amount: 600, walletId: 'BANK', category: 'Cafe' }),
      tx({ id: 'a3', date: '2026-12-05', type: 'EXPENSE', amount: 9000, walletId: 'BANK', category: 'Cafe' }),
    ];
    expect(avgSpentPrev(s, 'Cafe', '2026-12-10')).toBe(300); // (300 + 600 + 0) / 3, bỏ kỳ đang chạy
  });
  it('chưa có ngân sách: rỗng, không chia cho 0', () => {
    const s = goldenState();
    const b = buildBudget(s, P, '2026-12-10');
    expect(b).toMatchObject({ rows: [], totalLimit: 0, remaining: 0, perDay: 0 });
  });
});
