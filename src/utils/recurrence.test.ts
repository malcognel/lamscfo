// Lịch lặp: ngày/tuần/tháng/năm, kẹp ngày cuối tháng, endDate, bù kỳ lỡ. Chỉ dùng ngày giả.
import { describe, expect, it } from 'vitest';
import { describeSchedule, nextOccurrence, nthOccurrence, occurrencesBetween } from './recurrence';

const s = (freq: 'DAY' | 'WEEK' | 'MONTH' | 'YEAR', interval: number, startDate: string, endDate?: string) => ({ freq, interval, startDate, endDate });

describe('occurrencesBetween', () => {
  it('mỗi ngày / mỗi 3 ngày', () => {
    expect(occurrencesBetween(s('DAY', 1, '2026-01-30'), '2026-01-30', '2026-02-02')).toEqual(['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-02']);
    expect(occurrencesBetween(s('DAY', 3, '2026-01-01'), '2026-01-05', '2026-01-14')).toEqual(['2026-01-07', '2026-01-10', '2026-01-13']);
  });
  it('mỗi tuần / 2 tuần, qua đổi năm', () => {
    expect(occurrencesBetween(s('WEEK', 1, '2026-12-14'), '2026-12-14', '2027-01-05')).toEqual(['2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04']);
    expect(occurrencesBetween(s('WEEK', 2, '2026-12-14'), '2026-12-15', '2027-02-01')).toEqual(['2026-12-28', '2027-01-11', '2027-01-25']);
  });
  it('mỗi tháng ngày 31 kẹp về ngày cuối tháng nhưng không "trôi" ngày', () => {
    expect(occurrencesBetween(s('MONTH', 1, '2026-01-31'), '2026-01-01', '2026-06-30')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30']);
    expect(nthOccurrence(s('MONTH', 1, '2024-01-31'), 1)).toBe('2024-02-29'); // năm nhuận
  });
  it('mỗi 3 tháng (quý) và 12 tháng qua đổi năm', () => {
    expect(occurrencesBetween(s('MONTH', 3, '2026-11-15'), '2026-11-01', '2027-12-31')).toEqual(['2026-11-15', '2027-02-15', '2027-05-15', '2027-08-15', '2027-11-15']);
    expect(nthOccurrence(s('MONTH', 12, '2026-03-10'), 2)).toBe('2028-03-10');
  });
  it('mỗi năm: 29/2 kẹp về 28/2 năm thường, trở lại 29/2 năm nhuận', () => {
    const r = s('YEAR', 1, '2024-02-29');
    expect(occurrencesBetween(r, '2024-01-01', '2028-12-31')).toEqual(['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']);
  });
  it('từ ngày > startDate nhảy đúng kỳ, kể cả tháng kẹp ngày', () => {
    expect(occurrencesBetween(s('MONTH', 1, '2026-01-31'), '2026-02-28', '2026-03-31')).toEqual(['2026-02-28', '2026-03-31']);
    expect(occurrencesBetween(s('MONTH', 1, '2026-01-31'), '2026-03-01', '2026-03-30')).toEqual([]);
    expect(occurrencesBetween(s('YEAR', 1, '2024-02-29'), '2026-03-01', '2027-12-31')).toEqual(['2027-02-28']);
  });
  it('trước startDate không có kỳ; endDate là kỳ cuối được phép; to < from rỗng', () => {
    expect(occurrencesBetween(s('MONTH', 1, '2026-05-10'), '2026-01-01', '2026-04-30')).toEqual([]);
    expect(occurrencesBetween(s('MONTH', 1, '2026-01-10', '2026-03-10'), '2026-01-01', '2026-12-31')).toEqual(['2026-01-10', '2026-02-10', '2026-03-10']);
    expect(occurrencesBetween(s('MONTH', 1, '2026-01-10'), '2026-05-01', '2026-04-01')).toEqual([]);
  });
  it('limit chặn đúng số lượng', () => {
    expect(occurrencesBetween(s('DAY', 1, '2020-01-01'), '2020-01-01', '2026-12-31', 10)).toHaveLength(10);
  });
  it('chu kỳ không hợp lệ không treo vòng lặp', () => {
    expect(occurrencesBetween(s('DAY', 0, '2026-01-01'), '2026-01-01', '2026-02-01')).toEqual([]);
  });
});

describe('nextOccurrence / describeSchedule', () => {
  it('kỳ kế tiếp ≥ from; hết hạn trả undefined', () => {
    expect(nextOccurrence(s('MONTH', 1, '2026-01-05'), '2026-03-06')).toBe('2026-04-05');
    expect(nextOccurrence(s('MONTH', 1, '2026-01-05'), '2026-03-05')).toBe('2026-03-05');
    expect(nextOccurrence(s('WEEK', 1, '2026-01-05', '2026-02-01'), '2026-02-02')).toBeUndefined();
    expect(nextOccurrence(s('DAY', 2, '2026-12-20'), '2026-12-14')).toBe('2026-12-20');
  });
  it('mô tả', () => {
    expect(describeSchedule({ freq: 'MONTH', interval: 1 })).toBe('Mỗi tháng');
    expect(describeSchedule({ freq: 'WEEK', interval: 2 })).toBe('Mỗi 2 tuần');
  });
});
