// Bộ lọc giao dịch nâng cao (số tiền, nhóm, ngày, loại, ghi chú) và tổng của kết quả lọc.
import type { Transaction, TxType } from '../types/finance';

export interface TxFilter {
  min?: number;
  max?: number;
  cats: string[];
  from?: string;
  to?: string; // gồm cả ngày này
  types: TxType[];
  text: string;
}
export const emptyFilter = (): TxFilter => ({ cats: [], types: [], text: '' });
export const isFilterActive = (f: TxFilter): boolean => f.min !== undefined || f.max !== undefined || f.cats.length > 0 || !!f.from || !!f.to || f.types.length > 0 || f.text.trim() !== '';

export function matchesFilter(t: Transaction, f: TxFilter): boolean {
  if (f.min !== undefined && t.amount < f.min) return false;
  if (f.max !== undefined && t.amount > f.max) return false;
  if (f.cats.length > 0 && !f.cats.includes(t.category)) return false;
  if (f.from && t.date < f.from) return false;
  if (f.to && t.date > f.to) return false;
  if (f.types.length > 0 && !f.types.includes(t.type)) return false;
  const q = f.text.trim().toLowerCase();
  if (q && !(t.category.toLowerCase().includes(q) || t.note.toLowerCase().includes(q))) return false;
  return true;
}

export interface FilterTotals { count: number; income: number; expense: number }
export function totalsOf(txs: Transaction[]): FilterTotals {
  let income = 0; let expense = 0;
  for (const t of txs) {
    if (t.source === 'ADJUSTMENT') continue;
    if (t.type === 'INCOME') income += t.amount; else if (t.type === 'EXPENSE') expense += t.amount;
  }
  return { count: txs.length, income, expense };
}
