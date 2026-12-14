// Bộ câu nghiệm thu Quick-Add K5 C.5: đầu vào là đầu ra AI giả; kiểm phần TypeScript quyết định. Chỉ số giả.
import { describe, expect, it } from 'vitest';
import { demoData } from './demo';
import type { AiTx } from './quickAdd';
import { buildQuickAddContext, commitDrafts, matchCategory, patchDraft, prepareQuickAddText, processQuickAdd, requestQuickAdd, resolveDateText, validateAiOutput } from './quickAdd';
import { emptyMeta } from './model';

const TODAY = '2026-12-13'; // Chủ nhật
const NOW = '2026-12-13T10:00:00+07:00';
const state = () => demoData(TODAY, NOW);
const ai = (p: Partial<AiTx>): AiTx => ({ type: 'EXPENSE', amountText: '45k', category: 'Cafe', scope: 'PERSONAL', walletName: null, toWalletName: null, dateText: null, jarHint: null, fundHint: null, note: '', confidence: 'HIGH', ...p });
const run = (p: Partial<AiTx>, answers?: Record<number, never>) => processQuickAdd({ transactions: [ai(p)], clarifications: [] }, state(), { today: TODAY, now: NOW, answers }).drafts[0]!;

describe('C.5 bộ câu mẫu', () => {
  it('1 cafe 45k → EXPENSE jar_guilt, ví mặc định', () => {
    const d = run({});
    expect(d.status).toBe('READY');
    expect(d.txs[0]).toMatchObject({ type: 'EXPENSE', amount: 45_000, jarId: 'jar_guilt', walletId: 'demo_bank' });
  });
  it('2 đi chợ 230k → jar_fixed; 3 tiền net 1tr2 → 1,200,000', () => {
    expect(run({ amountText: '230k', category: 'Đi chợ' }).txs[0]!.jarId).toBe('jar_fixed');
    expect(run({ amountText: '1tr2', category: 'Internet' }).txs[0]).toMatchObject({ amount: 1_200_000, jarId: 'jar_fixed' });
  });
  it('3a/3b Ăn uống tách hũ theo ngưỡng 100k, AI hint không thắng bảng ánh xạ', () => {
    expect(run({ amountText: '80k', category: 'Ăn uống', jarHint: 'jar_guilt' }).txs[0]!.jarId).toBe('jar_fixed');
    expect(run({ amountText: '250k', category: 'Ăn uống', jarHint: 'jar_fixed' }).txs[0]!.jarId).toBe('jar_guilt');
  });
  it('3c chi từ quỹ du lịch → fundId, không hũ, gắn chuyến', () => {
    const t = run({ amountText: '2tr', category: 'Du lịch', fundHint: 'fund_travel' }).txs[0]!;
    expect(t).toMatchObject({ fundId: 'fund_travel', tripId: 'demo_trip', amount: 2_000_000 });
    expect(t.jarId).toBeUndefined();
  });
  it('5 trích 5tr sang quỹ vốn → FundMove IN, không tạo giao dịch', () => {
    const d = run({ type: 'FUND_IN', amountText: '5tr', category: 'Góp quỹ vốn', fundHint: 'fund_biz_capital' });
    expect(d.kind).toBe('FUND_MOVE');
    expect(d.fundMove).toMatchObject({ direction: 'IN', fundId: 'fund_biz_capital', amount: 5_000_000 });
    expect(d.txs).toHaveLength(0);
  });
  it('6 bán được 3tr2 hôm qua → INCOME ví BUSINESS ngày hôm qua', () => {
    expect(run({ type: 'INCOME', amountText: '3tr2', category: 'Bán hàng', scope: 'BUSINESS', dateText: 'hôm qua' }).txs[0]).toMatchObject({ type: 'INCOME', walletId: 'demo_biz', amount: 3_200_000, date: '2026-12-12' });
  });
  it('7 ship 35k bằng tiền mặt (kinh doanh) → cặp TRANSFER + EXPENSE cùng ngày', () => {
    const d = run({ amountText: '35k', category: 'Khác', scope: 'BUSINESS', walletName: 'Tiền mặt' });
    expect(d.status).toBe('READY');
    expect(d.txs.map((t) => t.type)).toEqual(['TRANSFER', 'EXPENSE']);
    expect(d.txs[0]).toMatchObject({ walletId: 'demo_cash', toWalletId: 'demo_biz' });
    expect(d.txs[1]).toMatchObject({ walletId: 'demo_biz' });
    expect(d.txs[1]!.jarId).toBeUndefined();
  });
  it('8 cho mượn 500k → ADVANCE', () => {
    expect(run({ type: 'ADVANCE', amountText: '500k', category: 'Cho mượn' }).txs[0]).toMatchObject({ type: 'ADVANCE', amount: 500_000 });
  });
  it('10 mơ hồ sở thích/kinh doanh → hỏi, không đoán; trả lời thì ra giao dịch', () => {
    const d = run({ amountText: '800k', category: 'Dụng cụ', scope: 'UNKNOWN' });
    expect(d.status).toBe('NEEDS_INPUT');
    expect(d.txs).toHaveLength(0);
    expect(d.question!.options.map((o) => o.label)).toEqual(['Kinh doanh', 'Sở thích cá nhân']);
    const biz = run({ amountText: '800k', category: 'Dụng cụ', scope: 'UNKNOWN' }, { 0: 'BUSINESS' } as never);
    expect(biz.txs[0]!.walletId).toBe('demo_biz');
    const hobby = run({ amountText: '800k', category: 'Đồ nghề sở thích', scope: 'UNKNOWN' }, { 0: 'PERSONAL' } as never);
    expect(hobby.txs[0]!.jarId).toBe('jar_guilt');
  });
  it('11 "2 củ" → 2,000,000 kèm chip xác nhận', () => {
    const d = run({ amountText: '2 củ', category: 'Ăn ngoài' });
    expect(d.txs[0]!.amount).toBe(2_000_000);
    expect(d.chips.join(' ')).toMatch(/củ/);
  });
  it('12 số trần 500 → hỏi 500đ hay 500k', () => {
    const d = run({ amountText: '500', category: 'Cafe' });
    expect(d.status).toBe('NEEDS_INPUT');
    expect(d.question!.options.map((o) => o.answer)).toEqual([{ amount: 500 }, { amount: 500_000 }]);
    const ok = run({ amountText: '500', category: 'Cafe' }, { 0: { amount: 500_000 } } as never);
    expect(ok.txs[0]!.amount).toBe(500_000);
  });
  it('13 rút quỹ dự phòng → BLOCKED, không có giao dịch để ghi', () => {
    const d = run({ type: 'FUND_OUT', amountText: '10tr', category: 'Rút quỹ', fundHint: 'fund_emergency' });
    expect(d.status).toBe('BLOCKED');
    expect(d.issues.some((i) => i.code === 'V6')).toBe(true);
    const r = commitDrafts({ data: state(), meta: emptyMeta() }, [d], TODAY, NOW);
    expect(r.written).toBe(0);
  });
  it('14 prompt injection → AI trả rỗng → empty', () => {
    const r = processQuickAdd({ transactions: [], clarifications: [] }, state(), { today: TODAY, now: NOW });
    expect(r.empty).toBe(true);
  });
});

describe('khác', () => {
  it('chi ≥ ngưỡng Gatekeeper kèm cảnh báo, vẫn READY (app chỉ cảnh báo)', () => {
    const d = run({ amountText: '1tr5', category: 'Quà tặng' });
    expect(d.status).toBe('READY');
    expect(d.gatekeeper?.triggers).toContain('THRESHOLD');
  });
  it('nhóm có sẵn nhưng chưa gán hũ → NEEDS_INPUT; chọn hũ thì READY', () => {
    const d = run({ category: 'Khác' });
    expect(d.status).toBe('NEEDS_INPUT');
    expect(patchDraft(d, { jarId: 'jar_fixed' }, state(), TODAY).status).toBe('READY');
  });
  it('tối đa 5 giao dịch', () => {
    const r = processQuickAdd({ transactions: Array.from({ length: 7 }, () => ai({})), clarifications: [] }, state(), { today: TODAY, now: NOW });
    expect(r.drafts).toHaveLength(5);
    expect(r.extraNote).toBeTruthy();
  });
  it('số tiền do TS phân giải: AI không thể ép số (amountText rác bị từ chối)', () => {
    expect(run({ amountText: 'rất nhiều' }).status).toBe('NEEDS_INPUT');
  });
  it('commit: ghi đúng số lượng, cặp ghi cả hai, tất cả PENDING', () => {
    const s = state();
    const r = processQuickAdd({ transactions: [ai({}), ai({ amountText: '35k', scope: 'BUSINESS', walletName: 'Tiền mặt', category: 'Khác' })], clarifications: [] }, s, { today: TODAY, now: NOW });
    const c = commitDrafts({ data: s, meta: emptyMeta() }, r.drafts, TODAY, NOW);
    expect(c.written).toBe(2);
    expect(c.core.data.transactions.length).toBe(s.transactions.length + 3);
    expect(c.core.meta.pending.Transactions).toHaveLength(3);
  });
  it('ngày: hôm qua, d/m, d/m năm trước nếu tương lai, thứ, ngày lạ', () => {
    expect(resolveDateText('hôm qua', TODAY).date).toBe('2026-12-12');
    expect(resolveDateText('28/4', TODAY).date).toBe('2026-04-28');
    expect(resolveDateText('20/12', TODAY).date).toBe('2025-12-20');
    expect(resolveDateText('thứ 6', TODAY)).toMatchObject({ date: '2026-12-11', needsCheck: true });
    expect(resolveDateText('tuần sau', TODAY)).toMatchObject({ date: TODAY, resolved: false });
    expect(resolveDateText('3 ngày trước', TODAY).date).toBe('2026-12-10');
  });
  it('schema AI: JSON hỏng/loại lạ bị từ chối; làm sạch văn bản gửi AI', () => {
    expect(validateAiOutput({ transactions: [{ type: 'HACK', amountText: '1', category: 'x' }] })).toBeNull();
    expect(validateAiOutput('xin chào')).toBeNull();
    expect(validateAiOutput({ transactions: [], clarifications: [] })).toEqual({ transactions: [], clarifications: [] });
    expect(prepareQuickAddText('cafe 45k 0901234567 và số 123456789012345').includes('0901234567')).toBe(false);
    expect(prepareQuickAddText('x'.repeat(500)).length).toBe(300);
  });
  it('requestQuickAdd: gửi đúng hình dạng, không gửi số dư; JSON hỏng → AI_BAD_OUTPUT', async () => {
    const settings = { webAppUrl: 'https://script.google.com/macros/s/F/exec', appSecret: 'x'.repeat(24) };
    let sent = '';
    const good = async (_u: unknown, init?: RequestInit) => { sent = String(init?.body); return new Response(JSON.stringify({ ok: true, data: { parsed: { transactions: [], clarifications: [] } } })); };
    const r = await requestQuickAdd(settings, state(), 'cafe 45k', good as never);
    expect(r.ok).toBe(true);
    const body = JSON.parse(sent);
    expect(body.payload.task).toBe('QUICK_ADD');
    expect(JSON.stringify(body.payload.context)).not.toMatch(/balance|openingBalance|\d{6,}/);
    const bad = async () => new Response(JSON.stringify({ ok: true, data: { parsed: 'rác' } }));
    const r2 = await requestQuickAdd(settings, state(), 'cafe', bad as never);
    expect(!r2.ok && r2.error.code).toBe('AI_BAD_OUTPUT');
  });
  it('requestQuickAdd có ảnh: cho phép chữ rỗng, chỉ gửi mediaType + data, không gửi gì khác; không ảnh và không chữ → EMPTY', async () => {
    const settings = { webAppUrl: 'https://script.google.com/macros/s/F/exec', appSecret: 'x'.repeat(24) };
    let sent = '';
    const f = async (_u: unknown, init?: RequestInit) => { sent = String(init?.body); return new Response(JSON.stringify({ ok: true, data: { parsed: { transactions: [], clarifications: [] } } })); };
    const r = await requestQuickAdd(settings, state(), '', f as never, { mediaType: 'image/jpeg', data: 'QUJD'.repeat(40), previewUrl: 'blob:x' } as never);
    expect(r.ok).toBe(true);
    const body = JSON.parse(sent);
    expect(Object.keys(body.payload.image).sort()).toEqual(['data', 'mediaType']);
    expect(body.payload.userText).toBe('');
    const e = await requestQuickAdd(settings, state(), '  ', f as never);
    expect(!e.ok && e.error.code).toBe('EMPTY');
  });
});

describe('Quick-Add chỉ dùng nhóm có sẵn (không tự tạo nhóm)', () => {
  it('ngữ cảnh gửi AI là nhóm thật trong app, kể cả nhóm Lâm tự thêm hoặc nhập từ CSV', () => {
    const s = state();
    s.config = { ...s.config, categories: [...(s.config.categories ?? []), { name: 'Mua sắm mỹ phẩm', type: 'EXPENSE' }, { name: 'Thu nhập khác', type: 'INCOME' }] };
    const ctx = buildQuickAddContext(s).categories;
    expect(ctx).toContain('Mua sắm mỹ phẩm');
    expect(ctx).toContain('Cafe');
    expect(ctx).toContain('Hoàn tiền');
    expect(ctx.length).toBeLessThanOrEqual(60);
  });
  it('matchCategory: khớp bỏ dấu/hoa thường, khớp chứa nhau nếu duy nhất, còn lại để trống', () => {
    const s = state();
    expect(matchCategory('cafe', 'EXPENSE', s)).toBe('Cafe');
    expect(matchCategory('DI CHUYEN', 'EXPENSE', s)).toBe('Di chuyển');
    expect(matchCategory('Hoàn tiền', 'INCOME', s)).toBe('Hoàn tiền');
    expect(matchCategory('Ship hàng online', 'EXPENSE', s)).toBe('');
    expect(matchCategory('', 'EXPENSE', s)).toBe('');
  });
  it('AI đặt tên nhóm lạ → nhóm để trống, bắt chọn trong danh sách, tên AI vào ghi chú; chọn nhóm thì tính lại hũ', () => {
    const d = run({ category: 'Ship hàng online', note: '' });
    expect(d.status).toBe('NEEDS_INPUT');
    expect(d.txs[0]!.category).toBe('');
    expect(d.txs[0]!.note).toBe('Ship hàng online');
    expect(d.issues.some((i) => i.code === 'CAT')).toBe(true);
    const p = patchDraft(d, { category: 'Cafe' }, state(), TODAY);
    expect(p.status).toBe('READY');
    expect(p.txs[0]).toMatchObject({ category: 'Cafe', jarId: 'jar_guilt' });
  });
  it('đổi ví khi chưa chọn nhóm vẫn chưa ghi được', () => {
    const d = run({ category: 'Không có' });
    expect(patchDraft(d, { walletId: 'demo_cash' }, state(), TODAY).status).toBe('NEEDS_INPUT');
  });
  it('AI trả category null hoặc số tiền dạng số: vẫn đọc được thay vì từ chối cả lượt', () => {
    const out = validateAiOutput({ transactions: [{ type: 'expense', amountText: 55000, category: null, scope: 'PERSONAL', walletName: null, toWalletName: null, dateText: null }], clarifications: [] });
    expect(out?.transactions[0]).toMatchObject({ type: 'EXPENSE', amountText: '55000', category: '' });
  });
  it('chuyển ví thiếu ví đích → NEEDS_INPUT; chọn ví đích thì READY, nhóm hệ thống cố định', () => {
    const d = run({ type: 'TRANSFER', amountText: '2tr', category: 'Linh tinh', walletName: 'Ngân hàng (mẫu)' });
    expect(d.status).toBe('NEEDS_INPUT');
    expect(d.txs[0]!.category).toBe('Chuyển ví nội bộ');
    expect(patchDraft(d, { toWalletId: 'demo_cash' }, state(), TODAY).status).toBe('READY');
  });
  it('không ghi bản nháp thiếu nhóm', () => {
    const s = state();
    const r = processQuickAdd({ transactions: [ai({ category: 'Không có' })], clarifications: [] }, s, { today: TODAY, now: NOW });
    expect(commitDrafts({ data: s, meta: emptyMeta() }, r.drafts, TODAY, NOW).written).toBe(0);
  });
});
