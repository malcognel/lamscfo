// Quick-Add (K5 C.1, C.5): AI chỉ chép nguyên văn; mọi số, ngày, ví, hũ do TypeScript quyết. Người dùng bấm Xác nhận mới ghi sổ.
import type { FundId, FundMove, JarId, Transaction, Wallet } from '../types/finance';
import { REFUND_CATEGORY } from '../types/finance';
import { inferJar, pickerCategories } from './categories';
import type { Core } from './mutations';
import { saveFundMove, saveTransaction } from './mutations';
import type { ApiResult } from './api';
import { callApi } from './api';
import type { Settings } from './model';
import { newId } from './model';
import { addDays, isValidYmd, makeYmd, parseYmd } from '../utils/dateUtils';
import { parseVndAmount } from '../utils/moneyParser';
import { scrubPII } from '../utils/scrubPII';
import { evaluateGatekeeper, getReceivables, resolveJarForCategory } from '../utils/accountingEngine';
import type { GatekeeperResult } from '../utils/accountingEngine';
import { validateFundMove, validateTransaction, hasErrors } from '../utils/validate';
import type { LedgerState, ValidationIssue } from '../types/finance';

export const MAX_QA_TX = 5;
export const MAX_QA_CHARS = 300;

export type AiType = 'EXPENSE' | 'INCOME' | 'TRANSFER' | 'ADVANCE' | 'FUND_IN' | 'FUND_OUT';
export type AiScope = 'PERSONAL' | 'BUSINESS' | 'UNKNOWN';
export interface AiTx {
  type: AiType; amountText: string; category: string; scope: AiScope;
  walletName: string | null; toWalletName: string | null; dateText: string | null;
  jarHint: JarId | null; fundHint: FundId | null; note: string; confidence: 'HIGH' | 'LOW';
}
export interface AiClarification { index: number; question: string; options: string[] }
export interface AiParsed { transactions: AiTx[]; clarifications: AiClarification[] }

const TYPES: AiType[] = ['EXPENSE', 'INCOME', 'TRANSFER', 'ADVANCE', 'FUND_IN', 'FUND_OUT'];
const str = (v: unknown): v is string => typeof v === 'string';
const strOrNull = (v: unknown): v is string | null | undefined => v === null || v === undefined || typeof v === 'string';

/** Kiểm schema đầu ra AI. Sai → null (AI_BAD_OUTPUT). Không tin bất kỳ trường nào ngoài schema. */
export function validateAiOutput(raw: unknown): AiParsed | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as { transactions?: unknown; clarifications?: unknown };
  if (!Array.isArray(o.transactions)) return null;
  const txs: AiTx[] = [];
  for (const r of o.transactions) {
    if (!r || typeof r !== 'object') return null;
    const t = r as Record<string, unknown>;
    const type = (str(t.type) ? t.type.trim().toUpperCase() : '') as AiType;
    const amountText = str(t.amountText) ? t.amountText : typeof t.amountText === 'number' && Number.isFinite(t.amountText) ? String(t.amountText) : null;
    const category = str(t.category) ? t.category : t.category === null || t.category === undefined ? '' : null; // AI bỏ trống nhóm: TypeScript bắt chọn trong danh sách
    if (!TYPES.includes(type) || amountText === null || category === null) return null;
    if (!strOrNull(t.walletName) || !strOrNull(t.toWalletName) || !strOrNull(t.dateText)) return null;
    const scope: AiScope = t.scope === 'BUSINESS' || t.scope === 'UNKNOWN' ? t.scope : 'PERSONAL';
    txs.push({
      type, amountText, category: category.slice(0, 60), scope,
      walletName: (t.walletName as string | null | undefined) ?? null, toWalletName: (t.toWalletName as string | null | undefined) ?? null,
      dateText: (t.dateText as string | null | undefined) ?? null,
      jarHint: t.jarHint === 'jar_fixed' || t.jarHint === 'jar_guilt' ? t.jarHint : null,
      fundHint: t.fundHint === 'fund_biz_capital' || t.fundHint === 'fund_travel' || t.fundHint === 'fund_emergency' ? t.fundHint : null,
      note: str(t.note) ? t.note.slice(0, 200) : '', confidence: t.confidence === 'LOW' ? 'LOW' : 'HIGH',
    });
  }
  const clar: AiClarification[] = [];
  if (Array.isArray(o.clarifications)) {
    for (const c of o.clarifications) {
      const x = c as Partial<AiClarification>;
      if (x && Number.isInteger(x.index) && str(x.question)) clar.push({ index: x.index as number, question: x.question, options: Array.isArray(x.options) ? x.options.filter(str).slice(0, 4) : [] });
    }
  }
  return { transactions: txs, clarifications: clar };
}

/* ───────── ngày ───────── */
export interface DateResolution { date: string; resolved: boolean; needsCheck: boolean }

const WEEKDAY: Record<string, number> = { 'chủ nhật': 0, cn: 0, 'thứ 2': 1, 'thứ hai': 1, 'thứ 3': 2, 'thứ ba': 2, 'thứ 4': 3, 'thứ tư': 3, 'thứ 5': 4, 'thứ năm': 4, 'thứ 6': 5, 'thứ sáu': 5, 'thứ 7': 6, 'thứ bảy': 6 };
const dowOf = (ymd: string): number => { const { y, m, d } = parseYmd(ymd); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };

export function resolveDateText(dateText: string | null, today: string): DateResolution {
  const s = (dateText ?? '').normalize('NFC').trim().toLowerCase();
  if (s === '' || s === 'hôm nay' || s === 'nay' || s === 'bữa nay') return { date: today, resolved: true, needsCheck: false };
  if (s === 'hôm qua' || s === 'qua' || s === 'bữa qua') return { date: addDays(today, -1), resolved: true, needsCheck: false };
  if (s === 'hôm kia' || s === 'kia') return { date: addDays(today, -2), resolved: true, needsCheck: false };
  const ago = /^(\d{1,2})\s*ngày\s*trước$/.exec(s);
  if (ago) return { date: addDays(today, -Number(ago[1])), resolved: true, needsCheck: false };
  const dm = /^(?:ngày\s*)?(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{4}))?$/.exec(s);
  if (dm) {
    const day = Number(dm[1]); const mon = Number(dm[2]);
    let y = dm[3] ? Number(dm[3]) : parseYmd(today).y;
    let ymd = isValidYmd(makeYmd(y, mon, day)) && mon >= 1 && mon <= 12 ? makeYmd(y, mon, day) : '';
    if (ymd && !dm[3] && ymd > today) { y -= 1; ymd = isValidYmd(makeYmd(y, mon, day)) ? makeYmd(y, mon, day) : ''; }
    if (ymd && ymd <= today) return { date: ymd, resolved: true, needsCheck: false };
  }
  const dayOnly = /^ngày\s*(\d{1,2})$/.exec(s);
  if (dayOnly) {
    const { y, m } = parseYmd(today);
    let ymd = isValidYmd(makeYmd(y, m, Number(dayOnly[1]))) ? makeYmd(y, m, Number(dayOnly[1])) : '';
    if (ymd && ymd > today) { const py = m === 1 ? y - 1 : y; const pm = m === 1 ? 12 : m - 1; ymd = isValidYmd(makeYmd(py, pm, Number(dayOnly[1]))) ? makeYmd(py, pm, Number(dayOnly[1])) : ''; }
    if (ymd) return { date: ymd, resolved: true, needsCheck: false };
  }
  const wd = WEEKDAY[s];
  if (wd !== undefined) {
    let d = today;
    for (let i = 0; i < 7 && dowOf(d) !== wd; i++) d = addDays(d, -1);
    return { date: d, resolved: true, needsCheck: true };
  }
  return { date: today, resolved: false, needsCheck: true };
}

/* ───────── ngữ cảnh gửi AI: chỉ tên ví/loại và danh mục, không số dư ───────── */
export function buildQuickAddContext(state: LedgerState): { wallets: Array<{ name: string; type: string }>; categories: string[] } {
  // Danh sách nhóm THẬT đang có trong app (nhóm chi dùng nhiều nhất trước, rồi nhóm thu), để AI chỉ chọn trong đó. Máy chủ cắt ở 60 mục.
  const exp = pickerCategories(state, 'EXPENSE', []).map((c) => c.name).slice(0, 46);
  const inc = [...new Set([...pickerCategories(state, 'INCOME', []).map((c) => c.name).slice(0, 13), REFUND_CATEGORY])];
  return {
    wallets: state.wallets.filter((w) => !w.isDeleted && !w.isArchived).map((w) => ({ name: w.name, type: w.type })).slice(0, 20),
    categories: [...exp, ...inc].slice(0, 60),
  };
}
export const prepareQuickAddText = (text: string): string => scrubPII(text.replace(/[\u0000-\u001f]+/g, ' ').trim()).slice(0, MAX_QA_CHARS);

export interface QuickAddData { model: string; parsed: unknown }
export async function requestQuickAdd(settings: Pick<Settings, 'webAppUrl' | 'appSecret'>, state: LedgerState, text: string, fetchImpl?: typeof fetch, image?: { mediaType: 'image/jpeg'; data: string }): Promise<ApiResult<AiParsed>> {
  const userText = prepareQuickAddText(text);
  if (!userText && !image) return { ok: false, error: { code: 'EMPTY', message: 'Chưa nhập nội dung.', retryable: false } };
  const payload = { task: 'QUICK_ADD', userText, context: buildQuickAddContext(state), ...(image ? { image: { mediaType: image.mediaType, data: image.data } } : {}) };
  const res = await callApi<QuickAddData>(settings, 'CALL_CLAUDE', payload, { fetchImpl, timeoutMs: image ? 45_000 : 25_000 });
  if (!res.ok) return res;
  const parsed = validateAiOutput(res.data.parsed);
  return parsed ? { ok: true, data: parsed } : { ok: false, error: { code: 'AI_BAD_OUTPUT', message: 'AI trả kết quả không đọc được. Hãy nhập tay.', retryable: false } };
}

/* ───────── TypeScript quyết định ───────── */
const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase().trim();
/** Ép tên nhóm AI trả về vào nhóm CÓ SẴN (khớp tên bỏ dấu, hoặc chứa nhau nếu chỉ có đúng một nhóm khớp). Không khớp → '' (người dùng chọn trong danh sách). Không bao giờ tạo nhóm mới. */
export function matchCategory(name: string, type: 'EXPENSE' | 'INCOME', state: Pick<LedgerState, 'transactions' | 'config'>): string {
  const n = fold(name);
  if (!n) return '';
  if (type === 'INCOME' && n === fold(REFUND_CATEGORY)) return REFUND_CATEGORY;
  const list = pickerCategories(state, type, []).map((c) => c.name);
  const exact = list.find((c) => fold(c) === n);
  if (exact) return exact;
  if (n.length >= 3) {
    const hit = list.filter((c) => { const f = fold(c); return f.length >= 3 && (f.includes(n) || n.includes(f)); });
    if (hit.length === 1) return hit[0]!;
  }
  return '';
}
/** Điều kiện bắt buộc ngoài V1–V12: nhóm thu/chi phải chọn từ danh sách, chuyển ví phải có ví đích. */
const extraIssues = (t: Transaction): ValidationIssue[] => {
  const out: ValidationIssue[] = [];
  if ((t.type === 'EXPENSE' || t.type === 'INCOME') && !t.category) out.push({ code: 'CAT', severity: 'ERROR', message: 'Chọn nhóm có sẵn trong danh sách.' });
  if (t.type === 'TRANSFER' && !t.toWalletId) out.push({ code: 'TO', severity: 'ERROR', message: 'Chọn ví đích.' });
  return out;
};
function findWallet(wallets: Wallet[], name: string | null): Wallet | undefined {
  if (!name) return undefined;
  const n = fold(name);
  const live = wallets.filter((w) => !w.isDeleted && !w.isArchived);
  return live.find((w) => fold(w.name) === n) ?? live.find((w) => fold(w.name).includes(n) || n.includes(fold(w.name)));
}
const SETTLE_RE = /trả lại|hoàn ứng|tất toán|trả nợ|trả tiền lại/i;

export type DraftStatus = 'READY' | 'NEEDS_INPUT' | 'BLOCKED';
export interface Draft {
  index: number;
  status: DraftStatus;
  kind: 'TX' | 'FUND_MOVE' | 'NONE';
  txs: Transaction[]; // 1 giao dịch, hoặc 2 (cặp TRANSFER + EXPENSE kinh doanh)
  fundMove?: FundMove;
  chips: string[];
  issues: ValidationIssue[];
  question?: { text: string; options: Array<{ label: string; answer: Answer }> };
  gatekeeper?: GatekeeperResult;
  raw: AiTx;
}
export type Answer = 'BUSINESS' | 'PERSONAL' | { settlesId: string } | { amount: number };
export interface QuickAddResult { drafts: Draft[]; extraNote?: string; empty: boolean }

export interface ProcessOptions { today: string; now: string; answers?: Record<number, Answer> }

export function processQuickAdd(parsed: AiParsed, state: LedgerState, opt: ProcessOptions): QuickAddResult {
  const raws = parsed.transactions.slice(0, MAX_QA_TX);
  const extraNote = parsed.transactions.length > MAX_QA_TX ? `Chỉ xử lý ${MAX_QA_TX} giao dịch đầu. Hãy nhập phần còn lại ở lần sau.` : undefined;
  const drafts = raws.map((raw, index) => buildDraft(raw, index, state, opt));
  return { drafts, extraNote, empty: raws.length === 0 };
}

function buildDraft(raw: AiTx, index: number, state: LedgerState, opt: ProcessOptions): Draft {
  const { today, now } = opt;
  const cfg = state.config;
  const ans = opt.answers?.[index];
  const chips: string[] = [];
  const base: Draft = { index, status: 'NEEDS_INPUT', kind: 'NONE', txs: [], chips, issues: [], raw };
  const fail = (msg: string, status: DraftStatus = 'BLOCKED'): Draft => ({ ...base, status, issues: [{ code: 'QA', severity: 'ERROR', message: msg }] });

  // 1. số tiền (TS phân giải, không tin AI)
  let amount: number;
  const answered = ans && typeof ans === 'object' && 'amount' in ans ? ans.amount : undefined;
  if (answered !== undefined) amount = answered;
  else {
    const p = parseVndAmount(raw.amountText);
    if (p.kind === 'REJECTED') return fail(`Không đọc được số tiền "${raw.amountText}": ${p.reason}`, 'NEEDS_INPUT');
    if (p.kind === 'AMBIGUOUS') {
      const n = Number(raw.amountText.replace(/\D/g, ''));
      return { ...base, issues: [{ code: 'AMOUNT', severity: 'ERROR', message: p.reason }],
        question: Number.isInteger(n) && n > 0 && n < 1000 ? { text: `"${raw.amountText}" là ${n}đ hay ${n}k?`, options: [{ label: `${n}đ`, answer: { amount: n } }, { label: `${n}k (${n * 1000}đ)`, answer: { amount: n * 1000 } }] } : undefined };
    }
    amount = p.amount;
    if (p.needsConfirm) chips.push('Cần xác nhận số tiền (củ = triệu, lít = trăm nghìn)');
  }

  // 2. ngày
  const dt = resolveDateText(raw.dateText, today);
  if (!dt.resolved) chips.push('Không hiểu ngày, đang dùng hôm nay: hãy kiểm tra');
  else if (dt.needsCheck) chips.push(`Ngày suy ra ${dt.date}: hãy kiểm tra`);
  if (raw.confidence === 'LOW') chips.push('AI chưa chắc về danh mục: kiểm tra lại');

  const date = dt.date;
  const personalDefault = findWallet(state.wallets, cfg.defaultWalletId ? state.wallets.find((w) => w.id === cfg.defaultWalletId)?.name ?? null : null)
    ?? state.wallets.filter((w) => !w.isDeleted && !w.isArchived && w.includeInNetWorth && w.type !== 'CREDIT_CARD' && w.type !== 'SAVINGS').sort((a, b) => a.sortOrder - b.sortOrder)[0];
  const bizDefault = state.wallets.find((w) => w.id === cfg.defaultBizWalletId && !w.isDeleted) ?? state.wallets.find((w) => w.type === 'BUSINESS' && !w.isDeleted && !w.isArchived);
  const named = findWallet(state.wallets, raw.walletName);
  if (raw.walletName && !named) chips.push(`Không tìm thấy ví "${raw.walletName}", dùng ví mặc định`);

  const isCat = raw.type === 'EXPENSE' || raw.type === 'INCOME';
  const cat = isCat ? matchCategory(raw.category, raw.type as 'EXPENSE' | 'INCOME', state) : raw.type === 'TRANSFER' ? 'Chuyển ví nội bộ' : raw.type === 'ADVANCE' ? 'Cho mượn' : raw.category;
  if (isCat && !cat) chips.push(raw.category ? `AI gợi ý "${raw.category}" nhưng app chưa có nhóm này: hãy chọn nhóm` : 'Hãy chọn nhóm');
  const mkTx = (p: Partial<Transaction> & Pick<Transaction, 'type' | 'walletId'>): Transaction => ({
    id: newId('t'), date, amount, category: cat, note: raw.note || (isCat && !cat ? raw.category : ''), source: 'QUICK_ADD', syncStatus: 'PENDING',
    createdAt: now, updatedAt: now, isDeleted: false, ...p,
  });
  const finish = (txs: Transaction[], extra: Partial<Draft> = {}): Draft => {
    const ctx = { ...state, today };
    let issues: ValidationIssue[] = [];
    // kiểm từng giao dịch trên sổ đã cộng giao dịch trước đó trong cặp (không ảnh hưởng V1–V12 hiện có)
    for (const t of txs) issues = issues.concat(validateTransaction(t, ctx));
    issues = issues.concat(extraIssues(txs[txs.length - 1]!));
    return { ...base, ...extra, kind: 'TX', txs, chips, issues, status: hasErrors(issues) ? 'NEEDS_INPUT' : 'READY' };
  };

  switch (raw.type) {
    case 'FUND_IN':
    case 'FUND_OUT': {
      if (!raw.fundHint) return fail('Chưa rõ quỹ nào (vốn kinh doanh, du lịch, dự phòng).', 'NEEDS_INPUT');
      const w = named ?? personalDefault;
      if (!w) return fail('Chưa có ví để tham chiếu.');
      const m: FundMove = { id: newId('fm'), date, fundId: raw.fundHint, direction: raw.type === 'FUND_IN' ? 'IN' : 'OUT', amount, walletId: w.id, note: raw.note, source: 'QUICK_ADD', updatedAt: now, isDeleted: false };
      const issues = validateFundMove(m, { ...state, today });
      chips.push('Góp/rút quỹ không đổi số dư ví, không vào Thu/Chi');
      return { ...base, kind: 'FUND_MOVE', fundMove: m, chips, issues, status: hasErrors(issues) ? 'BLOCKED' : 'READY' };
    }
    case 'TRANSFER': {
      const from = named ?? personalDefault;
      const to = findWallet(state.wallets, raw.toWalletName);
      if (!from) return fail('Chưa có ví nguồn.');
      return finish([mkTx({ type: 'TRANSFER', walletId: from.id, toWalletId: to?.id })]);
    }
    case 'ADVANCE': {
      const w = named ?? personalDefault;
      if (!w) return fail('Chưa có ví.');
      if (SETTLE_RE.test(`${raw.category} ${raw.note}`)) {
        const open = getReceivables(state, today).items.filter((r) => r.remaining > 0);
        const chosen = ans && typeof ans === 'object' && 'settlesId' in ans ? ans.settlesId : open.length === 1 ? open[0]!.id : undefined;
        if (open.length === 0) return fail('Không có khoản ứng nào đang mở để tất toán.');
        if (!chosen) return { ...base, issues: [{ code: 'QA', severity: 'ERROR', message: 'Chọn khoản ứng được trả lại.' }],
          question: { text: 'Khoản nào được trả lại?', options: open.map((r) => ({ label: `${r.date} · ${r.category} · còn ${r.remaining}đ`, answer: { settlesId: r.id } })) } };
        return finish([mkTx({ type: 'ADVANCE', walletId: w.id, settlesId: chosen })]);
      }
      return finish([mkTx({ type: 'ADVANCE', walletId: w.id })]);
    }
    case 'INCOME': {
      const scope = ans === 'BUSINESS' || ans === 'PERSONAL' ? ans : raw.scope;
      if (scope === 'BUSINESS') {
        if (!bizDefault) return fail('Chưa có ví kinh doanh. Thêm ví ở Thiết lập.');
        return finish([mkTx({ type: 'INCOME', walletId: (named?.type === 'BUSINESS' ? named : bizDefault).id })]);
      }
      const w = named ?? personalDefault;
      if (!w) return fail('Chưa có ví.');
      return finish([mkTx({ type: 'INCOME', walletId: w.id })]);
    }
    case 'EXPENSE': {
      let scope: AiScope = raw.scope;
      if (ans === 'BUSINESS' || ans === 'PERSONAL') scope = ans;
      if (scope === 'UNKNOWN') {
        return { ...base, issues: [{ code: 'SCOPE', severity: 'ERROR', message: 'Chưa rõ khoản này cho kinh doanh hay cá nhân.' }],
          question: { text: `Khoản ${raw.category || 'này'} này cho kinh doanh hay sở thích cá nhân?`, options: [{ label: 'Kinh doanh', answer: 'BUSINESS' }, { label: 'Sở thích cá nhân', answer: 'PERSONAL' }] } };
      }
      if (scope === 'BUSINESS') {
        if (!bizDefault) return fail('Chưa có ví kinh doanh. Thêm ví ở Thiết lập.');
        const payer = named && named.type !== 'BUSINESS' ? named : undefined;
        if (payer) { // chi kinh doanh bằng ví cá nhân: cặp TRANSFER + EXPENSE cùng ngày
          chips.push('Trả bằng ví cá nhân: ghi cặp chuyển vào ví kinh doanh + chi');
          return finish([mkTx({ type: 'TRANSFER', walletId: payer.id, toWalletId: bizDefault.id, category: 'Chuyển vào kinh doanh' }), mkTx({ type: 'EXPENSE', walletId: bizDefault.id })]);
        }
        return finish([mkTx({ type: 'EXPENSE', walletId: (named?.type === 'BUSINESS' ? named : bizDefault).id })]);
      }
      const w = named ?? personalDefault;
      if (!w) return fail('Chưa có ví.');
      if (raw.fundHint === 'fund_travel') {
        const trip = state.trips.filter((t) => !t.isDeleted && t.status !== 'DONE' && t.startDate >= addDays(today, -30)).sort((a, b) => (a.startDate < b.startDate ? -1 : 1))[0];
        if (trip) chips.push(`Gắn chuyến "${trip.name}"`);
        return finish([mkTx({ type: 'EXPENSE', walletId: w.id, fundId: 'fund_travel', tripId: trip?.id })]);
      }
      let jarId = cat ? resolveJarForCategory(cat, amount, cfg) : undefined;
      if (!jarId && cat) jarId = inferJar(state, cat);
      if (!jarId && cat && raw.jarHint) { jarId = raw.jarHint; chips.push('Hũ theo gợi ý AI (danh mục chưa có trong bảng ánh xạ): kiểm tra lại'); }
      if (!jarId && cat) chips.push('Chưa biết nhóm này thuộc hũ nào: chọn hũ');
      const t = mkTx({ type: 'EXPENSE', walletId: w.id, jarId });
      const gk = evaluateGatekeeper(state, { amount, jarId, today });
      return finish([t], gk.triggers.length ? { gatekeeper: gk } : {});
    }
  }
}

/* ───────── ghi sổ sau khi người dùng bấm Xác nhận ───────── */
export interface CommitResult { core: Core; written: number; failed: Array<{ index: number; issues: ValidationIssue[] }> }

export function commitDrafts(core: Core, drafts: Draft[], today: string, now: string): CommitResult {
  let c = core; let written = 0; const failed: CommitResult['failed'] = [];
  for (const d of drafts) {
    if (d.status !== 'READY') continue;
    let snapshot = c; let bad: ValidationIssue[] | null = null;
    if (d.kind === 'FUND_MOVE' && d.fundMove) {
      const r = saveFundMove(snapshot, d.fundMove, today, now);
      if (r.ok) snapshot = r.core; else bad = r.issues;
    } else {
      for (const t of d.txs) { // cặp: hoặc cả hai hoặc không
        const r = saveTransaction(snapshot, t, today, now);
        if (!r.ok) { bad = r.issues; break; }
        snapshot = r.core;
      }
    }
    if (bad) failed.push({ index: d.index, issues: bad });
    else { c = snapshot; written += 1; }
  }
  return { core: c, written, failed };
}

/** Sau khi người dùng chọn hũ / ví / hạng mục ở thẻ xem trước: kiểm lại V1–V12. */
export function patchDraft(d: Draft, patch: Partial<Transaction>, state: LedgerState, today: string): Draft {
  if (d.kind !== 'TX') return d;
  const txs = d.txs.map((t, i) => {
    if (i !== d.txs.length - 1) return patch.amount !== undefined ? { ...t, amount: patch.amount } : t; // cặp ghi sổ: đổi số tiền cả hai vế
    const next = { ...t, ...patch };
    // đổi nhóm → tính lại hũ theo bảng ánh xạ (trừ khi người dùng vừa chọn hũ, hoặc chi từ quỹ / ví kinh doanh)
    const biz = state.wallets.find((w) => w.id === next.walletId)?.type === 'BUSINESS';
    if ((patch.category !== undefined || patch.amount !== undefined) && patch.jarId === undefined && next.type === 'EXPENSE' && !next.fundId && !biz && next.category) {
      // đổi nhóm → tính lại hũ; đổi số tiền → chỉ tính lại khi nhóm có luật tách theo số tiền (Ăn uống)
      const byRule = resolveJarForCategory(next.category, next.amount, state.config);
      next.jarId = byRule ?? (patch.category !== undefined ? inferJar(state, next.category) : next.jarId);
    }
    if (patch.category === '' && next.type === 'EXPENSE') next.jarId = undefined;
    return next;
  });
  let issues: ValidationIssue[] = [];
  for (const t of txs) issues = issues.concat(validateTransaction(t, { ...state, today }));
  issues = issues.concat(extraIssues(txs[txs.length - 1]!));
  return { ...d, txs, issues, status: hasErrors(issues) ? 'NEEDS_INPUT' : 'READY' };
}
