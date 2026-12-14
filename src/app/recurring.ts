// Giao dịch định kỳ và hóa đơn (Gói 2B). Hàm thuần trên Core. Sinh giao dịch có id tất định `rec_<ruleId>_<ngày>`
// nên chạy lại bao nhiêu lần, trên bao nhiêu thiết bị, cũng không bao giờ trùng (K1 5.4, K5 E20/E32).
import type { JarId, RecurringRule, Transaction } from '../types/finance';
import { resolveJarForCategory } from '../utils/accountingEngine';
import { addDays, isValidYmd } from '../utils/dateUtils';
import { isPersonalWallet } from '../utils/ledger';
import { legacyFields, MAX_INTERVAL, nextOccurrence, occurrencesBetween } from '../utils/recurrence';
import { validateTransaction } from '../utils/validate';
import { inferJar } from './categories';
import type { AppData } from './model';
import { saveRecurringRule, saveTransaction } from './mutations';
import type { Core, Outcome } from './mutations';

/** Trần an toàn mỗi lần chạy, để quy tắc "mỗi ngày" bắt đầu từ nhiều năm trước không đổ hàng nghìn dòng một lúc. */
export const MAX_CREATE_PER_RUN = 400;
/** Hóa đơn quá hạn chỉ hiện trong khoảng này; cũ hơn coi như đã xử lý ngoài app. */
export const BILL_LOOKBACK_DAYS = 31;
export const RULE_TYPES = ['EXPENSE', 'INCOME', 'TRANSFER'] as const;

export const ruleTxId = (ruleId: string, date: string): string => `rec_${ruleId}_${date}`;

const live = (r: RecurringRule): boolean => !r.isDeleted && r.active;

/** Dựng giao dịch cho một kỳ. Hũ: hũ chọn sẵn > hũ mặc định của nhóm > hũ hay dùng > hũ cố định. */
export function buildRuleTx(rule: RecurringRule, date: string, data: AppData, now: string, amount = rule.amount): Transaction {
  const w = data.wallets.find((x) => x.id === rule.walletId);
  let jarId: JarId | undefined;
  if (rule.type === 'EXPENSE' && isPersonalWallet(w)) jarId = rule.jarId ?? resolveJarForCategory(rule.category, amount, data.config) ?? inferJar(data, rule.category) ?? 'jar_fixed';
  return {
    id: ruleTxId(rule.id, date), date, type: rule.type, amount, category: rule.category, walletId: rule.walletId,
    ...(rule.type === 'TRANSFER' && rule.toWalletId ? { toWalletId: rule.toWalletId } : {}),
    ...(jarId ? { jarId } : {}),
    note: rule.note, source: 'RECURRING', recurringRuleId: rule.id, isRecurring: true,
    syncStatus: 'PENDING', createdAt: now, updatedAt: now, isDeleted: false,
  };
}

/** Kiểm tra quy tắc trước khi lưu. Trả danh sách lỗi (rỗng = hợp lệ). */
export function validateRule(r: RecurringRule, data: AppData, today: string, now: string): string[] {
  const out: string[] = [];
  if (!Number.isInteger(r.amount) || r.amount <= 0 || r.amount > 9e12) out.push('Số tiền phải là số nguyên lớn hơn 0.');
  if (!Number.isInteger(r.interval) || r.interval < 1 || r.interval > MAX_INTERVAL) out.push(`Chu kỳ lặp từ 1 đến ${MAX_INTERVAL}.`);
  if (!['DAY', 'WEEK', 'MONTH', 'YEAR'].includes(r.freq)) out.push('Kiểu lặp không hợp lệ.');
  if (!isValidYmd(r.startDate)) out.push('Ngày bắt đầu không hợp lệ.');
  if (r.endDate !== undefined && (!isValidYmd(r.endDate) || r.endDate < r.startDate)) out.push('Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.');
  if (!(RULE_TYPES as readonly string[]).includes(r.type)) out.push('Chỉ hỗ trợ chi, thu và chuyển ví.');
  if (r.kind === 'BILL' && r.type !== 'EXPENSE') out.push('Hóa đơn là khoản chi.');
  if (!Number.isInteger(r.remindDays) || r.remindDays < 0 || r.remindDays > 30) out.push('Nhắc trước từ 0 đến 30 ngày.');
  if (r.note.length > 200) out.push('Ghi chú tối đa 200 ký tự.');
  if (r.type !== 'TRANSFER' && !r.category.trim()) out.push('Chọn nhóm.');
  if (out.length) return out;
  const sample = buildRuleTx(r, today, data, now);
  for (const i of validateTransaction(sample, { ...data, today })) if (i.severity === 'ERROR') out.push(i.message);
  return out;
}

export function saveRule(core: Core, r: RecurringRule, today: string, now: string): { core: Core; ok: boolean; errors: string[] } {
  const rec: RecurringRule = { ...r, note: r.note.trim(), category: r.type === 'TRANSFER' ? r.category || 'Chuyển ví nội bộ' : r.category.trim(), ...legacyFields(r) };
  const errors = rec.isDeleted ? [] : validateRule(rec, core.data, today, now);
  if (errors.length) return { core, ok: false, errors };
  return { core: saveRecurringRule(core, rec, now), ok: true, errors: [] };
}

export function setRuleActive(core: Core, id: string, active: boolean, now: string): Core {
  const r = core.data.recurring.find((x) => x.id === id);
  return r ? saveRecurringRule(core, { ...r, active }, now) : core;
}
export function deleteRule(core: Core, id: string, now: string): Core {
  const r = core.data.recurring.find((x) => x.id === id);
  return r ? saveRecurringRule(core, { ...r, isDeleted: true }, now) : core;
}
export function restoreRule(core: Core, id: string, now: string): Core {
  const r = core.data.recurring.find((x) => x.id === id);
  return r ? saveRecurringRule(core, { ...r, isDeleted: false }, now) : core;
}

const txIds = (data: AppData): Set<string> => new Set(data.transactions.map((t) => t.id));

/** Các kỳ đã đến hạn (≤ hôm nay) của quy tắc mà chưa có giao dịch tương ứng (kể cả đã xóa mềm: xóa rồi thì không sinh lại). */
export function missingDates(rule: RecurringRule, data: AppData, today: string, have: Set<string> = txIds(data)): string[] {
  return occurrencesBetween(rule, rule.startDate, today, 5000).filter((d) => !have.has(ruleTxId(rule.id, d)));
}

export interface RunProblem { ruleId: string; ruleLabel: string; count: number; message: string }
export interface GenerateResult { core: Core; created: string[]; problems: RunProblem[]; capped: boolean }

/**
 * Sinh giao dịch cho mọi quy tắc 'RULE' đang bật, mọi kỳ ≤ hôm nay chưa có. Gọi khi mở app, quay lại tab, đồng bộ.
 * Kỳ không hợp lệ (ví đã xóa, thẻ tín dụng đã tắt…) bị bỏ qua và báo trong `problems`; không bao giờ làm hỏng sổ.
 */
export function generateDue(core: Core, today: string, now: string): GenerateResult {
  let c = core;
  const created: string[] = [];
  const problems: RunProblem[] = [];
  let capped = false;
  const have = txIds(core.data);
  for (const rule of core.data.recurring) {
    if (rule.kind !== 'RULE' || !live(rule)) continue;
    const label = rule.category || rule.note || 'Quy tắc';
    let bad: RunProblem | undefined;
    for (const d of missingDates(rule, c.data, today, have)) {
      if (created.length >= MAX_CREATE_PER_RUN) { capped = true; break; }
      const r: Outcome = saveTransaction(c, buildRuleTx(rule, d, c.data, now), today, now);
      if (!r.ok) {
        const msg = r.issues.find((i) => i.severity === 'ERROR')?.message ?? 'Không hợp lệ';
        bad = bad ? { ...bad, count: bad.count + 1 } : { ruleId: rule.id, ruleLabel: label, count: 1, message: msg };
        continue;
      }
      c = r.core; have.add(ruleTxId(rule.id, d)); created.push(ruleTxId(rule.id, d));
    }
    if (bad) problems.push(bad);
    if (capped) break;
  }
  return { core: c, created, problems, capped };
}

export type BillStatus = 'OVERDUE' | 'DUE' | 'SOON' | 'LATER' | 'PAID';
export interface BillItem { rule: RecurringRule; dueDate: string; status: BillStatus; daysTo: number }

const daysTo = (today: string, d: string): number => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);

/**
 * Hóa đơn cần chú ý: kỳ quá hạn chưa trả (tối đa BILL_LOOKBACK_DAYS ngày), kỳ hôm nay, kỳ kế tiếp (SOON nếu trong remindDays),
 * và các kỳ vừa trả. Đã trả = có giao dịch chưa xóa mang id `rec_<ruleId>_<hạn>`.
 */
export function billItems(data: AppData, today: string): BillItem[] {
  const paid = new Set(data.transactions.filter((t) => !t.isDeleted).map((t) => t.id));
  const out: BillItem[] = [];
  for (const rule of data.recurring) {
    if (rule.kind !== 'BILL' || !live(rule)) continue;
    const from = addDays(today, -BILL_LOOKBACK_DAYS);
    for (const d of occurrencesBetween(rule, from < rule.startDate ? rule.startDate : from, today, 100)) {
      const isPaid = paid.has(ruleTxId(rule.id, d));
      out.push({ rule, dueDate: d, status: isPaid ? 'PAID' : d < today ? 'OVERDUE' : 'DUE', daysTo: daysTo(today, d) });
    }
    const next = nextOccurrence(rule, addDays(today, 1));
    if (next) out.push({ rule, dueDate: next, status: daysTo(today, next) <= rule.remindDays ? 'SOON' : 'LATER', daysTo: daysTo(today, next) });
  }
  return out.sort((a, b) => (a.dueDate === b.dueDate ? 0 : a.dueDate < b.dueDate ? -1 : 1));
}

/** Số hóa đơn cần nhắc ngay: quá hạn + hôm nay + sắp đến hạn. */
export const billAlerts = (items: BillItem[]): { overdue: number; due: number; soon: number } => ({
  overdue: items.filter((i) => i.status === 'OVERDUE').length,
  due: items.filter((i) => i.status === 'DUE').length,
  soon: items.filter((i) => i.status === 'SOON').length,
});

/** Bấm "Đã trả": ghi khoản chi vào sổ ngày `paidOn` (mặc định hôm nay), số tiền có thể khác dự kiến. Id gắn với kỳ nên bấm hai lần không trùng. */
export function payBill(core: Core, ruleId: string, dueDate: string, amount: number, paidOn: string, today: string, now: string): Outcome {
  const rule = core.data.recurring.find((x) => x.id === ruleId && x.kind === 'BILL' && !x.isDeleted);
  if (!rule) return { core, issues: [{ code: 'RULE', severity: 'ERROR', message: 'Hóa đơn không tồn tại' }], ok: false };
  const tx = { ...buildRuleTx(rule, dueDate, core.data, now, amount), date: paidOn };
  const prev = core.data.transactions.find((t) => t.id === tx.id);
  if (prev && !prev.isDeleted) return { core, issues: [{ code: 'PAID', severity: 'ERROR', message: 'Kỳ này đã được ghi là đã trả' }], ok: false };
  return saveTransaction(core, tx, today, now);
}
