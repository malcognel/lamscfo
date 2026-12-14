// Báo cáo so sánh các tháng/kỳ (hàm thuần, số nguyên). Dùng cùng định nghĩa Thu/Chi với getRangeReport.
import type { LedgerState, Period } from '../types/finance';
import { addDays, getPeriod } from './dateUtils';
import { getJarSpent, getRangeReport, indexById, isPersonalWallet, live, roundDivHalfUp } from './accountingEngine';

export interface MonthRow {
  key: string; start: string; endExclusive: string; partial: boolean;
  income: number; expense: number; net: number;
  jarFixed: number; jarGuilt: number; travel: number;
  byCategory: Record<string, number>;
  txCount: number;
}
export interface CompareStats {
  months: number; avgExpense: number; medianExpense: number; avgIncome: number; avgNet: number;
  maxExpenseKey: string | null; minExpenseKey: string | null; totalExpense: number; totalIncome: number;
}
export interface CategoryTotal { name: string; total: number; avg: number; perMonth: number[] }
export interface Comparison { rows: MonthRow[]; stats: CompareStats; categories: CategoryTotal[]; aboveAvg: string[] }

/** Các kỳ có dữ liệu, từ kỳ sớm nhất đến kỳ chứa `today`, tối đa `maxMonths` kỳ gần nhất. */
export function listPeriods(state: LedgerState, today: string, maxMonths = 24): Period[] {
  const start = state.config.monthStartDay;
  const dates = live(state.transactions).map((t) => t.date).sort();
  if (dates.length === 0) return [];
  const out: Period[] = [];
  let p = getPeriod(today, start);
  const first = getPeriod(dates[0]!, start).start;
  while (out.length < maxMonths) {
    out.unshift(p);
    if (p.start <= first) break;
    p = getPeriod(addDays(p.start, -1), start);
  }
  return out;
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : roundDivHalfUp(s[m - 1]! + s[m]!, 2);
}

export function buildComparison(state: LedgerState, today: string, opt: { maxMonths?: number; topCategories?: number; excludeCurrentFromStats?: boolean } = {}): Comparison {
  const periods = listPeriods(state, today, opt.maxMonths ?? 24);
  const wallets = indexById(state.wallets);
  const rows: MonthRow[] = periods.map((p) => {
    const rep = getRangeReport(state, p.start, p.endExclusive);
    const byCategory: Record<string, number> = {};
    let travel = 0; let txCount = 0;
    for (const t of live(state.transactions)) {
      if (t.date < p.start || t.date >= p.endExclusive) continue;
      txCount++;
      if (t.type !== 'EXPENSE' || t.source === 'ADJUSTMENT' || t.excludeFromReport || !isPersonalWallet(wallets.get(t.walletId))) continue;
      byCategory[t.category] = (byCategory[t.category] ?? 0) + t.amount;
      if (t.fundId === 'fund_travel') travel += t.amount;
    }
    return {
      key: p.key, start: p.start, endExclusive: p.endExclusive, partial: today < addDays(p.endExclusive, -1),
      income: rep.income, expense: rep.netExpense, net: rep.income - rep.netExpense,
      jarFixed: getJarSpent(state, 'jar_fixed', p), jarGuilt: getJarSpent(state, 'jar_guilt', p), travel, byCategory, txCount,
    };
  });
  // thống kê chỉ tính kỳ đã khép (kỳ đang chạy dở làm lệch trung bình)
  const closed = rows.filter((r) => !r.partial);
  const base = (opt.excludeCurrentFromStats ?? true) && closed.length > 0 ? closed : rows;
  const n = base.length;
  const sum = (f: (r: MonthRow) => number) => base.reduce((s, r) => s + f(r), 0);
  const totalExpense = sum((r) => r.expense); const totalIncome = sum((r) => r.income);
  const byExp = [...base].sort((a, b) => b.expense - a.expense || (a.key < b.key ? -1 : 1));
  const byExpAsc = [...base].sort((a, b) => a.expense - b.expense || (a.key < b.key ? -1 : 1));
  const avgExpense = n ? roundDivHalfUp(totalExpense, n) : 0;
  const stats: CompareStats = {
    months: n, avgExpense, medianExpense: median(base.map((r) => r.expense)), avgIncome: n ? roundDivHalfUp(totalIncome, n) : 0,
    avgNet: n ? roundDivHalfUp(totalIncome - totalExpense, n) : 0, maxExpenseKey: byExp[0]?.key ?? null, minExpenseKey: byExpAsc[0]?.key ?? null,
    totalExpense, totalIncome,
  };
  const totals = new Map<string, number>();
  for (const r of rows) for (const [c, v] of Object.entries(r.byCategory)) totals.set(c, (totals.get(c) ?? 0) + v);
  const categories: CategoryTotal[] = [...totals].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, opt.topCategories ?? 8)
    .map(([name, total]) => ({ name, total, avg: rows.length ? roundDivHalfUp(total, rows.length) : 0, perMonth: rows.map((r) => r.byCategory[name] ?? 0) }));
  // "vượt trung bình" = chi kỳ khép kín lớn hơn trung bình 15% (so bằng số nguyên)
  const aboveAvg = closed.filter((r) => avgExpense > 0 && r.expense * 100 > avgExpense * 115).map((r) => r.key);
  return { rows, stats, categories, aboveAvg };
}
