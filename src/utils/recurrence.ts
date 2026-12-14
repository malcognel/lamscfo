// Lịch lặp thuần (không đụng sổ): tính các ngày đến hạn của một quy tắc. Mọi ngày là YYYY-MM-DD (Asia/Saigon).
import type { RecurFreq, RecurringRule } from '../types/finance';
import { addDays, clampDay, daysBetween, isValidYmd, makeYmd, parseYmd } from './dateUtils';

export const MAX_INTERVAL = 365;
export const FREQ_LABEL: Record<RecurFreq, string> = { DAY: 'ngày', WEEK: 'tuần', MONTH: 'tháng', YEAR: 'năm' };

type Sched = Pick<RecurringRule, 'freq' | 'interval' | 'startDate' | 'endDate'>;

/** Kỳ thứ k (k ≥ 0) tính từ startDate. Tháng/năm: giữ ngày của startDate, kẹp về ngày cuối tháng nếu tháng ngắn (29/2 → 28/2). */
export function nthOccurrence(r: Sched, k: number): string {
  const step = r.interval * k;
  if (r.freq === 'DAY') return addDays(r.startDate, step);
  if (r.freq === 'WEEK') return addDays(r.startDate, step * 7);
  const { y, m, d } = parseYmd(r.startDate);
  if (r.freq === 'MONTH') {
    const idx = y * 12 + (m - 1) + step;
    const ny = Math.floor(idx / 12), nm = (idx % 12) + 1;
    return makeYmd(ny, nm, clampDay(ny, nm, d));
  }
  const ny = y + step;
  return makeYmd(ny, m, clampDay(ny, m, d));
}

/** Chỉ số kỳ đầu tiên có ngày ≥ from (đoán rồi lùi/tiến để chính xác với tháng kẹp ngày). */
function firstIndexFrom(r: Sched, from: string): number {
  if (from <= r.startDate) return 0;
  let k: number;
  if (r.freq === 'DAY') k = Math.floor(daysBetween(r.startDate, from) / r.interval);
  else if (r.freq === 'WEEK') k = Math.floor(daysBetween(r.startDate, from) / (7 * r.interval));
  else {
    const a = parseYmd(r.startDate), b = parseYmd(from);
    const months = (b.y - a.y) * 12 + (b.m - a.m);
    k = Math.floor((r.freq === 'MONTH' ? months : Math.floor(months / 12)) / r.interval);
  }
  k = Math.max(0, k - 1);
  while (nthOccurrence(r, k) < from) k += 1;
  return k;
}

/** Các ngày đến hạn trong [from, to] (gồm hai đầu), tăng dần, tối đa `limit` ngày. Dừng ở endDate. */
export function occurrencesBetween(r: Sched, from: string, to: string, limit = 400): string[] {
  const out: string[] = [];
  if (r.interval < 1 || !isValidYmd(r.startDate)) return out;
  const hi = r.endDate && r.endDate < to ? r.endDate : to;
  for (let k = firstIndexFrom(r, from); out.length < limit; k++) {
    const d = nthOccurrence(r, k);
    if (d > hi) break;
    out.push(d);
  }
  return out;
}

/** Kỳ đến hạn kế tiếp có ngày ≥ from; undefined nếu đã qua endDate. */
export function nextOccurrence(r: Sched, from: string): string | undefined {
  const d = nthOccurrence(r, firstIndexFrom(r, from));
  return r.endDate && d > r.endDate ? undefined : d;
}

/** Mô tả ngắn: "Mỗi tháng", "Mỗi 2 tuần", "Mỗi năm". */
export function describeSchedule(r: Pick<RecurringRule, 'freq' | 'interval'>): string {
  return `Mỗi ${r.interval > 1 ? `${r.interval} ` : ''}${FREQ_LABEL[r.freq]}`;
}

/** Trường tương thích sheet cũ, suy ra từ startDate/endDate. */
export function legacyFields(r: Pick<RecurringRule, 'startDate' | 'endDate'>): Pick<RecurringRule, 'dayOfMonth' | 'startMonth' | 'endMonth'> {
  return { dayOfMonth: parseYmd(r.startDate).d, startMonth: r.startDate.slice(0, 7), ...(r.endDate ? { endMonth: r.endDate.slice(0, 7) } : {}) };
}
