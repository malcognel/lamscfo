// Test phần thuần của nhập giọng nói: nối câu, thông báo lỗi. Không cần micro.
import { describe, expect, it } from 'vitest';
import { appendSpoken, describeSpeechError } from './speech';

describe('nối câu nghe được', () => {
  it('ô trống thì lấy nguyên câu, bỏ dấu chấm cuối', () => { expect(appendSpoken('', ' cafe 55k. ')).toBe('cafe 55k'); });
  it('đã có chữ thì nối bằng dấu phẩy', () => { expect(appendSpoken('cafe 55k', 'ăn trưa 80 nghìn')).toBe('cafe 55k, ăn trưa 80 nghìn'); });
  it('đã có dấu phẩy cuối thì chỉ thêm khoảng trắng', () => { expect(appendSpoken('cafe 55k,', 'taxi 90k')).toBe('cafe 55k, taxi 90k'); });
  it('câu rỗng giữ nguyên nội dung cũ', () => { expect(appendSpoken('cafe 55k', '  . ')).toBe('cafe 55k'); });
  it('cắt đúng giới hạn ký tự của ô nhập', () => { expect(appendSpoken('a'.repeat(295), 'bbbbbbbbbb').length).toBe(300); });
});
describe('thông báo lỗi giọng nói', () => {
  it('lỗi quyền micro chỉ cách bật lại', () => { expect(describeSpeechError('not-allowed')).toContain('micro'); });
  it('lỗi lạ có thông báo chung', () => { expect(describeSpeechError('xyz')).toContain('gõ tay'); });
});
