// Gói 2B tiếp: nhãn (#), trường "Với", cờ "không tính vào báo cáo". Chỉ số giả.
import { describe, expect, it } from 'vitest';
import { goldenState, tx } from '../test/fixtures';
import { buildComparison } from '../utils/compare';
import { buildCsv, CSV_HEADER } from '../utils/exportCsv';
import { allTags, parseTags } from '../utils/tags';
import { emptyFilter, matchesFilter, totalsOf } from '../utils/txFilter';
import { checkInvariants, getJarSpent, getNetWorth, getPeriodReport, getRangeReport, getWalletBalance } from '../utils/accountingEngine';
import { validateTransaction } from '../utils/validate';
import { getPeriod } from '../utils/dateUtils';
import { emptyMeta } from './model';
import type { Core } from './mutations';
import { saveTransaction } from './mutations';
import { buildBatch, mergePulled } from './sync';

const NOW = '2026-04-20T10:00:00+07:00';
const TODAY = '2026-04-20';
const core = (): Core => ({ data: { ...goldenState(), recurring: [] }, meta: emptyMeta() });

describe('parseTags', () => {
  it('bỏ #, chữ thường, bỏ trùng và ký tự lạ, giữ tiếng Việt, tối đa 5', () => {
    expect(parseTags('#SinhNhật, #sinhnhật  #cong-tac #a!b')).toEqual(['sinhnhật', 'cong-tac', 'ab']);
    expect(parseTags('#1 #2 #3 #4 #5 #6 #7')).toEqual(['1', '2', '3', '4', '5']);
    expect(parseTags('#' + 'x'.repeat(40))[0]).toHaveLength(24);
    expect(parseTags(undefined)).toEqual([]);
    expect(parseTags('  ')).toEqual([]);
  });
  it('allTags xếp theo số lần dùng, bỏ giao dịch đã xóa', () => {
    const t = (id: string, tags: string, isDeleted = false) => tx({ id, date: TODAY, type: 'EXPENSE', amount: 1000, walletId: 'BANK', tags, isDeleted });
    expect(allTags([t('1', 'b,a'), t('2', 'b'), t('3', 'z,z', true)])).toEqual(['b', 'a']);
  });
});

describe('không tính vào báo cáo', () => {
  const withExcluded = (): Core => {
    const base = core();
    const r = saveTransaction(base, tx({ id: 'X1', date: '2026-04-15', type: 'EXPENSE', amount: 700_000, walletId: 'BANK', jarId: 'jar_guilt', category: 'Quà tặng', syncStatus: 'PENDING', excludeFromReport: true }), TODAY, NOW);
    expect(r.ok).toBe(true);
    const r2 = saveTransaction(r.core, tx({ id: 'X2', date: '2026-04-16', type: 'INCOME', amount: 300_000, walletId: 'BANK', category: 'Thu khác', syncStatus: 'PENDING', excludeFromReport: true }), TODAY, NOW);
    expect(r2.ok).toBe(true);
    return r2.core;
  };
  it('Thu/Chi, so sánh các tháng, tổng bộ lọc bỏ qua; số dư ví, net worth, hũ vẫn tính; bất biến vẫn sạch', () => {
    const a = core().data, b = withExcluded().data;
    const rA = getRangeReport(a, '2026-04-01', '2026-05-01'), rB = getRangeReport(b, '2026-04-01', '2026-05-01');
    expect(rB).toEqual(rA);
    expect(getRangeReport(b, '2026-04-01', '2026-05-01', { includeExcluded: true }).income).toBe(rA.income + 300_000);
    expect(getPeriodReport(b, getPeriod(TODAY, 1)).netExpense).toBe(rA.netExpense);
    expect(getWalletBalance(b, 'BANK')).toBe(getWalletBalance(a, 'BANK') - 700_000 + 300_000);
    expect(getNetWorth(b)).toBe(getNetWorth(a) - 400_000);
    expect(getJarSpent(b, 'jar_guilt', getPeriod(TODAY, 1))).toBe(getJarSpent(a, 'jar_guilt', getPeriod(TODAY, 1)) + 700_000);
    expect(checkInvariants(b, '2026-04-30')).toEqual([]);
    const cmp = (s: typeof a) => buildComparison(s, TODAY).rows.find((r) => r.key === '2026-04')!;
    expect(cmp(b).expense).toBe(cmp(a).expense);
    expect(cmp(b).income).toBe(cmp(a).income);
    expect(cmp(b).byCategory['Quà tặng']).toBe(cmp(a).byCategory['Quà tặng']);
    expect(totalsOf(b.transactions.filter((t) => t.id === 'X1' || t.id === 'X2'))).toEqual({ count: 2, income: 0, expense: 0 });
  });
});

describe('lọc và tìm', () => {
  const t1 = tx({ id: 'a', date: TODAY, type: 'EXPENSE', amount: 50_000, walletId: 'BANK', category: 'Cafe', note: 'sáng', tags: 'cafe,congtac', withWho: 'Bạn A' });
  const t2 = tx({ id: 'b', date: TODAY, type: 'EXPENSE', amount: 90_000, walletId: 'BANK', category: 'Ăn ngoài', note: '', tags: 'sinhnhật', excludeFromReport: true });
  const t3 = tx({ id: 'c', date: TODAY, type: 'EXPENSE', amount: 10_000, walletId: 'BANK', category: 'Khác', note: 'x' });
  const ids = (f: Partial<ReturnType<typeof emptyFilter>>) => [t1, t2, t3].filter((t) => matchesFilter(t, { ...emptyFilter(), ...f })).map((t) => t.id);
  it('theo nhãn (ít nhất một), Với, cờ, và #nhãn trong ô tìm', () => {
    expect(ids({ tags: ['congtac'] })).toEqual(['a']);
    expect(ids({ tags: ['congtac', 'sinhnhật'] })).toEqual(['a', 'b']);
    expect(ids({ who: 'bạn' })).toEqual(['a']);
    expect(ids({ noReport: true })).toEqual(['b']);
    expect(ids({ text: '#cong' })).toEqual(['a']);
    expect(ids({ text: '#sinhnhật ăn' })).toEqual(['b']);
    expect(ids({ text: 'cafe sáng' })).toEqual(['a']);
    expect(ids({ text: 'bạn a' })).toEqual(['a']);
    expect(ids({ text: '#khongco' })).toEqual([]);
    expect(ids({})).toEqual(['a', 'b', 'c']);
  });
});

describe('kiểm tra, đồng bộ, xuất CSV', () => {
  const base = { id: 'n1', date: '2026-04-15', type: 'EXPENSE' as const, amount: 1000, walletId: 'BANK', jarId: 'jar_fixed' as const, category: 'Cafe' };
  it('từ chối nhãn sai chuẩn hoặc "Với" quá dài; chấp nhận khi hợp lệ', () => {
    const ctx = { ...goldenState(), today: TODAY };
    const errs = (o: object) => validateTransaction(tx({ ...base, ...o }), ctx).filter((i) => i.severity === 'ERROR').map((i) => i.code);
    expect(errs({ tags: 'a,b', withWho: 'x' })).toEqual([]);
    expect(errs({ tags: '#a' })).toContain('TAGS');
    expect(errs({ tags: 'a,b,c,d,e,f' })).toContain('TAGS');
    expect(errs({ withWho: 'x'.repeat(81) })).toContain('WITH');
  });
  it('lô đồng bộ mang đủ trường mới; kéo về: false/rỗng bị bỏ, giá trị thật được nhận', () => {
    const r = saveTransaction(core(), tx({ ...base, syncStatus: 'PENDING', tags: 'a', withWho: 'Bạn A', excludeFromReport: true }), TODAY, NOW);
    expect(buildBatch(r.core).push.Transactions![0]).toMatchObject({ tags: 'a', withWho: 'Bạn A', excludeFromReport: true });
    const server = { ...base, note: '', source: 'MANUAL', createdAt: NOW, updatedAt: '2030-01-01T00:00:00+07:00', isDeleted: false, excludeFromReport: false, tags: '', withWho: '', serverSeq: 3 };
    const m = mergePulled(core(), 'Transactions', server).data.transactions.find((t) => t.id === 'n1')!;
    expect('excludeFromReport' in m || 'tags' in m || 'withWho' in m).toBe(false);
    const m2 = mergePulled(core(), 'Transactions', { ...server, excludeFromReport: true, tags: 'x,y', withWho: 'B' }).data.transactions.find((t) => t.id === 'n1')!;
    expect(m2).toMatchObject({ excludeFromReport: true, tags: 'x,y', withWho: 'B' });
  });
  it('xuất CSV có 3 cột mới và chống công thức', () => {
    const d = goldenState();
    const csv = buildCsv([tx({ ...base, tags: 'a,b', withWho: '=cmd', excludeFromReport: true })], d.wallets);
    expect(CSV_HEADER.slice(-3)).toEqual(['Nhãn', 'Với', 'Không tính vào báo cáo']);
    expect(csv).toContain('#a #b');
    expect(csv).toContain("'=cmd");
    expect(csv.trimEnd().endsWith(',x')).toBe(true);
  });
});
