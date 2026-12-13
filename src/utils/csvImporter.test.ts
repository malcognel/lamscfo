import { describe, expect, it } from 'vitest';
import { goldenState } from '../test/fixtures';
import type { LedgerState } from '../types/finance';
import { checkInvariants, getReceivables } from './accountingEngine';
import {
  buildImportPlan, chunk, decodeCsvBytes, detectDateOrder, detectDelimiter, inspectCsv, parseCsv, parseDateCell, parseMoneyCell,
  suggestOpeningBalance, undoImportBatch, type CategoryRule, type ImportOptions, type ImportPlan,
} from './csvImporter';

const HEADER = 'Id,Ngày,Nhóm,Số tiền,Đơn vị tiền tệ,Ví,Ghi chú,Với,Sự kiện,Không tính vào báo cáo,Thành viên';
const TODAY = '2026-12-12';
// Dữ liệu GIẢ hoàn toàn: tên ví "1111"/"2222", ghi chú giả.
const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
function csv(rows: Array<[string, string, string, string?, string?, string?, string?]>, header = HEADER): string {
  // [ngày, nhóm, số tiền, ví, ghi chú, loại trừ, id]
  return [header, ...rows.map((r, i) => [r[6] ?? String(i + 1), r[0], r[1], r[2], 'VND', r[3] ?? '1111', r[4] ?? '', '', '', r[5] ?? '', ''].map(q).join(','))].join('\n');
}

const rules: Record<string, CategoryRule> = {
  Lương: { kind: 'INCOME' },
  'Ăn uống': { kind: 'EXPENSE' }, // dùng categoryJarRules của cấu hình (<100k fixed, ≥100k guilt)
  'Gửi gia đình': { kind: 'EXPENSE', jar: 'jar_fixed' },
  'Xe ôm, Taxi': { kind: 'EXPENSE', jar: 'jar_fixed' },
  Gốm: { kind: 'EXPENSE', jar: 'jar_guilt', askAtOrAbove: 1_000_000 },
  Sunday: { kind: 'ADVANCE' },
  'Sunday Trả': { kind: 'ADVANCE_SETTLE', settlesCategory: 'Sunday' },
  'Chuyển tiền nội bộ': { kind: 'TRANSFER_OUT' },
  'Nhận tiền nội bộ': { kind: 'TRANSFER_IN' },
  'Gửi tiết kiệm': { kind: 'SAVINGS_DEPOSIT', counterWalletId: 'SAVINGS' },
  'Rút tiết kiệm': { kind: 'SAVINGS_WITHDRAW', counterWalletId: 'SAVINGS' },
  Refund: { kind: 'REFUND' },
  'Hoàn ứng': { kind: 'SKIP' },
};

function state(): LedgerState {
  const s = goldenState();
  s.transactions = [];
  s.fundMoves = [];
  return s;
}
function opts(over: Partial<ImportOptions> = {}): ImportOptions {
  return {
    state: state(), today: TODAY, nowIso: '2026-12-12T10:00:00+07:00', importBatchId: 'b1', signConvention: 'NEGATIVE_IS_EXPENSE', dateOrder: 'dmy',
    walletMap: { '1111': 'BANK', '2222': 'CARD', 'Tiền mặt': 'CASH' }, categoryRules: rules, ...over,
  };
}
function ready(text: string, o: ImportOptions = opts()): ImportPlan {
  const r = buildImportPlan(text, o);
  if (r.status !== 'READY') throw new Error(`BLOCKED ${JSON.stringify(r.blockers)}`);
  return r.plan;
}
const blockedCodes = (text: string, o: ImportOptions = opts()) => {
  const r = buildImportPlan(text, o);
  return r.status === 'BLOCKED' ? r.blockers.map((b) => b.code) : [];
};

describe('đọc file & tách CSV', () => {
  it('BOM UTF-8 được bỏ', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('Id,Ngày\n1,2')]);
    const d = decodeCsvBytes(bytes);
    expect(d.encoding).toBe('utf-8');
    expect(d.text.startsWith('Id,')).toBe(true);
  });
  it('sai bảng mã → fallback windows-1258 và cảnh báo', () => {
    const d = decodeCsvBytes(new Uint8Array([0x4e, 0x68, 0xf3, 0x6d, 0x0a, 0xe9])); // 0xE9 đơn lẻ không phải UTF-8 hợp lệ
    expect(d.encoding).toBe('windows-1258');
    expect(d.warnings.join()).toContain('ENCODING_FALLBACK');
  });
  it('chữ bị lỗi mã hóa (Ã, Ä) được cảnh báo', () => {
    expect(decodeCsvBytes(new TextEncoder().encode('Ä‚n uá»‘ng, NhÃ³m')).warnings.join()).toContain('ENCODING_SUSPECT');
  });
  it('UTF-16LE có BOM', () => {
    const s = 'a,b';
    const buf = new Uint8Array(2 + s.length * 2);
    buf.set([0xff, 0xfe]);
    for (let i = 0; i < s.length; i++) buf[2 + i * 2] = s.charCodeAt(i);
    expect(decodeCsvBytes(buf).text).toBe('a,b');
  });
  it('dấu phân cách ; và tab', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
    expect(parseCsv('a;b\n1;2').rows).toEqual([['a', 'b'], ['1', '2']]);
  });
  it('ô có dấu phẩy, xuống dòng, ngoặc kép trong ngoặc kép', () => {
    expect(parseCsv('a,b\n"x, y","l1\nl2 ""q"""\r\n3,4').rows).toEqual([['a', 'b'], ['x, y', 'l1\nl2 "q"'], ['3', '4']]);
  });
});

describe('ô số tiền', () => {
  const v = (s: string) => parseMoneyCell(s);
  it('hợp lệ', () => {
    expect(v('1.200.000')).toEqual({ ok: true, value: 1_200_000 });
    expect(v('1,200,000.00')).toEqual({ ok: true, value: 1_200_000 });
    expect(v('(50,000)')).toEqual({ ok: true, value: -50_000 });
    expect(v('−50.000')).toEqual({ ok: true, value: -50_000 });
    expect(v('-18')).toEqual({ ok: true, value: -18 });
    expect(v('18đ')).toEqual({ ok: true, value: 18 });
    expect(v('-10000000.00')).toEqual({ ok: true, value: -10_000_000 });
    expect(v('₫ 2.500.000')).toEqual({ ok: true, value: 2_500_000 });
    expect(v('150000 VND')).toEqual({ ok: true, value: 150_000 });
  });
  it('từ chối', () => {
    expect(v('0')).toMatchObject({ ok: false, reason: 'ZERO' });
    expect(v('0.00')).toMatchObject({ ok: false, reason: 'ZERO' });
    expect(v('')).toMatchObject({ ok: false, reason: 'EMPTY' });
    expect(v('12.5')).toMatchObject({ ok: false, reason: 'FRACTION' });
    expect(v('abc')).toMatchObject({ ok: false, reason: 'NOT_A_NUMBER' });
    expect(v('1.2.34')).toMatchObject({ ok: false, reason: 'BAD_GROUPING' });
  });
});

describe('ô ngày', () => {
  it('dd/MM/yyyy, yyyy-MM-dd, năm 2 chữ số, ngày sai', () => {
    expect(parseDateCell('05/11/2026', 'dmy')).toBe('2026-11-05');
    expect(parseDateCell('5/1/26', 'dmy')).toBe('2026-01-05');
    expect(parseDateCell('2026-11-05', 'dmy')).toBe('2026-11-05');
    expect(parseDateCell('11/05/2026', 'mdy')).toBe('2026-11-05');
    expect(parseDateCell('31/02/2026', 'dmy')).toBeNull();
    expect(parseDateCell('hôm nay', 'dmy')).toBeNull();
  });
  it('phát hiện thứ tự; ngày mơ hồ 03/04/2026', () => {
    expect(detectDateOrder(['13/04/2026', '03/04/2026'])).toBe('dmy');
    expect(detectDateOrder(['04/13/2026'])).toBe('mdy');
    expect(detectDateOrder(['03/04/2026', '05/06/2026'])).toBe('AMBIGUOUS');
    expect(detectDateOrder(['13/04/2026', '04/13/2026'])).toBe('MIXED');
  });
});

describe('chặn trước khi nhập (blockers)', () => {
  const base = csv([['03/04/2026', 'Lương', '1000000']]);
  it('ngày mơ hồ → hỏi dd/MM hay MM/dd; chọn rồi thì chạy', () => {
    expect(blockedCodes(base, opts({ dateOrder: undefined }))).toContain('NEEDS_DATE_ORDER');
    expect(ready(base, opts({ dateOrder: 'dmy' })).transactions[0]!.date).toBe('2026-04-03');
    expect(ready(base, opts({ dateOrder: 'mdy' })).transactions[0]!.date).toBe('2026-03-04');
  });
  it('bắt buộc chọn quy ước dấu', () => expect(blockedCodes(csv([['13/04/2026', 'Lương', '1']]), opts({ signConvention: undefined }))).toContain('NEEDS_SIGN_CONVENTION'));
  it('ví lạ chưa ánh xạ → chặn', () => {
    const r = buildImportPlan(csv([['13/04/2026', 'Lương', '1000000', '9999']]), opts());
    expect(r).toMatchObject({ status: 'BLOCKED', blockers: [{ code: 'UNMAPPED_WALLETS', names: ['9999'] }] });
  });
  it('danh mục chưa gán → chặn, kèm số dòng', () => {
    const r = buildImportPlan(csv([['13/04/2026', 'Lạ hoắc', '-1000'], ['14/04/2026', 'Lạ hoắc', '-2000']]), opts());
    expect(r).toMatchObject({ status: 'BLOCKED', blockers: [{ code: 'UNMAPPED_CATEGORIES', names: [{ name: 'Lạ hoắc', count: 2 }] }] });
  });
  it('thiếu cột bắt buộc; gán cột tay thì chạy', () => {
    const text = 'Ngày,Loại,Tiền,Ví\n13/04/2026,Lương,1000000,1111';
    expect(blockedCodes(text)).toContain('MISSING_COLUMNS');
    const r = buildImportPlan(text, opts({ columnOverrides: { category: 1, amount: 2 } }));
    expect(r.status).toBe('READY');
  });
  it('file > 20,000 dòng bị chặn', () => {
    const rows = Array.from({ length: 20_001 }, () => ['13/04/2026', 'Lương', '1000'] as [string, string, string]);
    expect(blockedCodes(csv(rows))).toContain('TOO_MANY_ROWS');
  });
  it('inspectCsv liệt kê danh mục, ví, thứ tự ngày', () => {
    const i = inspectCsv(csv([['13/11/2026', 'Ăn uống', '-50000', '1111'], ['14/11/2026', 'Ăn uống', '-60000', '2222']]));
    expect(i.dateOrder).toBe('dmy');
    expect(i.categories[0]).toMatchObject({ name: 'Ăn uống', count: 2, negative: 2 });
    expect(i.wallets.map((w) => w.name).sort()).toEqual(['1111', '2222']);
    expect(i.missingColumns).toEqual([]);
  });
});

describe('nhập: phân loại & hũ (G.4)', () => {
  it('Ăn uống tách hũ theo từng dòng; Gửi gia đình → fixed; số nhỏ 18đ hợp lệ', () => {
    const p = ready(csv([
      ['13/11/2026', 'Ăn uống', '-99999'], ['13/11/2026', 'Ăn uống', '-100000'], ['14/11/2026', 'Gửi gia đình', '-6000000'],
      ['15/11/2026', 'Ăn uống', '-18'], ['16/11/2026', 'Xe ôm, Taxi', '-45000'],
    ]));
    const by = (a: number) => p.transactions.find((t) => t.amount === a)!;
    expect(by(99_999).jarId).toBe('jar_fixed');
    expect(by(100_000).jarId).toBe('jar_guilt');
    expect(by(6_000_000).jarId).toBe('jar_fixed');
    expect(by(18).jarId).toBe('jar_fixed');
    expect(by(45_000).category).toBe('Xe ôm, Taxi');
    expect(p.stats.expenseTotal).toBe(99_999 + 100_000 + 6_000_000 + 18 + 45_000);
  });
  it('"Lương" vào ví Credit giữ là INCOME', () => {
    const p = ready(csv([['05/11/2026', 'Lương', '20000000', '2222']]));
    expect(p.transactions[0]).toMatchObject({ type: 'INCOME', walletId: 'CARD', amount: 20_000_000 });
  });
  it('".00" rải rác không đổi id/kết quả', () => {
    const a = ready(csv([['05/11/2026', 'Lương', '20000000.00']]));
    const b = ready(csv([['05/11/2026', 'Lương', '20000000']]));
    expect(a.transactions[0]!.id).toBe(b.transactions[0]!.id);
  });
  it('dòng đánh dấu ✅ (không tính vào báo cáo) bị loại', () => {
    const p = ready(csv([['05/11/2026', 'Lương', '1000000', '1111', '', '✅'], ['06/11/2026', 'Lương', '2000000']]));
    expect(p.transactions).toHaveLength(1);
    expect(p.stats.excluded).toBe(1);
  });
  it('excludedAsAdjust: dòng ✅ đổi số dư ví nhưng là ADJUSTMENT, không vào tổng thu/chi', () => {
    const p = ready(csv([['05/11/2026', 'Cho vay', '-164000', '1111', '', '✅'], ['06/11/2026', 'Lương', '2000000']]), opts({ excludedAsAdjust: true }));
    expect(p.transactions).toHaveLength(2);
    expect(p.transactions.find((t) => t.source === 'ADJUSTMENT')).toMatchObject({ type: 'EXPENSE', amount: 164_000, category: 'Điều chỉnh số dư' });
    expect(p.stats.expenseTotal).toBe(0);
    expect(p.stats.incomeTotal).toBe(2_000_000);
  });
  it('quy tắc ADJUST: theo dấu, ADJUSTMENT, không hũ, không tính thu/chi', () => {
    const p = ready(csv([['05/11/2026', 'Quỹ lạ', '-500000'], ['06/11/2026', 'Quỹ lạ', '700000']]), opts({ categoryRules: { ...rules, 'Quỹ lạ': { kind: 'ADJUST' } } }));
    expect(p.transactions.map((t) => [t.type, t.source, t.amount])).toEqual([['EXPENSE', 'ADJUSTMENT', 500_000], ['INCOME', 'ADJUSTMENT', 700_000]]);
    expect(p.stats.incomeTotal + p.stats.expenseTotal).toBe(0);
  });
  it('danh mục SKIP bị bỏ qua và đếm', () => {
    const p = ready(csv([['05/11/2026', 'Hoàn ứng', '-1000']]));
    expect(p.transactions).toHaveLength(0);
    expect(p.stats.skipped).toBe(1);
  });
  it('Gốm ≥ 1,000,000 phải hỏi; BIZ_PAIR tạo cặp TRANSFER + EXPENSE cùng ngày ở ví BUSINESS', () => {
    const text = csv([['05/11/2026', 'Gốm', '-300000'], ['06/11/2026', 'Gốm', '-1500000']]);
    const p = ready(text);
    expect(p.transactions.map((t) => t.amount)).toEqual([300_000]);
    expect(p.quarantine).toMatchObject([{ reason: 'NEEDS_DECISION', signedAmount: -1_500_000 }]);
    const q1 = p.quarantine[0]!;
    const p2 = ready(text, opts({ decisions: { [q1.rowId]: { action: 'BIZ_PAIR', bizWalletId: 'BIZ' } } }));
    const pair = p2.transactions.filter((t) => t.date === '2026-11-06');
    expect(pair.map((t) => [t.type, t.walletId, t.toWalletId, t.jarId]).sort()).toEqual([['EXPENSE', 'BIZ', undefined, undefined], ['TRANSFER', 'BANK', 'BIZ', undefined]]);
    expect(p2.quarantine).toHaveLength(0);
    const s = state();
    s.transactions = p2.transactions;
    expect(checkInvariants(s, TODAY)).toEqual([]);
  });
  it('Refund luôn vào khu cách ly; quyết định INCOME_REFUND cần hũ (V9)', () => {
    const text = csv([['05/11/2026', 'Refund', '250000']]);
    const p = ready(text);
    expect(p.quarantine[0]).toMatchObject({ reason: 'REFUND_NEEDS_DECISION' });
    const id = p.quarantine[0]!.rowId;
    expect(ready(text, opts({ decisions: { [id]: { action: 'INCOME_REFUND', jarId: 'jar_guilt' } } })).transactions[0]).toMatchObject({ type: 'INCOME', category: 'Hoàn tiền', jarId: 'jar_guilt' });
    const bad = ready(text, opts({ decisions: { [id]: { action: 'INCOME_REFUND' } } }));
    expect(bad.transactions).toHaveLength(0);
    expect(bad.errors[0]).toMatchObject({ code: 'INVALID_TX', detail: 'V9' });
  });
  it('số dương trong danh mục chi → khu cách ly', () => {
    expect(ready(csv([['05/11/2026', 'Ăn uống', '30000']])).quarantine[0]).toMatchObject({ reason: 'POSITIVE_IN_EXPENSE_CATEGORY' });
  });
  it('quy ước ALWAYS_POSITIVE: loại theo quy tắc danh mục', () => {
    const p = ready(csv([['05/11/2026', 'Ăn uống', '50000'], ['06/11/2026', 'Lương', '1000000']]), opts({ signConvention: 'ALWAYS_POSITIVE' }));
    expect(p.transactions.map((t) => t.type).sort()).toEqual(['EXPENSE', 'INCOME']);
    expect(ready(csv([['05/11/2026', 'Lương', '-5']]), opts({ signConvention: 'ALWAYS_POSITIVE' })).errors[0]!.code).toBe('UNEXPECTED_NEGATIVE');
  });
});

describe('chuyển ví, tiết kiệm', () => {
  it('cặp khớp (ngày, số tiền, ví khác) → 1 TRANSFER', () => {
    const p = ready(csv([['05/11/2026', 'Chuyển tiền nội bộ', '-500000', '1111'], ['05/11/2026', 'Nhận tiền nội bộ', '500000', 'Tiền mặt']]));
    expect(p.transactions).toHaveLength(1);
    expect(p.transactions[0]).toMatchObject({ type: 'TRANSFER', walletId: 'BANK', toWalletId: 'CASH', amount: 500_000 });
    expect(p.stats.expenseTotal + p.stats.incomeTotal).toBe(0);
  });
  it('cặp lệch số tiền → cả hai vào khu cách ly (không tự đoán)', () => {
    const p = ready(csv([['05/11/2026', 'Chuyển tiền nội bộ', '-10000000', '1111'], ['05/11/2026', 'Nhận tiền nội bộ', '9000000', 'Tiền mặt']]));
    expect(p.transactions).toHaveLength(0);
    expect(p.quarantine.map((x) => x.reason)).toEqual(['UNPAIRED_TRANSFER', 'UNPAIRED_TRANSFER']);
  });
  it('hai phía cùng ví không ghép', () => {
    const p = ready(csv([['05/11/2026', 'Chuyển tiền nội bộ', '-5000', '1111'], ['05/11/2026', 'Nhận tiền nội bộ', '5000', '1111']]));
    expect(p.quarantine).toHaveLength(2);
  });
  it('khu cách ly giải bằng quyết định TRANSFER', () => {
    const text = csv([['05/11/2026', 'Chuyển tiền nội bộ', '-5000', '1111']]);
    const id = ready(text).quarantine[0]!.rowId;
    const p = ready(text, opts({ decisions: { [id]: { action: 'TRANSFER', counterWalletId: 'CASH' } } }));
    expect(p.transactions[0]).toMatchObject({ type: 'TRANSFER', walletId: 'BANK', toWalletId: 'CASH' });
  });
  it('Gửi/Rút tiết kiệm một phía → TRANSFER Debit ↔ Tiết kiệm', () => {
    const p = ready(csv([['05/11/2026', 'Gửi tiết kiệm', '-3000000'], ['20/11/2026', 'Rút tiết kiệm', '1000000']]));
    expect(p.transactions.map((t) => [t.walletId, t.toWalletId])).toEqual([['BANK', 'SAVINGS'], ['SAVINGS', 'BANK']]);
    const s = state();
    s.transactions = p.transactions;
    expect(checkInvariants(s, TODAY)).toEqual([]);
  });
});

describe('ADVANCE + tất toán (Sunday / Sunday Trả)', () => {
  it('tất toán FIFO, tách nhiều khoản, ví dụ chi hộ rồi được hoàn gộp', () => {
    const p = ready(csv([
      ['01/11/2026', 'Sunday', '-400000'], ['03/11/2026', 'Sunday', '-600000'], ['10/11/2026', 'Sunday Trả', '700000'],
    ]));
    const adv = p.transactions.filter((t) => t.type === 'ADVANCE');
    expect(adv).toHaveLength(4); // 2 gốc + 2 tất toán (400,000 + 300,000)
    const s = state();
    s.transactions = p.transactions;
    expect(getReceivables(s, TODAY).total).toBe(300_000);
    expect(checkInvariants(s, TODAY)).toEqual([]);
    expect(p.stats.expenseTotal + p.stats.incomeTotal).toBe(0); // không vào Thu/Chi cá nhân
  });
  it('ưu tiên khớp đúng số tiền', () => {
    const p = ready(csv([['01/11/2026', 'Sunday', '-400000'], ['02/11/2026', 'Sunday', '-600000'], ['10/11/2026', 'Sunday Trả', '600000']]));
    const settle = p.transactions.find((t) => t.settlesId)!;
    expect(settle.amount).toBe(600_000);
    expect(p.transactions.find((t) => t.id === settle.settlesId)!.amount).toBe(600_000);
  });
  it('hoàn nhiều hơn khoản chi hộ, hoặc không có ADVANCE → khu cách ly', () => {
    expect(ready(csv([['01/11/2026', 'Sunday', '-100000'], ['10/11/2026', 'Sunday Trả', '500000']])).quarantine[0]!.reason).toBe('SETTLE_EXCEEDS_ADVANCE');
    expect(ready(csv([['10/11/2026', 'Sunday Trả', '500000']])).quarantine[0]!.reason).toBe('SETTLE_WITHOUT_ADVANCE');
  });
  it('tất toán khoản phải thu đã có từ lần nhập trước (openAdvances)', () => {
    const st = state();
    st.transactions = [{ id: 'old1', date: '2026-10-01', type: 'ADVANCE', amount: 300_000, category: 'Sunday', walletId: 'BANK', note: '', source: 'IMPORT', syncStatus: 'SYNCED', createdAt: '', updatedAt: '', isDeleted: false }];
    const p = ready(csv([['10/11/2026', 'Sunday Trả', '250000']]), opts({ state: st, openAdvances: [{ id: 'old1', date: '2026-10-01', category: 'Sunday', remaining: 300_000 }] }));
    expect(p.quarantine).toHaveLength(0);
    expect(p.transactions[0]).toMatchObject({ type: 'ADVANCE', settlesId: 'old1', amount: 250_000 });
  });
});

describe('lỗi theo dòng', () => {
  it('danh mục rỗng, số 0, ngày tương lai, ngày sai, số lỗi, năm quá cũ', () => {
    const p = ready(csv([
      ['05/11/2026', '', '-1000'], ['05/11/2026', 'Ăn uống', '0'], ['13/12/2026', 'Ăn uống', '-1000'], ['31/02/2026', 'Ăn uống', '-1000'],
      ['05/11/2026', 'Ăn uống', 'abc'], ['05/11/1990', 'Ăn uống', '-1000'], ['06/11/2026', 'Ăn uống', '-1000'],
    ]));
    expect(p.errors.map((e) => e.code)).toEqual(['CATEGORY_EMPTY', 'AMOUNT_ZERO', 'DATE_FUTURE', 'DATE_INVALID', 'AMOUNT_INVALID', 'DATE_TOO_OLD']);
    expect(p.errors.map((e) => e.line)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(p.transactions).toHaveLength(1);
  });
  it('tiền tệ không phải VND bị từ chối', () => {
    expect(ready(csv([['05/11/2026', 'Lương', '100']]).replace('VND', 'USD')).errors[0]!.code).toBe('CURRENCY_NOT_VND');
  });
});

describe('chống trùng, ghi chú, riêng tư, hoàn tác', () => {
  const dup = csv([['05/11/2026', 'Ăn uống', '-50000'], ['05/11/2026', 'Ăn uống', '-50000'], ['05/11/2026', 'Ăn uống', '-50000']]);
  it('các dòng giống hệt hợp lệ trong cùng file giữ riêng (không khử trùng theo nội dung)', () => {
    const p = ready(dup);
    expect(p.transactions).toHaveLength(3);
    expect(new Set(p.transactions.map((t) => t.id)).size).toBe(3);
  });
  it('20 nhóm giống hệt (42 dòng) đều được giữ', () => {
    const rows: Array<[string, string, string]> = [];
    for (let g = 0; g < 20; g++) for (let k = 0; k < (g < 2 ? 3 : 2); k++) rows.push([`${String((g % 28) + 1).padStart(2, '0')}/11/2026`, 'Ăn uống', `-${1000 + g}`]);
    expect(ready(csv(rows)).transactions).toHaveLength(rows.length);
    expect(rows.length).toBe(42);
  });
  it('Id trong file lặp lại / reset mỗi tháng không ảnh hưởng', () => {
    const a = ready(csv([['05/10/2026', 'Ăn uống', '-50000', '1111', '', '', '1']]));
    const b = ready(csv([['05/11/2026', 'Ăn uống', '-50000', '1111', '', '', '1']]));
    expect(a.transactions[0]!.id).not.toBe(b.transactions[0]!.id);
  });
  it('nhập lại cùng file → không nhân đôi', () => {
    const text = csv([['05/11/2026', 'Ăn uống', '-50000'], ['06/11/2026', 'Lương', '1000000']]);
    const first = ready(text);
    const s = state();
    s.transactions = first.transactions;
    const again = ready(text, opts({ state: s }));
    expect(again.transactions).toHaveLength(0);
    expect(again.stats.alreadyImported).toBe(2);
    expect(ready(text).transactions.map((t) => t.id)).toEqual(first.transactions.map((t) => t.id));
  });
  it('mặc định KHÔNG nhập ghi chú; bật thì che 12+ chữ số và SĐT, cắt 200 ký tự', () => {
    const text = csv([['05/11/2026', 'Ăn uống', '-50000', '1111', 'tra no Nguyen Van A 123456789012 sdt 0912 345 678']]);
    expect(ready(text).transactions[0]!.note).toBe('');
    const n = ready(text, opts({ includeNotes: true })).transactions[0]!.note;
    expect(n).not.toMatch(/\d{12}/);
    expect(n).toContain('[sđt]');
    const long = ready(csv([['05/11/2026', 'Ăn uống', '-50000', '1111', 'x'.repeat(300)]]), opts({ includeNotes: true }));
    expect(long.transactions[0]!.note).toHaveLength(200);
    expect(long.stats.truncatedNotes).toBe(1);
  });
  it('tên ví gốc (đuôi thẻ) và tên người không lọt vào kết quả', () => {
    const p = ready(csv([['05/11/2026', 'Ăn uống', '-50000', '1111', 'Nguyen Van A']]));
    const json = JSON.stringify(p);
    expect(json).not.toContain('1111');
    expect(json).not.toContain('Nguyen');
  });
  it('lô đặt đúng metadata; hoàn tác lô xóa mềm', () => {
    const p = ready(csv([['05/11/2026', 'Ăn uống', '-50000'], ['06/11/2026', 'Lương', '1000000']]));
    expect(p.transactions.every((t) => t.source === 'IMPORT' && t.importBatchId === 'b1' && t.syncStatus === 'PENDING' && !t.isDeleted)).toBe(true);
    const undone = undoImportBatch([...p.transactions, { ...p.transactions[0]!, id: 'other', importBatchId: 'b2' }], 'b1', '2026-12-13T00:00:00+07:00');
    expect(undone.filter((t) => t.isDeleted)).toHaveLength(2);
    expect(undone.find((t) => t.id === 'other')!.isDeleted).toBe(false);
  });
  it('chunk 500 dòng', () => expect(chunk(Array.from({ length: 1201 }, (_, i) => i)).map((c) => c.length)).toEqual([500, 500, 201]));
  it('batchId mặc định tất định theo nội dung file', () => {
    const text = csv([['05/11/2026', 'Lương', '1000000']]);
    const o = opts({ importBatchId: undefined });
    expect(ready(text, o).batchId).toBe(ready(text, o).batchId);
  });
  it('số dư mở đầu = số dư thực − hiệu ứng giao dịch đã nhập', () => {
    const p = ready(csv([['05/11/2026', 'Lương', '1000000'], ['06/11/2026', 'Ăn uống', '-300000']]));
    const s = state();
    s.transactions = p.transactions;
    s.wallets = s.wallets.map((w) => (w.id === 'BANK' ? { ...w, openingBalance: 0 } : w));
    expect(suggestOpeningBalance(s, 'BANK', 5_000_000)).toBe(4_300_000);
  });
});
