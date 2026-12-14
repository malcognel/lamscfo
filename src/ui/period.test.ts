// Test khoảng thời gian dùng chung: tuần (thứ Hai đầu tuần), quý, tất cả, tùy chỉnh. Chỉ dùng ngày giả.
import { describe, expect, it } from 'vitest';
import { dateLong, dayTitle, monthYear, rangeOf, shift, weekStart } from './period';

describe('khoảng thời gian', () => {
  it('tuần bắt đầu thứ Hai, kể cả khi ngày là Chủ nhật', () => {
    expect(weekStart('2026-12-13')).toBe('2026-12-07'); // Chủ nhật 13/12/2026
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
    const r = rangeOf('WEEK', '2026-12-13', 1);
    expect(r.from).toBe('2026-12-07'); expect(r.to).toBe('2026-12-14');
  });
  it('chuyển tuần và quý qua ranh năm', () => {
    expect(shift('WEEK', '2026-12-31', 1, 1)).toBe('2027-01-07');
    expect(rangeOf('QUARTER', shift('QUARTER', '2026-11-15', 1, 1), 1).label).toBe('Quý 1/2027');
    expect(rangeOf('QUARTER', shift('QUARTER', '2026-02-10', -1, 1), 1).label).toBe('Quý 4/2025');
  });
  it('quý có đầu và cuối đúng', () => {
    const r = rangeOf('QUARTER', '2026-11-15', 1);
    expect(r.from).toBe('2026-10-01'); expect(r.to).toBe('2027-01-01');
    const q2 = rangeOf('QUARTER', '2026-05-02', 1);
    expect(q2.from).toBe('2026-04-01'); expect(q2.to).toBe('2026-07-01');
  });
  it('tất cả phủ mọi ngày, tùy chỉnh gồm cả ngày cuối và tự sửa khi đảo thứ tự', () => {
    const all = rangeOf('ALL', '2026-12-13', 1);
    expect('2026-12-13' >= all.from && '2026-12-13' < all.to).toBe(true);
    const c = rangeOf('CUSTOM', '2026-12-13', 1, { from: '2026-12-01', to: '2026-12-10' });
    expect(c.from).toBe('2026-12-01'); expect(c.to).toBe('2026-12-11');
    expect(rangeOf('CUSTOM', '2026-12-13', 1, { from: '2026-12-10', to: '2026-12-01' }).to).toBe('2026-12-11');
  });
  it('nhãn ngày kiểu Money Lover', () => {
    expect(dayTitle('2026-12-13', '2026-12-13')).toBe('Hôm nay');
    expect(dayTitle('2026-12-12', '2026-12-13')).toBe('Hôm qua');
    expect(dayTitle('2026-12-10', '2026-12-13')).toBe('Thứ Năm');
    expect(dateLong('2026-12-13')).toBe('Chủ Nhật, 13 tháng 12 2026');
    expect(monthYear('2026-03-02')).toBe('tháng 3 2026');
  });
  it('kỳ Tương lai bắt đầu từ ngày mai', () => {
    const r = rangeOf('FUTURE', '2026-12-13', 1);
    expect(r.from).toBe('2026-12-14'); expect(r.label).toBe('Tương lai');
    expect(shift('FUTURE', '2026-12-13', 1, 1)).toBe('2026-12-13');
  });
});
