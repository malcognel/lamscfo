// Ngày tháng thuần (UTC để không phụ thuộc múi giờ máy). Định dạng YYYY-MM-DD.
import type { Period } from '../types/finance';

const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));

export function isValidYmd(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

export function makeYmd(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
}

export function parseYmd(s: string): { y: number; m: number; d: number } {
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  return { y, m, d };
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Ngày lương/ngày bắt đầu kỳ lớn hơn số ngày của tháng → lấy ngày cuối tháng. */
export function clampDay(y: number, m: number, d: number): number {
  return Math.min(d, daysInMonth(y, m));
}

const MS_DAY = 86_400_000;
const toMs = (s: string) => {
  const { y, m, d } = parseYmd(s);
  return Date.UTC(y, m - 1, d);
};
const fromMs = (ms: number) => {
  const dt = new Date(ms);
  return makeYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
};

export const addDays = (s: string, n: number): string => fromMs(toMs(s) + n * MS_DAY);
/** b − a, đơn vị ngày. */
export const daysBetween = (a: string, b: string): number => Math.round((toMs(b) - toMs(a)) / MS_DAY);

function addMonths(y: number, m: number, delta: number): { y: number; m: number } {
  const idx = y * 12 + (m - 1) + delta;
  return { y: Math.floor(idx / 12), m: (idx % 12) + 1 };
}

/** Hôm nay theo Asia/Saigon (UTC+7). */
export function todayInSaigon(now: Date = new Date()): string {
  return fromMs(now.getTime() + 7 * 3_600_000);
}

/** ISO có offset +07:00. */
export function nowIsoSaigon(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + 7 * 3_600_000);
  const iso = shifted.toISOString().slice(0, 19);
  return `${iso}+07:00`;
}

export function getPeriod(date: string, monthStartDay: number): Period {
  const { y, m, d } = parseYmd(date);
  const startDayThis = clampDay(y, m, monthStartDay);
  const base = d < startDayThis ? addMonths(y, m, -1) : { y, m };
  const start = makeYmd(base.y, base.m, clampDay(base.y, base.m, monthStartDay));
  const next = addMonths(base.y, base.m, 1);
  const endExclusive = makeYmd(next.y, next.m, clampDay(next.y, next.m, monthStartDay));
  return {
    key: `${String(base.y).padStart(4, '0')}-${pad2(base.m)}`,
    start,
    endExclusive,
    totalDays: daysBetween(start, endExclusive),
  };
}

export function previousPeriod(p: Period, monthStartDay: number): Period {
  return getPeriod(addDays(p.start, -1), monthStartDay);
}

/** Số ngày đã qua của kỳ, tính cả hôm nay, chặn tối đa totalDays. */
export function daysElapsedInPeriod(p: Period, today: string): number {
  if (today < p.start) return 0;
  return Math.min(p.totalDays, daysBetween(p.start, today) + 1);
}

export const inPeriod = (date: string, p: Period): boolean => date >= p.start && date < p.endExclusive;

/** Ngày lương trong [from, toExclusive). */
export function paydaysBetween(from: string, toExclusive: string, paydayDay: number): string[] {
  const out: string[] = [];
  if (from >= toExclusive) return out;
  const a = parseYmd(from);
  const b = parseYmd(toExclusive);
  let cur = { y: a.y, m: a.m };
  const last = b.y * 12 + b.m;
  while (cur.y * 12 + cur.m <= last) {
    const day = makeYmd(cur.y, cur.m, clampDay(cur.y, cur.m, paydayDay));
    if (day >= from && day < toExclusive) out.push(day);
    cur = addMonths(cur.y, cur.m, 1);
  }
  return out;
}

/** n ngày lương đầu tiên **sau** `after` (> after). */
export function nextPaydays(after: string, n: number, paydayDay: number): string[] {
  const out: string[] = [];
  const a = parseYmd(after);
  let cur = { y: a.y, m: a.m };
  while (out.length < n) {
    const day = makeYmd(cur.y, cur.m, clampDay(cur.y, cur.m, paydayDay));
    if (day > after) out.push(day);
    cur = addMonths(cur.y, cur.m, 1);
  }
  return out;
}
