import { describe, expect, it } from 'vitest';
import { mergeCsvTexts } from './csvMerge';
import { buildImportPlan, inspectCsv } from './csvImporter';
import { goldenState } from '../test/fixtures';

const H = 'Id,Ngày,Nhóm,Số tiền,Đơn vị tiền tệ,Ví,Ghi chú,Với,Sự kiện,Không tính vào báo cáo,Thành viên';
const jan = `${H}\n1,05/01/2026,Lương,40000000,VND,Ví A,,,,,\n2,06/01/2026,Cafe,-45000,VND,Ví A,,,,,\n`;
const feb = `﻿${H}\r\n1,05/02/2026,Lương,40000000,VND,Ví A,,,,,\r\n2,06/02/2026,Cafe,-45000,VND,Ví A,,,,,\r\n`;

describe('gộp CSV nhiều tháng', () => {
  it('gộp 2 file, bỏ tiêu đề lặp và BOM, đếm đúng dòng', () => {
    const r = mergeCsvTexts([{ name: 'a.csv', text: jan }, { name: 'b.csv', text: feb }]);
    expect(r.ok && r.rows).toBe(4);
    expect(r.ok && r.text.split('\n').filter((l) => l.startsWith('Id,')).length).toBe(1);
    if (r.ok) expect(inspectCsv(r.text).rowCount).toBe(4);
  });
  it('tiêu đề khác nhau → từ chối, nêu tên file', () => {
    const r = mergeCsvTexts([{ name: 'a.csv', text: jan }, { name: 'sai.csv', text: 'A,B\n1,2\n' }]);
    expect(!r.ok && r.error).toContain('sai.csv');
  });
  it('Id trùng giữa các tháng không làm mất giao dịch (khóa chống trùng theo nội dung + ngày)', () => {
    const r = mergeCsvTexts([{ name: 'a.csv', text: jan }, { name: 'b.csv', text: feb }]);
    if (!r.ok) throw new Error('gộp lỗi');
    const s = goldenState();
    const res = buildImportPlan(r.text, {
      state: s, today: '2026-12-13', nowIso: '2026-12-13T10:00:00+07:00', signConvention: 'NEGATIVE_IS_EXPENSE', dateOrder: 'dmy',
      walletMap: { 'Ví A': 'BANK' }, categoryRules: { Lương: { kind: 'INCOME' }, Cafe: { kind: 'EXPENSE', jar: 'jar_guilt' } },
    });
    expect(res.status).toBe('READY');
    if (res.status === 'READY') expect(res.plan.transactions).toHaveLength(4);
  });
  it('không có file hoặc toàn file rỗng → lỗi', () => {
    expect(mergeCsvTexts([]).ok).toBe(false);
    expect(mergeCsvTexts([{ name: 'x', text: '\n\n' }]).ok).toBe(false);
  });
});
