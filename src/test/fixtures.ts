// Bộ dữ liệu GIẢ F.1 (K6). Chỉ số giả, không phải số thật của chủ sở hữu.
import type { Config, Fund, FundMove, JarConfig, LedgerState, Transaction, Trip, Wallet } from '../types/finance';

const T0 = '2026-04-01T00:00:00+07:00';

export const baseConfig: Config = {
  monthStartDay: 1, paydayDay: 5, incomeBase: 30_000_000, balanceAsOf: '2026-04-01',
  gatekeeperThreshold: 1_000_000, guiltRedPct: 75, guiltPaceRedPoints: 15, guiltPaceMinDay: 5, fixedRedPct: 100,
  anomalyThreshold: 500_000, bizCapPct: 20, paydayGraceDays: 2,
  categoryJarMap: { Cafe: 'jar_guilt', 'Nhà ở': 'jar_fixed', 'Gửi gia đình': 'jar_fixed' },
  categoryJarRules: { 'Ăn uống': { threshold: 100_000, below: 'jar_fixed', atOrAbove: 'jar_guilt' } },
  emergencyAdjustPolicy: 'GIẢM_PHẢI_GÕ_XÁC_NHẬN', essentialMonthlyCost: 25_000_000, hasCreditCard: true,
};

const wallet = (id: string, type: Wallet['type'], openingBalance: number, sortOrder: number): Wallet => ({
  id, name: id, type, openingBalance, includeInNetWorth: type !== 'BUSINESS', isArchived: false, sortOrder, updatedAt: T0, isDeleted: false,
});

export const wallets: Wallet[] = [
  wallet('BANK', 'BANK', 10_000_000, 1), wallet('CASH', 'CASH', 500_000, 2), wallet('CARD', 'CREDIT_CARD', 0, 3),
  wallet('SAVINGS', 'SAVINGS', 52_000_000, 4), wallet('BIZ', 'BUSINESS', 1_000_000, 5),
];

export const funds: Fund[] = [
  { id: 'fund_travel', name: 'Du lịch', openingBalance: 2_000_000, monthlyContribution: 3_000_000, locked: false, updatedAt: T0, isDeleted: false },
  { id: 'fund_biz_capital', name: 'Vốn', openingBalance: 0, goalAmount: 18_000_000, goalStartDate: '2026-04-01', monthlyContribution: 6_000_000, locked: false, updatedAt: T0, isDeleted: false },
  { id: 'fund_emergency', name: 'Dự phòng', openingBalance: 50_000_000, locked: true, updatedAt: T0, isDeleted: false },
];

export const jarConfigs: JarConfig[] = [
  { id: 'jar_fixed@2026-04', jarId: 'jar_fixed', effectiveFrom: '2026-04', name: 'Cố định', monthlyLimit: 12_000_000, updatedAt: T0, isDeleted: false },
  { id: 'jar_guilt@2026-04', jarId: 'jar_guilt', effectiveFrom: '2026-04', name: 'Hưởng thụ', monthlyLimit: 5_000_000, updatedAt: T0, isDeleted: false },
];

export const trips: Trip[] = [{ id: 'trip_1', name: 'Chuyến mẫu', budget: 10_000_000, startDate: '2026-07-15', status: 'PLANNED', updatedAt: T0, isDeleted: false }];

export function tx(p: Partial<Transaction> & Pick<Transaction, 'id' | 'date' | 'type' | 'amount' | 'walletId'>): Transaction {
  return { category: 'Khác', note: '', source: 'MANUAL', syncStatus: 'SYNCED', createdAt: T0, updatedAt: T0, isDeleted: false, ...p };
}

export const transactions: Transaction[] = [
  tx({ id: 'T1', date: '2026-04-05', type: 'INCOME', amount: 30_000_000, walletId: 'BANK', category: 'Lương' }),
  tx({ id: 'T2', date: '2026-04-06', type: 'EXPENSE', amount: 3_000_000, walletId: 'BANK', jarId: 'jar_fixed', category: 'Nhà ở' }),
  tx({ id: 'T3', date: '2026-04-08', type: 'EXPENSE', amount: 150_000, walletId: 'CARD', jarId: 'jar_guilt', category: 'Cafe' }),
  tx({ id: 'T4', date: '2026-04-10', type: 'EXPENSE', amount: 1_200_000, walletId: 'BANK', jarId: 'jar_guilt', category: 'Đồ nghề sở thích' }),
  tx({ id: 'T7', date: '2026-04-12', type: 'TRANSFER', amount: 2_000_000, walletId: 'BANK', toWalletId: 'BIZ', category: 'Bơm vốn' }),
  tx({ id: 'T8', date: '2026-04-13', type: 'EXPENSE', amount: 500_000, walletId: 'BIZ', category: 'Nguyên liệu KD' }),
  tx({ id: 'T9', date: '2026-04-15', type: 'ADVANCE', amount: 400_000, walletId: 'CASH', category: 'Chi hộ' }),
  tx({ id: 'T10', date: '2026-04-18', type: 'ADVANCE', amount: 400_000, walletId: 'CASH', category: 'Chi hộ', settlesId: 'T9' }),
  tx({ id: 'T11', date: '2026-04-20', type: 'TRANSFER', amount: 150_000, walletId: 'BANK', toWalletId: 'CARD', category: 'Trả sao kê' }),
  tx({ id: 'T12', date: '2026-04-22', type: 'EXPENSE', amount: 800_000, walletId: 'BANK', fundId: 'fund_travel', tripId: 'trip_1', category: 'Du lịch' }),
];

export const fundMoves: FundMove[] = [
  { id: 'T5', date: '2026-04-10', fundId: 'fund_travel', direction: 'IN', amount: 3_000_000, walletId: 'BANK', note: '', source: 'MANUAL', updatedAt: T0, isDeleted: false },
  { id: 'T6', date: '2026-04-10', fundId: 'fund_biz_capital', direction: 'IN', amount: 6_000_000, walletId: 'BANK', note: '', source: 'MANUAL', updatedAt: T0, isDeleted: false },
];

export const goldenState = (): LedgerState => structuredClone({ wallets, funds, fundMoves, transactions, jarConfigs, trips, config: baseConfig });
