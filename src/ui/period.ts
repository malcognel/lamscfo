// Dùng chung cho Tổng quan và Sổ giao dịch: khoảng thời gian, nhãn ngày.
import { addDays, getPeriod, makeYmd, parseYmd } from '../utils/dateUtils';

export type Scope = 'DAY' | 'MONTH' | 'YEAR';
export const PALETTE = ['#B5573F', '#6F8F7A', '#C9A24D', '#7C93A8', '#9C7B8E', '#A8A29A', '#D2A898'];
export const dmy = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
export const dow = (s: string) => { const { y, m, d } = parseYmd(s); return DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]!; };

export function rangeOf(scope: Scope, anchor: string, startDay: number): { from: string; to: string; label: string } {
  if (scope === 'DAY') return { from: anchor, to: addDays(anchor, 1), label: `${dow(anchor)}, ${dmy(anchor)}/${anchor.slice(0, 4)}` };
  if (scope === 'MONTH') { const p = getPeriod(anchor, startDay); return { from: p.start, to: p.endExclusive, label: `Kỳ ${p.key.slice(5)}/${p.key.slice(0, 4)}` }; }
  const y = parseYmd(anchor).y;
  return { from: makeYmd(y, 1, 1), to: makeYmd(y + 1, 1, 1), label: `Năm ${y}` };
}
export function shift(scope: Scope, anchor: string, dir: 1 | -1, startDay: number): string {
  if (scope === 'DAY') return addDays(anchor, dir);
  if (scope === 'MONTH') { const p = getPeriod(anchor, startDay); return dir === 1 ? p.endExclusive : addDays(p.start, -1); }
  return makeYmd(parseYmd(anchor).y + dir, 6, 15);
}
