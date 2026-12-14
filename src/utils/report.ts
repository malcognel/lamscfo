// Báo cáo kiểu Money Lover: chia một kỳ thành các khoảng nhỏ (tuần trong tháng, tháng trong quý/năm) và tính thu/chi từng khoảng.
import type { LedgerState } from '../types/finance';
import { addDays, daysBetween, makeYmd, parseYmd } from './dateUtils';
import { getRangeReport } from './accountingEngine';

export interface Slice { label: string; from: string; to: string }
export interface SliceTotals extends Slice { income: number; expense: number; net: number }

const dowIndex = (s: string): number => { const { y, m, d } = parseYmd(s); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
const dayNum = (s: string): number => Number(s.slice(8, 10));

/** Tháng: tuần bắt đầu thứ Hai, cắt theo biên kỳ ("1-6", "7-13", ...). Quý/Năm: chia theo tháng dương lịch ("T10"). `to` là biên mở. */
export function splitRange(kind: 'MONTH' | 'QUARTER' | 'YEAR', from: string, to: string): Slice[] {
  const out: Slice[] = [];
  if (kind === 'MONTH') {
    let a = from;
    while (a < to) {
      const toMonday = ((8 - dowIndex(a)) % 7) || 7; // số ngày đến thứ Hai kế tiếp
      const b = addDays(a, toMonday) < to ? addDays(a, toMonday) : to;
      const last = addDays(b, -1);
      out.push({ label: dayNum(a) === dayNum(last) ? `${dayNum(a)}` : `${dayNum(a)}-${dayNum(last)}`, from: a, to: b });
      a = b;
    }
    return out;
  }
  let { y, m } = parseYmd(from);
  while (makeYmd(y, m, 1) < to) {
    const next = m === 12 ? makeYmd(y + 1, 1, 1) : makeYmd(y, m + 1, 1);
    out.push({ label: `T${m}`, from: makeYmd(y, m, 1), to: next < to ? next : to });
    if (m === 12) { y += 1; m = 1; } else m += 1;
  }
  return out;
}

export function sliceTotals(state: LedgerState, slices: Slice[]): SliceTotals[] {
  return slices.map((s) => { const r = getRangeReport(state, s.from, s.to); return { ...s, income: r.income, expense: r.netExpense, net: r.income - r.netExpense }; });
}

/** Số ngày đã trôi qua trong [from, to) tính đến hôm nay (tối thiểu 1, tối đa cả kỳ), để tính "trung bình hàng ngày". */
export const elapsedDays = (from: string, to: string, today: string): number => Math.max(1, Math.min(daysBetween(from, to), daysBetween(from, today) + 1));
