// Bộ lọc giao dịch nâng cao (số tiền, nhóm, ngày, loại, ghi chú) và tổng của kết quả lọc.
import type { Transaction, TxType } from '../types/finance';
import { parseTags } from './tags';

export interface TxFilter {
  min?: number;
  max?: number;
  cats: string[];
  from?: string;
  to?: string; // gồm cả ngày này
  types: TxType[];
  text: string; // chữ tự do; token #nhãn khớp theo nhãn, phần còn lại khớp nhóm/ghi chú/Với/nhãn
  tags: string[]; // giao dịch có ÍT NHẤT MỘT nhãn trong danh sách
  who: string; // khớp một phần trường "Với"
  noReport?: boolean; // chỉ giao dịch đã đánh dấu không tính vào báo cáo
}
export const emptyFilter = (): TxFilter => ({ cats: [], types: [], text: '', tags: [], who: '' });
export const isFilterActive = (f: TxFilter): boolean => f.min !== undefined || f.max !== undefined || f.cats.length > 0 || !!f.from || !!f.to || f.types.length > 0 || f.text.trim() !== '' || f.tags.length > 0 || f.who.trim() !== '' || !!f.noReport;

export function matchesFilter(t: Transaction, f: TxFilter): boolean {
  if (f.min !== undefined && t.amount < f.min) return false;
  if (f.max !== undefined && t.amount > f.max) return false;
  if (f.cats.length > 0 && !f.cats.includes(t.category)) return false;
  if (f.from && t.date < f.from) return false;
  if (f.to && t.date > f.to) return false;
  if (f.types.length > 0 && !f.types.includes(t.type)) return false;
  if (f.noReport && !t.excludeFromReport) return false;
  const mine = parseTags(t.tags);
  if (f.tags.length > 0 && !f.tags.some((g) => mine.includes(g))) return false;
  if (f.who.trim() && !(t.withWho ?? '').toLowerCase().includes(f.who.trim().toLowerCase())) return false;
  const words = f.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hay = `${t.category} ${t.note} ${t.withWho ?? ''} ${mine.join(' ')}`.toLowerCase();
  for (const w of words) {
    if (w.startsWith('#')) { const g = parseTags(w)[0]; if (g && !mine.some((m) => m.startsWith(g))) return false; } else if (!hay.includes(w)) return false;
  }
  return true;
}

export interface FilterTotals { count: number; income: number; expense: number }
export function totalsOf(txs: Transaction[]): FilterTotals {
  let income = 0; let expense = 0;
  for (const t of txs) {
    if (t.source === 'ADJUSTMENT' || t.excludeFromReport) continue;
    if (t.type === 'INCOME') income += t.amount; else if (t.type === 'EXPENSE') expense += t.amount;
  }
  return { count: txs.length, income, expense };
}
