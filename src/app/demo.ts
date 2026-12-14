// Dữ liệu MẪU GIẢ để xem thử app (nút "Nạp dữ liệu mẫu"). Không phải số thật của chủ sở hữu.
import type { Fund, FundMove, Transaction, Trip, Wallet } from '../types/finance';
import type { AppData } from './model';
import { defaultConfig, defaultJarConfigs, FUND_NAMES } from './model';
import { addDays, getPeriod } from '../utils/dateUtils';

export function demoData(today: string, now: string): AppData {
  const month = today.slice(0, 7);
  const w = (id: string, name: string, type: Wallet['type'], openingBalance: number, sortOrder: number): Wallet =>
    ({ id, name, type, openingBalance, includeInNetWorth: type !== 'BUSINESS', isArchived: false, sortOrder, updatedAt: now, isDeleted: false });
  const wallets = [
    w('demo_bank', 'Ngân hàng (mẫu)', 'BANK', 20_000_000, 1), w('demo_cash', 'Tiền mặt (mẫu)', 'CASH', 800_000, 2),
    w('demo_save', 'Tiết kiệm (mẫu)', 'SAVINGS', 60_000_000, 3), w('demo_biz', 'Kinh doanh (mẫu)', 'BUSINESS', 1_000_000, 4),
  ];
  const fund = (id: Fund['id'], openingBalance: number, extra: Partial<Fund> = {}): Fund =>
    ({ id, name: FUND_NAMES[id], openingBalance, locked: id === 'fund_emergency', updatedAt: now, isDeleted: false, ...extra });
  const funds = [
    fund('fund_biz_capital', 4_000_000, { goalAmount: 30_000_000, goalStartDate: addDays(today, -60), monthlyContribution: 5_000_000 }),
    fund('fund_travel', 2_000_000, { monthlyContribution: 2_000_000 }),
    fund('fund_emergency', 40_000_000),
  ];
  const start = getPeriod(today, 1).start;
  const mk = (n: number, offset: number, type: Transaction['type'], amount: number, category: string, walletId: string, jarId?: Transaction['jarId']): Transaction => {
    const date = addDays(today, -offset) < start ? start : addDays(today, -offset);
    return { id: `demo_t${n}`, date, type, amount, category, walletId, jarId, note: '', source: 'MANUAL', syncStatus: 'PENDING', createdAt: now, updatedAt: now, isDeleted: false };
  };
  const transactions: Transaction[] = [
    mk(1, 11, 'INCOME', 40_000_000, 'Lương', 'demo_bank'),
    mk(2, 10, 'EXPENSE', 8_000_000, 'Nhà ở', 'demo_bank', 'jar_fixed'),
    mk(3, 6, 'EXPENSE', 230_000, 'Đi chợ', 'demo_cash', 'jar_fixed'),
    mk(4, 5, 'EXPENSE', 55_000, 'Cafe', 'demo_cash', 'jar_guilt'),
    mk(5, 3, 'EXPENSE', 250_000, 'Ăn uống', 'demo_bank', 'jar_guilt'),
    mk(6, 2, 'EXPENSE', 80_000, 'Ăn uống', 'demo_cash', 'jar_fixed'),
    mk(7, 1, 'EXPENSE', 650_000, 'Đồ nghề sở thích', 'demo_bank', 'jar_guilt'),
    mk(8, 1, 'INCOME', 3_200_000, 'Bán hàng', 'demo_biz'),
    mk(9, 0, 'EXPENSE', 45_000, 'Cafe', 'demo_cash', 'jar_guilt'),
  ];
  // 5 kỳ trước (số giả, có biến động để xem báo cáo so sánh)
  const seed: Array<[number, number, number, number]> = [[41, 9, 4, 3], [43, 8, 14, 5], [40, 8, 5, 12], [42, 8, 7, 4], [40, 8, 6, 3]];
  seed.forEach(([sal, rent, guilt, trav], i) => {
    const base = addDays(start, -30 * (i + 1) - 3);
    const m = (n: number, off: number, type: Transaction['type'], amount: number, category: string, walletId: string, jarId?: Transaction['jarId'], fundId?: Transaction['fundId']): Transaction =>
      ({ id: `demo_h${i}_${n}`, date: addDays(base, off), type, amount, category, walletId, jarId, fundId, note: '', source: 'MANUAL', syncStatus: 'PENDING', createdAt: now, updatedAt: now, isDeleted: false });
    transactions.push(m(1, 4, 'INCOME', sal * 1_000_000, 'Lương', 'demo_bank'), m(2, 5, 'EXPENSE', rent * 1_000_000, 'Nhà ở', 'demo_bank', 'jar_fixed'),
      m(3, 8, 'EXPENSE', 2_100_000, 'Đi chợ', 'demo_cash', 'jar_fixed'), m(4, 12, 'EXPENSE', guilt * 1_000_000, 'Quà tặng', 'demo_bank', 'jar_guilt'),
      m(5, 15, 'EXPENSE', 1_900_000, 'Cafe', 'demo_cash', 'jar_guilt'), m(6, 20, 'EXPENSE', trav * 1_000_000, 'Du lịch', 'demo_bank', undefined, 'fund_travel'));
  });
  const fundMoves: FundMove[] = [
    { id: 'demo_fm1', date: addDays(today, -9) < start ? start : addDays(today, -9), fundId: 'fund_biz_capital', direction: 'IN', amount: 5_000_000, walletId: 'demo_bank', note: '', source: 'MANUAL', updatedAt: now, isDeleted: false },
  ];
  const trips: Trip[] = [{ id: 'demo_trip', name: 'Chuyến mẫu', budget: 12_000_000, startDate: addDays(today, 60), status: 'PLANNED', updatedAt: now, isDeleted: false }];
  const jarConfigs = defaultJarConfigs(month, now).map((j) => ({ ...j, monthlyLimit: j.jarId === 'jar_fixed' ? 15_000_000 : 6_000_000 }));
  return { wallets, funds, fundMoves, transactions, jarConfigs, trips, recurring: [], config: { ...defaultConfig(today), incomeBase: 40_000_000, essentialMonthlyCost: 25_000_000, defaultWalletId: 'demo_bank', defaultBizWalletId: 'demo_biz' } };
}
