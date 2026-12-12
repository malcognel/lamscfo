// Số dư ví / số dư quỹ: luôn là KẾT QUẢ TÍNH từ giao dịch (nguyên lý 1). Hàm thuần.
import type { Fund, FundId, LedgerState, Transaction, Wallet } from '../types/finance';
import { REFUND_CATEGORY } from '../types/finance';

export const live = <T extends { isDeleted: boolean }>(xs: T[]): T[] => xs.filter((x) => !x.isDeleted);

export const indexById = <T extends { id: string }>(xs: T[]): Map<string, T> => new Map(xs.map((x) => [x.id, x]));

export const isPersonalWallet = (w: Wallet | undefined): boolean => !!w && !w.isDeleted && w.includeInNetWorth;

export const isRefund = (t: Transaction): boolean => t.type === 'INCOME' && t.category === REFUND_CATEGORY;

/** Số dư mọi ví tại cuối ngày `asOf` (không có asOf = tất cả giao dịch). Bảng hiệu ứng: K1 5.6. */
export function getWalletBalances(
  state: Pick<LedgerState, 'wallets' | 'transactions'>,
  asOf?: string,
): Record<string, number> {
  const bal: Record<string, number> = {};
  for (const w of state.wallets) if (!w.isDeleted) bal[w.id] = w.openingBalance;
  const add = (id: string, delta: number) => {
    if (id in bal) bal[id] = (bal[id] as number) + delta;
  };
  for (const t of state.transactions) {
    if (t.isDeleted || (asOf !== undefined && t.date > asOf)) continue;
    switch (t.type) {
      case 'INCOME':
        add(t.walletId, t.amount);
        break;
      case 'EXPENSE':
        add(t.walletId, -t.amount);
        break;
      case 'TRANSFER':
        add(t.walletId, -t.amount);
        if (t.toWalletId) add(t.toWalletId, t.amount);
        break;
      case 'ADVANCE':
        add(t.walletId, t.settlesId ? t.amount : -t.amount);
        break;
    }
  }
  return bal;
}

export function getWalletBalance(state: Pick<LedgerState, 'wallets' | 'transactions'>, walletId: string, asOf?: string): number {
  return getWalletBalances(state, asOf)[walletId] ?? 0;
}

/** Net worth cá nhân = Σ số dư ví includeInNetWorth (khoản phải thu không cộng). */
export function getNetWorth(state: Pick<LedgerState, 'wallets' | 'transactions'>, asOf?: string): number {
  const bal = getWalletBalances(state, asOf);
  let sum = 0;
  for (const w of state.wallets) if (isPersonalWallet(w)) sum += bal[w.id] ?? 0;
  return sum;
}

/**
 * Số dư quỹ = opening + Σ IN − Σ OUT − Σ EXPENSE(fundId) − Σ TRANSFER(fundId)
 *           + Σ hoàn tiền gắn quỹ (hoàn lại khoản chi gốc từ quỹ).
 */
export function getFundBalances(
  state: Pick<LedgerState, 'funds' | 'fundMoves' | 'transactions'>,
  asOf?: string,
): Record<FundId, number> {
  const bal = { fund_biz_capital: 0, fund_travel: 0, fund_emergency: 0 } as Record<FundId, number>;
  for (const f of state.funds) if (!f.isDeleted) bal[f.id] = f.openingBalance;
  const skip = (date: string) => asOf !== undefined && date > asOf;
  for (const m of state.fundMoves) {
    if (m.isDeleted || skip(m.date)) continue;
    bal[m.fundId] += m.direction === 'IN' ? m.amount : -m.amount;
  }
  for (const t of state.transactions) {
    if (t.isDeleted || skip(t.date) || !t.fundId) continue;
    if (t.type === 'EXPENSE' || t.type === 'TRANSFER') bal[t.fundId] -= t.amount;
    else if (isRefund(t)) bal[t.fundId] += t.amount;
  }
  return bal;
}

export function getFundBalance(state: Pick<LedgerState, 'funds' | 'fundMoves' | 'transactions'>, fundId: FundId, asOf?: string): number {
  return getFundBalances(state, asOf)[fundId];
}

export function getFund(state: Pick<LedgerState, 'funds'>, id: FundId): Fund | undefined {
  return state.funds.find((f) => f.id === id && !f.isDeleted);
}

/** Tiền chưa phân bổ = Σ ví includeInNetWorth − Σ quỹ. Âm = cảnh báo ĐỎ. */
export function getUnallocated(state: LedgerState, asOf?: string): { amount: number; red: boolean } {
  const funds = getFundBalances(state, asOf);
  const amount = getNetWorth(state, asOf) - (funds.fund_biz_capital + funds.fund_travel + funds.fund_emergency);
  return { amount, red: amount < 0 };
}
