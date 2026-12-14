// Đường lũy kế chi/thu theo ngày trong kỳ, so với trung bình các kỳ trước (biểu đồ "Báo cáo tháng này" kiểu Money Lover).
import type { LedgerState } from '../types/finance';
import { daysBetween } from './dateUtils';
import { indexById, isPersonalWallet, isRefund } from './ledger';

export type CumKind = 'EXPENSE' | 'INCOME';

/** Số tiền từng ngày trong [from, toExclusive): cùng luật lọc với getRangeReport (ví cá nhân, bỏ điều chỉnh số dư và khoản "không tính báo cáo"). Chi ròng = chi − hoàn tiền. */
export function dailyAmounts(state: LedgerState, from: string, toExclusive: string, kind: CumKind): number[] {
  const n = Math.max(0, daysBetween(from, toExclusive));
  const out = new Array<number>(n).fill(0);
  const wallets = indexById(state.wallets);
  for (const t of state.transactions) {
    if (t.isDeleted || t.date < from || t.date >= toExclusive || t.source === 'ADJUSTMENT' || t.excludeFromReport) continue;
    if (!isPersonalWallet(wallets.get(t.walletId))) continue;
    const i = daysBetween(from, t.date);
    if (kind === 'EXPENSE') { if (t.type === 'EXPENSE') out[i] = out[i]! + t.amount; else if (isRefund(t)) out[i] = out[i]! - t.amount; }
    else if (t.type === 'INCOME' && !isRefund(t)) out[i] = out[i]! + t.amount;
  }
  return out;
}

export const cumulate = (xs: number[]): number[] => { let s = 0; return xs.map((v) => (s += v)); };

/** Trung bình lũy kế của nhiều kỳ trước, theo thứ tự ngày trong kỳ; kỳ ngắn hơn giữ nguyên giá trị cuối. Làm tròn số nguyên. */
export function averageCumulative(series: number[][], length: number): number[] {
  if (series.length === 0) return new Array<number>(length).fill(0);
  const cums = series.map(cumulate);
  return Array.from({ length }, (_, i) => Math.round(cums.reduce((s, c) => s + (c.length === 0 ? 0 : c[Math.min(i, c.length - 1)]!), 0) / cums.length));
}
