// Dùng chung cho Tổng quan và Sổ giao dịch: khoảng thời gian, nhãn ngày.
import { addDays, getPeriod, makeYmd, parseYmd } from '../utils/dateUtils';

export type Scope = 'DAY' | 'WEEK' | 'MONTH' | 'QUARTER' | 'YEAR' | 'ALL' | 'CUSTOM' | 'FUTURE';
export interface CustomRange { from: string; to: string }
export const PALETTE = ['#B5573F', '#6F8F7A', '#C9A24D', '#7C93A8', '#9C7B8E', '#A8A29A', '#D2A898'];
export const dmy = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
export const dow = (s: string) => { const { y, m, d } = parseYmd(s); return DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]!; };

const DOW_FULL = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
export const dowFull = (s: string) => { const { y, m, d } = parseYmd(s); return DOW_FULL[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]!; };
/** "Hôm nay", "Hôm qua", còn lại là tên thứ đầy đủ. */
export const dayTitle = (s: string, today: string) => (s === today ? 'Hôm nay' : s === addDays(today, -1) ? 'Hôm qua' : dowFull(s));
/** "Chủ Nhật, 13 tháng 12 2026" */
export const dateLong = (s: string) => `${dowFull(s)}, ${Number(s.slice(8, 10))} tháng ${Number(s.slice(5, 7))} ${s.slice(0, 4)}`;
/** "tháng 12 2026" */
export const monthYear = (s: string) => `tháng ${Number(s.slice(5, 7))} ${s.slice(0, 4)}`;

const DOW_INDEX = (s: string): number => { const { y, m, d } = parseYmd(s); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
/** Thứ Hai của tuần chứa ngày s (tuần Việt Nam bắt đầu thứ Hai). */
export const weekStart = (s: string): string => addDays(s, -((DOW_INDEX(s) + 6) % 7));

export function rangeOf(scope: Scope, anchor: string, startDay: number, custom?: CustomRange): { from: string; to: string; label: string } {
  if (scope === 'FUTURE') return { from: addDays(anchor, 1), to: '9999-12-31', label: 'Tương lai' };
  if (scope === 'ALL') return { from: '1970-01-01', to: '9999-12-31', label: 'Tất cả thời gian' };
  if (scope === 'CUSTOM') { const c = custom ?? { from: anchor, to: anchor }; const to = c.to < c.from ? c.from : c.to; return { from: c.from, to: addDays(to, 1), label: `${dmy(c.from)}/${c.from.slice(0, 4)} đến ${dmy(to)}/${to.slice(0, 4)}` }; }
  if (scope === 'WEEK') { const f = weekStart(anchor); const l = addDays(f, 6); return { from: f, to: addDays(f, 7), label: `Tuần ${dmy(f)} đến ${dmy(l)}/${l.slice(0, 4)}` }; }
  if (scope === 'QUARTER') { const { y, m } = parseYmd(anchor); const q = Math.floor((m - 1) / 3); return { from: makeYmd(y, q * 3 + 1, 1), to: q === 3 ? makeYmd(y + 1, 1, 1) : makeYmd(y, q * 3 + 4, 1), label: `Quý ${q + 1}/${y}` }; }
  if (scope === 'DAY') return { from: anchor, to: addDays(anchor, 1), label: `${dow(anchor)}, ${dmy(anchor)}/${anchor.slice(0, 4)}` };
  if (scope === 'MONTH') { const p = getPeriod(anchor, startDay); return { from: p.start, to: p.endExclusive, label: `Kỳ ${p.key.slice(5)}/${p.key.slice(0, 4)}` }; }
  const y = parseYmd(anchor).y;
  return { from: makeYmd(y, 1, 1), to: makeYmd(y + 1, 1, 1), label: `Năm ${y}` };
}
export function shift(scope: Scope, anchor: string, dir: 1 | -1, startDay: number): string {
  if (scope === 'DAY') return addDays(anchor, dir);
  if (scope === 'WEEK') return addDays(anchor, dir * 7);
  if (scope === 'QUARTER') { const { y, m } = parseYmd(anchor); const idx = y * 4 + Math.floor((m - 1) / 3) + dir; return makeYmd(Math.floor(idx / 4), (idx % 4) * 3 + 2, 15); }
  if (scope === 'ALL' || scope === 'CUSTOM' || scope === 'FUTURE') return anchor;
  if (scope === 'MONTH') { const p = getPeriod(anchor, startDay); return dir === 1 ? p.endExclusive : addDays(p.start, -1); }
  return makeYmd(parseYmd(anchor).y + dir, 6, 15);
}
