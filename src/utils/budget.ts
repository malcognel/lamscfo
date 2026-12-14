// Ngân sách theo nhóm chi (kiểu Money Lover). Hạn mức lưu ở Config.categoryBudgets, lặp mỗi kỳ.
// Cảnh báo dùng lại evaluateJar (Burn Pace, cờ đỏ theo hũ) ở lớp dưới: nhóm thuộc jar_fixed chỉ đỏ khi vượt hạn mức,
// nhóm còn lại (hưởng thụ, tách theo số tiền, chưa gán hũ) đỏ khi đã tiêu ≥ guiltRedPct hoặc chạy nhanh hơn thời gian quá guiltPaceRedPoints điểm %.
import type { Config, JarId, LedgerState, Period } from '../types/finance';
import { evaluateJar } from './accountingEngine';
import { addDays, daysBetween, getPeriod } from './dateUtils';
import { topExpenseCategories, type TopCategory } from './topCategories';

export type BudgetLevel = 'OK' | 'WARN' | 'OVER';

export interface BudgetRow {
  category: string;
  limit: number;
  spent: number;
  remaining: number; // âm = vượt
  pct: number; // % đã tiêu, số nguyên (làm tròn)
  level: BudgetLevel;
  jarId: JarId;
}

export interface BudgetSummary {
  rows: BudgetRow[];
  totalLimit: number;
  totalSpent: number;
  remaining: number;
  daysElapsed: number;
  daysLeft: number;
  pctDay: number; // % thời gian đã qua, số nguyên
  perDay: number; // có thể chi mỗi ngày còn lại để không vượt tổng (0 nếu đã vượt hoặc hết kỳ)
  unbudgeted: TopCategory[]; // nhóm có chi nhưng chưa đặt hạn mức, nhiều nhất trước
}

export const jarForBudget = (category: string, cfg: Pick<Config, 'categoryJarMap'>): JarId => (cfg.categoryJarMap[category] === 'jar_fixed' ? 'jar_fixed' : 'jar_guilt');

export function daysElapsedIn(p: Period, today: string): number {
  if (today < p.start) return 0;
  if (today >= p.endExclusive) return p.totalDays;
  return daysBetween(p.start, today) + 1;
}

const pctOf = (a: number, b: number): number => (b > 0 ? Math.round((a * 100) / b) : 0);

export function buildBudget(state: LedgerState, p: Period, today: string): BudgetSummary {
  const budgets = state.config.categoryBudgets ?? {};
  const spentBy = new Map(topExpenseCategories(state, p.start, p.endExclusive, 10_000).items.map((i) => [i.name, i.amount]));
  const daysElapsed = daysElapsedIn(p, today);
  const rows: BudgetRow[] = Object.entries(budgets)
    .filter(([, limit]) => Number.isInteger(limit) && limit > 0)
    .map(([category, limit]) => {
      const spent = spentBy.get(category) ?? 0;
      const jarId = jarForBudget(category, state.config);
      const st = evaluateJar({ jarId, limit, spent, daysElapsed, totalDays: p.totalDays }, state.config);
      const level: BudgetLevel = spent > limit ? 'OVER' : st.red ? 'WARN' : 'OK';
      return { category, limit, spent, remaining: limit - spent, pct: pctOf(spent, limit), level, jarId };
    })
    .sort((a, b) => b.pct - a.pct || a.category.localeCompare(b.category, 'vi'));
  const totalLimit = rows.reduce((s, r) => s + r.limit, 0);
  const totalSpent = rows.reduce((s, r) => s + r.spent, 0);
  const remaining = totalLimit - totalSpent;
  const daysLeft = Math.max(0, p.totalDays - daysElapsed);
  const unbudgeted = topExpenseCategories(state, p.start, p.endExclusive, 10_000).items.filter((i) => !((budgets[i.name] ?? 0) > 0)).slice(0, 5);
  return {
    rows, totalLimit, totalSpent, remaining, daysElapsed, daysLeft,
    pctDay: pctOf(daysElapsed, p.totalDays),
    perDay: remaining > 0 && daysLeft > 0 ? Math.floor(remaining / daysLeft) : 0,
    unbudgeted,
  };
}

/** Chi trung bình một nhóm trong tối đa n kỳ trước kỳ chứa `today` (chỉ tính kỳ không rỗng ở đầu dữ liệu), để gợi ý hạn mức. 0 nếu chưa có chi. */
export function avgSpentPrev(state: LedgerState, category: string, today: string, n = 3): number {
  const start = state.config.monthStartDay;
  let p = getPeriod(today, start);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    p = getPeriod(addDays(p.start, -1), start);
    const spent = topExpenseCategories(state, p.start, p.endExclusive, 10_000).items.find((x) => x.name === category)?.amount ?? 0;
    sum += spent;
    count += 1;
  }
  return count > 0 ? Math.round(sum / count) : 0;
}
