// Importer CSV Money Lover (K6 Phụ lục G). Chạy hoàn toàn ở trình duyệt/Node, hàm thuần.
// Quy tắc cứng: tên ví gốc (đuôi thẻ) KHÔNG vào sổ; ghi chú/Với/Thành viên mặc định KHÔNG nhập (chứa tên người).
import type { AmountJarRule, JarId, LedgerState, Transaction, Wallet } from '../types/finance';
import { REFUND_CATEGORY } from '../types/finance';
import { applyAmountRule, getWalletBalances } from './accountingEngine';
import { isValidYmd, makeYmd } from './dateUtils';
import { hash53 } from './hash';
import { scrubPII } from './scrubPII';
import { validateTransaction } from './validate';

export const MAX_IMPORT_ROWS = 20_000;
export const IMPORT_CHUNK = 500;

/* ═════════ 1. Đọc byte → chữ ═════════ */
export interface DecodedCsv { text: string; encoding: string; warnings: string[] }

const MOJIBAKE = /Ã[\u0080-¿]|Ä[\u0080-¿]|áº|á»/;

export function decodeCsvBytes(bytes: Uint8Array, forcedEncoding?: string): DecodedCsv {
  const warnings: string[] = [];
  let encoding = forcedEncoding ?? 'utf-8';
  if (!forcedEncoding) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
  }
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    // UTF-8 lỗi: thử bảng mã Windows tiếng Việt, báo người dùng kiểm tra
    encoding = 'windows-1258';
    text = new TextDecoder(encoding).decode(bytes);
    warnings.push('ENCODING_FALLBACK: file không phải UTF-8, đã đọc bằng windows-1258. Kiểm tra chữ tiếng Việt, nếu sai hãy chọn bảng mã khác.');
  }
  if (text.includes('�')) warnings.push('ENCODING_SUSPECT: có ký tự lỗi (�).');
  if (MOJIBAKE.test(text)) warnings.push('ENCODING_SUSPECT: chữ có vẻ bị lỗi mã hóa (Ã, Ä…). Thử bảng mã khác.');
  return { text: text.replace(/^﻿/, ''), encoding, warnings };
}

/* ═════════ 2. Tách CSV ═════════ */
export function detectDelimiter(text: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (c === '"') inQ = !inQ;
    else if (!inQ) {
      if (c === '\n' || c === '\r') break;
      if (c in counts) counts[c] = (counts[c] ?? 0) + 1;
    }
  }
  return ([',', ';', '\t'] as const).reduce((best, d) => ((counts[d] ?? 0) > (counts[best] ?? 0) ? d : best), ',');
}

/** Hỗ trợ ngoặc kép, dấu phân cách và xuống dòng trong ô, `""` thoát. */
export function parseCsv(input: string, delimiter?: string): { rows: string[][]; delimiter: string } {
  const text = input.replace(/^﻿/, '');
  const d = delimiter ?? detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false;
      } else cell += c;
    } else if (c === '"') inQ = true;
    else if (c === d) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return { rows: rows.filter((r) => r.some((x) => x.trim() !== '')), delimiter: d };
}

/* ═════════ 3. Ô số tiền, ô ngày ═════════ */
export type MoneyCell = { ok: true; value: number } | { ok: false; reason: 'EMPTY' | 'NOT_A_NUMBER' | 'FRACTION' | 'ZERO' | 'BAD_GROUPING' };

/** Dấu `-`, `−`, `(50,000)` = âm; bỏ ký hiệu tiền; `.00` cuối bỏ; phần lẻ khác 0 → từ chối; 0 → từ chối. */
export function parseMoneyCell(raw: string): MoneyCell {
  let s = raw.trim();
  if (s === '') return { ok: false, reason: 'EMPTY' };
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  s = s.replace(/[−–—]/g, '-');
  if (s.startsWith('-')) { neg = true; s = s.slice(1); } else if (s.startsWith('+')) s = s.slice(1);
  s = s.replace(/₫|vnđ|vnd|đ|\s| /gi, '');
  if (!/^[\d.,]+$/.test(s)) return { ok: false, reason: 'NOT_A_NUMBER' };
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let intStr: string;
  let frac = '';
  if (lastDot >= 0 && lastComma >= 0) {
    const idx = Math.max(lastDot, lastComma);
    intStr = s.slice(0, idx).replace(/[.,]/g, '');
    frac = s.slice(idx + 1);
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? '.' : ',';
    const idx = Math.max(lastDot, lastComma);
    const count = s.split(sep).length - 1;
    const after = s.length - idx - 1;
    if (count > 1) {
      if (!new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`).test(s)) return { ok: false, reason: 'BAD_GROUPING' };
      intStr = s.split(sep).join('');
    } else if (after === 3 && idx >= 1 && idx <= 3) intStr = s.replace(sep, '');
    else if (after >= 1 && after <= 2 && idx >= 1) { intStr = s.slice(0, idx); frac = s.slice(idx + 1); }
    else return { ok: false, reason: 'BAD_GROUPING' };
  } else intStr = s;
  if (/[1-9]/.test(frac)) return { ok: false, reason: 'FRACTION' };
  const v = Number(intStr);
  if (!Number.isFinite(v) || intStr === '') return { ok: false, reason: 'NOT_A_NUMBER' };
  if (v === 0) return { ok: false, reason: 'ZERO' };
  return { ok: true, value: neg ? -v : v };
}

export type DateOrder = 'dmy' | 'mdy';
const SLASH_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/;
const ISO_DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/;

/** 'dmy' | 'mdy' | 'AMBIGUOUS' (cả file không thành phần nào > 12) | 'MIXED'. Ngày ISO không tính. */
export function detectDateOrder(rawDates: string[]): DateOrder | 'AMBIGUOUS' | 'MIXED' {
  let firstBig = false;
  let secondBig = false;
  for (const raw of rawDates) {
    const m = SLASH_DATE.exec(raw.trim());
    if (!m) continue;
    if (Number(m[1]) > 12) firstBig = true;
    if (Number(m[2]) > 12) secondBig = true;
  }
  if (firstBig && secondBig) return 'MIXED';
  if (firstBig) return 'dmy';
  if (secondBig) return 'mdy';
  return 'AMBIGUOUS';
}

export function parseDateCell(raw: string, order: DateOrder): string | null {
  const s = raw.trim();
  const iso = ISO_DATE.exec(s);
  if (iso) {
    const out = makeYmd(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    return isValidYmd(out) ? out : null;
  }
  const m = SLASH_DATE.exec(s);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  let y = Number(m[3]);
  if (m[3]!.length === 2) y += 2000;
  const out = order === 'dmy' ? makeYmd(y, b, a) : makeYmd(y, a, b);
  return isValidYmd(out) ? out : null;
}

/* ═════════ 4. Nhận diện cột ═════════ */
export type CsvColumn = 'id' | 'date' | 'category' | 'amount' | 'currency' | 'wallet' | 'note' | 'with' | 'event' | 'excluded' | 'member';
export type ColumnMap = Partial<Record<CsvColumn, number>>;

const normHeader = (h: string) => h.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]/g, '');
const ALIASES: Record<CsvColumn, string[]> = {
  id: ['id'], date: ['date', 'ngay'], category: ['category', 'danhmuc', 'nhom'], amount: ['amount', 'sotien'],
  currency: ['currency', 'donvitiente'], wallet: ['wallet', 'vi', 'taikhoan'], note: ['note', 'ghichu', 'mota'],
  with: ['voi'], event: ['sukien'], excluded: ['khongtinhvaobaocao'], member: ['thanhvien'],
};
const REQUIRED: CsvColumn[] = ['date', 'category', 'amount', 'wallet'];

export function detectColumns(header: string[]): ColumnMap {
  const map: ColumnMap = {};
  header.forEach((h, i) => {
    const n = normHeader(h);
    for (const col of Object.keys(ALIASES) as CsvColumn[]) {
      if (map[col] === undefined && ALIASES[col].includes(n)) map[col] = i;
    }
  });
  return map;
}

/* ═════════ 5. Quy tắc & tùy chọn ═════════ */
export type CategoryRule =
  | { kind: 'EXPENSE'; jar?: JarId | AmountJarRule; fundId?: 'fund_travel'; tripId?: string; askAtOrAbove?: number }
  | { kind: 'INCOME' }
  | { kind: 'TRANSFER_OUT' }
  | { kind: 'TRANSFER_IN' }
  | { kind: 'SAVINGS_DEPOSIT'; counterWalletId: string }
  | { kind: 'SAVINGS_WITHDRAW'; counterWalletId: string }
  | { kind: 'ADVANCE' }
  | { kind: 'ADVANCE_SETTLE'; settlesCategory: string }
  | { kind: 'REFUND' }
  | { kind: 'ADJUST' } // chỉ chỉnh số dư ví: giao dịch ADJUSTMENT, không tính thu/chi, không vào hũ
  | { kind: 'SKIP' };

export const ADJUST_CATEGORY = 'Điều chỉnh số dư';

export type RowDecision =
  | { action: 'SKIP' }
  | { action: 'EXPENSE'; jarId?: JarId; fundId?: 'fund_travel'; tripId?: string }
  | { action: 'INCOME'; category?: string }
  | { action: 'INCOME_REFUND'; jarId?: JarId; fundId?: 'fund_travel'; tripId?: string }
  | { action: 'BIZ_PAIR'; bizWalletId: string }
  | { action: 'TRANSFER'; counterWalletId: string }
  | { action: 'SETTLE_ADVANCE'; settlesId: string }
  | { action: 'ADJUST' };

export interface OpenAdvance { id: string; date: string; category: string; remaining: number }

export interface ImportOptions {
  state: LedgerState; // ví, giao dịch hiện có (chống trùng, kiểm hợp lệ), cấu hình
  today: string;
  nowIso: string;
  importBatchId?: string;
  signConvention?: 'NEGATIVE_IS_EXPENSE' | 'ALWAYS_POSITIVE'; // bắt buộc chọn, không mặc định
  dateOrder?: DateOrder;
  walletMap: Record<string, string>; // tên ví trong CSV → id ví app
  categoryRules: Record<string, CategoryRule>;
  decisions?: Record<string, RowDecision>; // theo rowId của khu cách ly
  openAdvances?: OpenAdvance[]; // khoản phải thu đang mở (từ getReceivables)
  includeNotes?: boolean; // mặc định false
  columnOverrides?: ColumnMap;
  excludedAsAdjust?: boolean; // dòng "Không tính vào báo cáo" vẫn đổi số dư ví (như Money Lover): nhập thành ADJUSTMENT, không tính thu/chi
}

export type Blocker =
  | { code: 'MISSING_COLUMNS'; columns: CsvColumn[] }
  | { code: 'TOO_MANY_ROWS'; rows: number }
  | { code: 'NEEDS_SIGN_CONVENTION' }
  | { code: 'NEEDS_DATE_ORDER'; detected: 'AMBIGUOUS' | 'MIXED' }
  | { code: 'UNMAPPED_WALLETS'; names: string[] }
  | { code: 'UNMAPPED_CATEGORIES'; names: Array<{ name: string; count: number }> };

export interface RowError { line: number; code: string; detail?: string }
export interface QuarantineItem {
  rowId: string; line: number; date: string; category: string; walletId: string; signedAmount: number;
  reason: string; suggestedActions: Array<RowDecision['action']>;
}
export interface ImportStats {
  rows: number; imported: number; quarantined: number; errors: number; excluded: number; skipped: number;
  alreadyImported: number; incomeTotal: number; expenseTotal: number; truncatedNotes: number;
}
export interface ImportPlan { batchId: string; transactions: Transaction[]; quarantine: QuarantineItem[]; errors: RowError[]; stats: ImportStats }
export type ImportResult = { status: 'BLOCKED'; blockers: Blocker[] } | { status: 'READY'; plan: ImportPlan };

/* ═════════ 6. Kiểm tra trước (cho giao diện ánh xạ) ═════════ */
export interface Inspection {
  delimiter: string; columns: ColumnMap; missingColumns: CsvColumn[]; rowCount: number;
  dateOrder: DateOrder | 'AMBIGUOUS' | 'MIXED' | 'NO_DATES';
  categories: Array<{ name: string; count: number; negative: number; positive: number }>;
  wallets: Array<{ name: string; count: number }>;
}

interface RawRow { line: number; date: string; category: string; amount: string; wallet: string; note: string; currency: string; excluded: boolean }

function readRows(text: string, overrides?: ColumnMap): { rows: RawRow[]; columns: ColumnMap; delimiter: string; missing: CsvColumn[]; total: number } {
  const parsed = parseCsv(text);
  const header = parsed.rows[0] ?? [];
  const columns = { ...detectColumns(header), ...overrides };
  const missing = REQUIRED.filter((c) => columns[c] === undefined);
  const get = (r: string[], c: CsvColumn) => (columns[c] === undefined ? '' : (r[columns[c] as number] ?? '').trim());
  const rows: RawRow[] = parsed.rows.slice(1).map((r, i) => ({
    line: i + 2, date: get(r, 'date'), category: get(r, 'category'), amount: get(r, 'amount'), wallet: get(r, 'wallet'),
    note: get(r, 'note'), currency: get(r, 'currency'), excluded: get(r, 'excluded') !== '',
  }));
  return { rows, columns, delimiter: parsed.delimiter, missing, total: rows.length };
}

export function inspectCsv(text: string, columnOverrides?: ColumnMap): Inspection {
  const { rows, columns, delimiter, missing } = readRows(text, columnOverrides);
  const cats = new Map<string, { count: number; negative: number; positive: number }>();
  const wal = new Map<string, number>();
  for (const r of rows) {
    if (r.excluded) continue;
    const c = cats.get(r.category) ?? { count: 0, negative: 0, positive: 0 };
    c.count++;
    const m = parseMoneyCell(r.amount);
    if (m.ok) { if (m.value < 0) c.negative++; else c.positive++; }
    cats.set(r.category, c);
    wal.set(r.wallet, (wal.get(r.wallet) ?? 0) + 1);
  }
  const dates = rows.map((r) => r.date).filter(Boolean);
  const order = detectDateOrder(dates);
  const onlyIso = dates.length > 0 && dates.every((d) => ISO_DATE.test(d));
  return {
    delimiter, columns, missingColumns: missing, rowCount: rows.length,
    dateOrder: dates.length === 0 ? 'NO_DATES' : onlyIso ? 'dmy' : order,
    categories: [...cats].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.count - a.count),
    wallets: [...wal].map(([name, count]) => ({ name, count })),
  };
}

/* ═════════ 7. Lập kế hoạch nhập ═════════ */
interface Row {
  id: string; line: number; date: string; category: string; walletId: string;
  signed: number; abs: number; note: string; rule: CategoryRule;
}

const EXPECT_NEGATIVE: Partial<Record<CategoryRule['kind'], boolean>> = {
  EXPENSE: true, TRANSFER_OUT: true, SAVINGS_DEPOSIT: true, ADVANCE: true,
  INCOME: false, TRANSFER_IN: false, SAVINGS_WITHDRAW: false, ADVANCE_SETTLE: false,
};

export function buildImportPlan(text: string, opt: ImportOptions): ImportResult {
  const { rows: raw, missing, total } = readRows(text, opt.columnOverrides);
  const blockers: Blocker[] = [];
  if (missing.length) blockers.push({ code: 'MISSING_COLUMNS', columns: missing });
  if (total > MAX_IMPORT_ROWS) blockers.push({ code: 'TOO_MANY_ROWS', rows: total });
  if (!opt.signConvention) blockers.push({ code: 'NEEDS_SIGN_CONVENTION' });
  const keepExcluded = opt.excludedAsAdjust === true;
  const active = raw.filter((r) => (keepExcluded || !r.excluded) && (r.date || r.category || r.amount || r.wallet));
  let order = opt.dateOrder;
  if (!order && !missing.includes('date')) {
    const det = detectDateOrder(active.map((r) => r.date));
    if (det === 'dmy' || det === 'mdy') order = det;
    else if (!active.every((r) => ISO_DATE.test(r.date))) blockers.push({ code: 'NEEDS_DATE_ORDER', detected: det });
  }
  const unmappedW = [...new Set(active.map((r) => r.wallet).filter((w) => !(w in opt.walletMap)))];
  if (unmappedW.length) blockers.push({ code: 'UNMAPPED_WALLETS', names: unmappedW });
  const unmappedC = new Map<string, number>();
  for (const r of active) if (!(keepExcluded && r.excluded) && r.category !== '' && !(r.category in opt.categoryRules)) unmappedC.set(r.category, (unmappedC.get(r.category) ?? 0) + 1);
  if (unmappedC.size) blockers.push({ code: 'UNMAPPED_CATEGORIES', names: [...unmappedC].map(([name, count]) => ({ name, count })) });
  if (blockers.length) return { status: 'BLOCKED', blockers };

  const dateOrder: DateOrder = order ?? 'dmy';
  const batchId = opt.importBatchId ?? `batch_${hash53(text)}`;
  const errors: RowError[] = [];
  const stats: ImportStats = { rows: total, imported: 0, quarantined: 0, errors: 0, excluded: keepExcluded ? 0 : raw.length - raw.filter((r) => !r.excluded).length, skipped: 0, alreadyImported: 0, incomeTotal: 0, expenseTotal: 0, truncatedNotes: 0 };
  const existingIds = new Set(opt.state.transactions.map((t) => t.id));
  const walletsById = new Map(opt.state.wallets.map((w) => [w.id, w]));
  const parsed: Row[] = [];
  const occurrence = new Map<string, number>();

  // 7.1 đọc từng dòng → Row hoặc lỗi
  for (const r of active) {
    const err = (code: string, detail?: string) => { errors.push({ line: r.line, code, detail }); };
    const d = parseDateCell(r.date, dateOrder);
    const m = parseMoneyCell(r.amount);
    // khóa chống trùng dùng giá trị đã chuẩn hóa nếu đọc được (".00" ở 10 dòng đầu không làm đổi khóa)
    const keyParts = [d ?? `raw:${r.date}`, m.ok ? String(m.value) : `raw:${r.amount}`, r.category, r.wallet, r.note].join('\u0001');
    const n = occurrence.get(keyParts) ?? 0;
    occurrence.set(keyParts, n + 1);
    const id = `imp_${hash53(`${keyParts}\u0001${n}`)}`;

    if (r.category === '' && !(keepExcluded && r.excluded)) { err('CATEGORY_EMPTY'); continue; }
    if (!d) { err('DATE_INVALID'); continue; }
    if (d > opt.today) { err('DATE_FUTURE'); continue; }
    if (d < '2000-01-01') { err('DATE_TOO_OLD'); continue; }
    if (!m.ok) { err(m.reason === 'ZERO' ? 'AMOUNT_ZERO' : 'AMOUNT_INVALID', m.reason); continue; }
    if (r.currency && !/^(vnd|vnđ|₫|đ)$/i.test(r.currency)) { err('CURRENCY_NOT_VND'); continue; }
    const rule: CategoryRule = keepExcluded && r.excluded ? { kind: 'ADJUST' } : (opt.categoryRules[r.category] as CategoryRule);
    if (rule.kind === 'SKIP') { stats.skipped++; continue; }
    let signed = m.value;
    if (opt.signConvention === 'ALWAYS_POSITIVE') {
      if (signed < 0) { err('UNEXPECTED_NEGATIVE'); continue; }
      const neg = EXPECT_NEGATIVE[rule.kind];
      if (neg === true) signed = -signed;
    }
    let note = '';
    if (opt.includeNotes && r.note) {
      note = scrubPII(r.note);
      if (note.length > 200) { note = note.slice(0, 200); stats.truncatedNotes++; }
    }
    parsed.push({ id, line: r.line, date: d, category: r.category, walletId: opt.walletMap[r.wallet] as string, signed, abs: Math.abs(signed), note, rule });
  }

  const out: Transaction[] = [];
  const quarantine: QuarantineItem[] = [];
  const mk = (row: Row, p: Partial<Transaction> & Pick<Transaction, 'type'>, idSuffix = ''): Transaction => ({
    id: `${row.id}${idSuffix}`, date: row.date, amount: row.abs, category: row.category, walletId: row.walletId,
    note: row.note, source: 'IMPORT', importBatchId: batchId, syncStatus: 'PENDING',
    createdAt: opt.nowIso, updatedAt: opt.nowIso, isDeleted: false, ...p,
  });
  const mkAdjust = (row: Row): Transaction => mk(row, { type: row.signed < 0 ? 'EXPENSE' : 'INCOME', category: ADJUST_CATEGORY, source: 'ADJUSTMENT' });
  const quarantineRow = (row: Row, reason: string, suggestedActions: QuarantineItem['suggestedActions']) =>
    quarantine.push({ rowId: row.id, line: row.line, date: row.date, category: row.category, walletId: row.walletId, signedAmount: row.signed, reason, suggestedActions });

  const pendingOut: Row[] = [];
  const pendingIn: Row[] = [];
  const settleRows: Row[] = [];
  const createdAdvances: OpenAdvance[] = [];
  const decisions = opt.decisions ?? {};
  const cfg = opt.state.config;

  const jarFor = (row: Row, jar: JarId | AmountJarRule | undefined): JarId | undefined => {
    if (typeof jar === 'string') return jar;
    if (jar) return applyAmountRule(jar, row.abs);
    const rule = cfg.categoryJarRules[row.category];
    return rule ? applyAmountRule(rule, row.abs) : cfg.categoryJarMap[row.category];
  };

  // 7.2 phân loại từng dòng
  for (const row of parsed) {
    if (existingIds.has(row.id)) { stats.alreadyImported++; continue; }
    const dec = decisions[row.id];
    if (dec) {
      switch (dec.action) {
        case 'SKIP': stats.skipped++; break;
        case 'EXPENSE': out.push(mk(row, { type: 'EXPENSE', jarId: dec.jarId, fundId: dec.fundId, tripId: dec.tripId })); break;
        case 'INCOME': out.push(mk(row, { type: 'INCOME', category: dec.category ?? row.category })); break;
        case 'INCOME_REFUND': out.push(mk(row, { type: 'INCOME', category: REFUND_CATEGORY, jarId: dec.jarId, fundId: dec.fundId, tripId: dec.tripId })); break;
        case 'BIZ_PAIR':
          out.push(mk(row, { type: 'TRANSFER', toWalletId: dec.bizWalletId }));
          out.push(mk(row, { type: 'EXPENSE', walletId: dec.bizWalletId }, '_b'));
          break;
        case 'TRANSFER':
          out.push(row.signed < 0
            ? mk(row, { type: 'TRANSFER', toWalletId: dec.counterWalletId })
            : mk(row, { type: 'TRANSFER', walletId: dec.counterWalletId, toWalletId: row.walletId }));
          break;
        case 'SETTLE_ADVANCE': out.push(mk(row, { type: 'ADVANCE', settlesId: dec.settlesId })); break;
        case 'ADJUST': out.push(mkAdjust(row)); break;
      }
      continue;
    }
    const rule = row.rule;
    const expectNeg = EXPECT_NEGATIVE[rule.kind];
    if (expectNeg !== undefined && expectNeg !== row.signed < 0) {
      quarantineRow(row, rule.kind === 'EXPENSE' ? 'POSITIVE_IN_EXPENSE_CATEGORY' : 'WRONG_SIGN', rule.kind === 'EXPENSE' ? ['INCOME_REFUND', 'SETTLE_ADVANCE', 'INCOME', 'SKIP'] : ['SKIP']);
      continue;
    }
    switch (rule.kind) {
      case 'EXPENSE': {
        if (rule.askAtOrAbove !== undefined && row.abs >= rule.askAtOrAbove) { quarantineRow(row, 'NEEDS_DECISION', ['BIZ_PAIR', 'EXPENSE', 'SKIP']); break; }
        if (rule.fundId) { out.push(mk(row, { type: 'EXPENSE', fundId: rule.fundId, tripId: rule.tripId })); break; }
        const jarId = jarFor(row, rule.jar);
        if (!jarId) { quarantineRow(row, 'NO_JAR', ['EXPENSE', 'BIZ_PAIR', 'SKIP']); break; }
        out.push(mk(row, { type: 'EXPENSE', jarId }));
        break;
      }
      case 'INCOME': out.push(mk(row, { type: 'INCOME' })); break;
      case 'TRANSFER_OUT': pendingOut.push(row); break;
      case 'TRANSFER_IN': pendingIn.push(row); break;
      case 'SAVINGS_DEPOSIT': out.push(mk(row, { type: 'TRANSFER', toWalletId: rule.counterWalletId })); break;
      case 'SAVINGS_WITHDRAW': out.push(mk(row, { type: 'TRANSFER', walletId: rule.counterWalletId, toWalletId: row.walletId })); break;
      case 'ADVANCE': {
        out.push(mk(row, { type: 'ADVANCE' }));
        createdAdvances.push({ id: row.id, date: row.date, category: row.category, remaining: row.abs });
        break;
      }
      case 'ADVANCE_SETTLE': settleRows.push(row); break;
      case 'REFUND': quarantineRow(row, 'REFUND_NEEDS_DECISION', ['SETTLE_ADVANCE', 'INCOME_REFUND', 'SKIP']); break;
      case 'ADJUST': out.push(mkAdjust(row)); break;
      case 'SKIP': break;
    }
  }

  // 7.3 ghép cặp chuyển ví: cùng ngày, cùng số tiền, ví khác nhau; không ghép được → khu cách ly
  const insByKey = new Map<string, Row[]>();
  for (const r of pendingIn) {
    const k = `${r.date}|${r.abs}`;
    (insByKey.get(k) ?? insByKey.set(k, []).get(k)!).push(r);
  }
  const used = new Set<string>();
  for (const o of pendingOut) {
    const cand = (insByKey.get(`${o.date}|${o.abs}`) ?? []).find((i) => !used.has(i.id) && i.walletId !== o.walletId);
    if (cand) { used.add(cand.id); out.push(mk(o, { type: 'TRANSFER', toWalletId: cand.walletId })); }
    else quarantineRow(o, 'UNPAIRED_TRANSFER', ['TRANSFER', 'ADJUST', 'SKIP']);
  }
  for (const i of pendingIn) if (!used.has(i.id)) quarantineRow(i, 'UNPAIRED_TRANSFER', ['TRANSFER', 'ADJUST', 'SKIP']);

  // 7.4 tất toán ADVANCE theo FIFO trong cùng nhóm danh mục (ưu tiên khớp đúng số tiền)
  const advances: OpenAdvance[] = [...(opt.openAdvances ?? []), ...createdAdvances].map((a) => ({ ...a }));
  settleRows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.line - b.line));
  for (const s of settleRows) {
    const rule = s.rule as Extract<CategoryRule, { kind: 'ADVANCE_SETTLE' }>;
    const cands = advances.filter((a) => a.category === rule.settlesCategory && a.remaining > 0 && a.date <= s.date).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
    const exact = cands.find((a) => a.remaining === s.abs);
    const order = exact ? [exact] : cands;
    if (order.reduce((sum, a) => sum + a.remaining, 0) < s.abs) {
      quarantineRow(s, cands.length ? 'SETTLE_EXCEEDS_ADVANCE' : 'SETTLE_WITHOUT_ADVANCE', ['SETTLE_ADVANCE', 'INCOME', 'ADJUST', 'SKIP']);
      continue;
    }
    let left = s.abs;
    let k = 0;
    for (const a of order) {
      if (left <= 0) break;
      const part = Math.min(a.remaining, left);
      a.remaining -= part;
      left -= part;
      k++;
      out.push({ ...mk(s, { type: 'ADVANCE', settlesId: a.id }, k === 1 ? '' : `_s${k}`), amount: part });
    }
  }

  // 7.5 kiểm hợp lệ V1–V12 theo thứ tự ngày, rồi xếp kết quả
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  const acc: Transaction[] = [...opt.state.transactions];
  const ctx = { ...opt.state, transactions: acc, today: opt.today };
  const accepted: Transaction[] = [];
  for (const t of out) {
    const bad = validateTransaction(t, ctx).filter((i) => i.severity === 'ERROR');
    if (bad.length) { errors.push({ line: parsed.find((p) => t.id.startsWith(p.id))?.line ?? 0, code: 'INVALID_TX', detail: bad.map((b) => b.code).join(',') }); continue; }
    acc.push(t);
    accepted.push(t);
  }

  const wallet = (id: string): Wallet | undefined => walletsById.get(id);
  for (const t of accepted) {
    const w = wallet(t.walletId);
    if (!w?.includeInNetWorth || t.source === 'ADJUSTMENT') continue;
    if (t.type === 'INCOME') stats.incomeTotal += t.amount;
    else if (t.type === 'EXPENSE') stats.expenseTotal += t.amount;
  }
  stats.imported = accepted.length;
  stats.quarantined = quarantine.length;
  stats.errors = errors.length;
  return { status: 'READY', plan: { batchId, transactions: accepted, quarantine, errors, stats } };
}

/* ═════════ 8. Tiện ích sau nhập ═════════ */
export function chunk<T>(xs: T[], size: number = IMPORT_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

/** Hoàn tác lô: xóa mềm mọi giao dịch của importBatchId (đồng bộ như thường). */
export function undoImportBatch(transactions: Transaction[], batchId: string, nowIso: string): Transaction[] {
  return transactions.map((t) => (t.importBatchId === batchId && !t.isDeleted ? { ...t, isDeleted: true, updatedAt: nowIso, syncStatus: 'PENDING' as const } : t));
}

/** Số dư mở đầu = số dư thực − Σ hiệu ứng giao dịch đã có của ví (một lần, trong luồng Đối soát). */
export function suggestOpeningBalance(state: Pick<LedgerState, 'wallets' | 'transactions'>, walletId: string, realBalance: number): number {
  const w = state.wallets.find((x) => x.id === walletId);
  if (!w) return realBalance;
  const effect = (getWalletBalances(state)[walletId] ?? 0) - w.openingBalance;
  return realBalance - effect;
}

