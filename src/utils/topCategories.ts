// Nhóm chi nhiều nhất trong một khoảng (mục "Chi tiêu nhiều nhất" ở Tổng quan). Cùng luật lọc với báo cáo thu/chi.
import type { LedgerState } from '../types/finance';
import { indexById, isPersonalWallet, isRefund } from './ledger';

export interface TopCategory { name: string; amount: number; pct: number }

/** Chi ròng theo nhóm (trừ hoàn tiền), lấy n nhóm lớn nhất; pct là phần trăm trên tổng chi ròng của cả khoảng, làm tròn. */
export function topExpenseCategories(state: LedgerState, from: string, toExclusive: string, n: number, kind: 'EXPENSE' | 'INCOME' = 'EXPENSE'): { items: TopCategory[]; total: number } {
  const wallets = indexById(state.wallets);
  const m = new Map<string, number>();
  for (const t of state.transactions) {
    if (t.isDeleted || t.date < from || t.date >= toExclusive || t.source === 'ADJUSTMENT' || t.excludeFromReport) continue;
    if (!isPersonalWallet(wallets.get(t.walletId))) continue;
    if (kind === 'INCOME') { if (t.type === 'INCOME' && !isRefund(t)) m.set(t.category, (m.get(t.category) ?? 0) + t.amount); continue; }
    if (t.type === 'EXPENSE') m.set(t.category, (m.get(t.category) ?? 0) + t.amount);
    else if (isRefund(t)) m.set('__refund', (m.get('__refund') ?? 0) - t.amount);
  }
  m.delete('__refund');
  const all = [...m].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'vi'));
  const total = all.reduce((s, [, v]) => s + v, 0);
  return { total, items: all.slice(0, n).map(([name, amount]) => ({ name, amount, pct: total > 0 ? Math.round((amount / total) * 100) : 0 })) };
}
