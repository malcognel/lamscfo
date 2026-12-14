// Luật hợp lệ V1–V12 (K1 5.2). Client kiểm tra trước khi lưu; Apps Script kiểm tra lại.
import type { FundMove, LedgerState, Transaction, ValidationIssue, Wallet } from '../types/finance';
import { REFUND_CATEGORY } from '../types/finance';
import { isValidYmd } from './dateUtils';
import { MAX_TAG_LEN, MAX_TAGS, MAX_TAGS_STR, MAX_WITH_LEN, parseTags } from './tags';
import { getFundBalances, indexById, isPersonalWallet, live } from './ledger';

export type ValidationContext = LedgerState & { today: string };

const err = (code: string, message: string): ValidationIssue => ({ code, severity: 'ERROR', message });
const warn = (code: string, message: string): ValidationIssue => ({ code, severity: 'WARN', message });
const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

export const CONFIRM_TEXT = 'XÁC NHẬN';

export function validateTransaction(t: Transaction, ctx: ValidationContext): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const wallets = indexById(ctx.wallets);
  const w = wallets.get(t.walletId);
  const to = t.toWalletId ? wallets.get(t.toWalletId) : undefined;

  if (!isInt(t.amount) || t.amount <= 0) out.push(err('V1', 'Số tiền phải là số nguyên lớn hơn 0'));
  if (!isValidYmd(t.date)) out.push(err('V2', 'Ngày không đúng định dạng YYYY-MM-DD'));
  else if (t.date > ctx.today) out.push(err('V2', 'Ngày ở tương lai'));

  if (!w || w.isDeleted) {
    out.push(err('WALLET', 'Ví không tồn tại'));
    return out;
  }
  if (t.type === 'TRANSFER') {
    if (!t.toWalletId || t.toWalletId === t.walletId) out.push(err('V3', 'Chuyển khoản cần ví đích khác ví nguồn'));
    else if (!to || to.isDeleted) out.push(err('WALLET', 'Ví đích không tồn tại'));
  } else if (t.toWalletId) {
    out.push(err('V3', 'Chỉ chuyển khoản mới có ví đích'));
  }

  const personal = isPersonalWallet(w);
  const isAdjust = t.source === 'ADJUSTMENT';
  const refund = t.type === 'INCOME' && t.category === REFUND_CATEGORY;

  if (t.type === 'EXPENSE' && personal && !isAdjust) {
    const hasJar = !!t.jarId;
    const travel = t.fundId === 'fund_travel';
    if (t.fundId && !travel) out.push(err('V4', 'Chi tiêu chỉ được trừ quỹ du lịch; rút quỹ vốn dùng chuyển khoản'));
    else if (hasJar === travel) out.push(err('V4', 'Chi tiêu cá nhân cần đúng một nơi chịu: hũ chi hoặc quỹ du lịch'));
  }
  if ((t.type === 'EXPENSE' || t.type === 'INCOME') && w.type === 'BUSINESS' && t.jarId) {
    out.push(err('V5', 'Giao dịch ở ví kinh doanh không có hũ chi'));
  }
  if ((t.type === 'EXPENSE' || t.type === 'TRANSFER') && t.fundId === 'fund_emergency') {
    out.push(err('V6', 'Quỹ Dự phòng bị khóa cứng: không chi, không rút'));
  }
  if (t.settlesId !== undefined) {
    if (t.type !== 'ADVANCE') out.push(err('V7', 'Chỉ ADVANCE mới tất toán'));
    else {
      const orig = ctx.transactions.find((x) => x.id === t.settlesId && !x.isDeleted);
      if (!orig || orig.type !== 'ADVANCE' || orig.settlesId) out.push(err('V7', 'Tất toán phải trỏ tới ADVANCE gốc chưa xóa'));
      else {
        const already = live(ctx.transactions)
          .filter((x) => x.settlesId === t.settlesId && x.id !== t.id)
          .reduce((s, x) => s + x.amount, 0);
        if (already + t.amount > orig.amount) out.push(err('V7', 'Tổng tất toán vượt số tiền ADVANCE gốc'));
      }
    }
  }
  if (t.type === 'TRANSFER' && t.fundId) {
    if (t.fundId !== 'fund_biz_capital' || !to || to.type !== 'BUSINESS' || !personal) {
      out.push(err('V8', 'Chuyển khoản có quỹ chỉ hợp lệ khi rút quỹ vốn sang ví kinh doanh'));
    }
  }
  if (refund && personal && !t.jarId && t.fundId !== 'fund_travel') {
    out.push(err('V9', 'Hoàn tiền phải gắn hũ hoặc quỹ du lịch của khoản chi gốc'));
  }
  if (t.tripId !== undefined) {
    if (t.fundId !== 'fund_travel') out.push(err('V10', 'tripId chỉ đi cùng quỹ du lịch'));
    if (!ctx.trips.some((x) => x.id === t.tripId && !x.isDeleted)) out.push(err('V10', 'Chuyến đi không tồn tại'));
  }
  if (t.type === 'INCOME' && personal && !refund && (t.jarId || t.fundId)) {
    out.push(err('V11', 'Thu nhập cá nhân không gắn hũ/quỹ (trừ hoàn tiền)'));
  }
  if (!ctx.config.hasCreditCard && (w.type === 'CREDIT_CARD' || to?.type === 'CREDIT_CARD')) {
    out.push(err('V12', 'Chưa bật thẻ tín dụng (P0.10 = KHÔNG)'));
  }
  if (t.note.length > 200) out.push(warn('NOTE', 'Ghi chú dài hơn 200 ký tự'));
  if (t.tags !== undefined && (t.tags.length > MAX_TAGS_STR || parseTags(t.tags).join(',') !== t.tags)) out.push(err('TAGS', `Nhãn tối đa ${MAX_TAGS} nhãn, mỗi nhãn ${MAX_TAG_LEN} ký tự, chữ thường không dấu cách`));
  if (t.withWho !== undefined && t.withWho.length > MAX_WITH_LEN) out.push(err('WITH', `Trường "Với" tối đa ${MAX_WITH_LEN} ký tự`));
  return out;
}

export function validateFundMove(m: FundMove, ctx: ValidationContext, opts: { confirmText?: string } = {}): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const w = ctx.wallets.find((x) => x.id === m.walletId && !x.isDeleted);
  if (!isInt(m.amount) || m.amount <= 0) out.push(err('V1', 'Số tiền phải là số nguyên lớn hơn 0'));
  if (!isValidYmd(m.date)) out.push(err('V2', 'Ngày không đúng định dạng YYYY-MM-DD'));
  else if (m.date > ctx.today) out.push(err('V2', 'Ngày ở tương lai'));
  if (!w) out.push(err('WALLET', 'Ví không tồn tại'));
  else if (w.type === 'BUSINESS') out.push(err('V8', 'Góp/rút quỹ phải dùng ví cá nhân, không phải ví kinh doanh'));

  if (m.direction === 'OUT') {
    if (m.fundId === 'fund_emergency') {
      const policy = ctx.config.emergencyAdjustPolicy;
      if (m.source !== 'ADJUSTMENT' || policy === 'CHẶN_TUYỆT_ĐỐI') {
        out.push(err('V6', 'Quỹ Dự phòng bị khóa cứng: không được rút'));
      } else if (opts.confirmText !== CONFIRM_TEXT) {
        out.push(err('V6', `Giảm số dư Quỹ Dự phòng phải gõ nguyên văn "${CONFIRM_TEXT}"`));
      }
    } else if (getFundBalances(ctx)[m.fundId] - m.amount < 0) {
      out.push(warn('V8', 'Rút quá số dư quỹ'));
    }
  }
  return out;
}

export function validateWallet(w: Wallet, ctx: Pick<LedgerState, 'config'>): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  if (!isInt(w.openingBalance)) out.push(err('WALLET', 'Số dư mở đầu phải là số nguyên'));
  if (w.type === 'BUSINESS' && w.includeInNetWorth) out.push(err('WALLET', 'Ví kinh doanh luôn không tính net worth'));
  if (w.openingBalance < 0 && w.type !== 'CREDIT_CARD') out.push(err('WALLET', 'Chỉ thẻ tín dụng được số dư âm'));
  if (w.type === 'CREDIT_CARD' && !ctx.config.hasCreditCard) out.push(err('V12', 'Chưa bật thẻ tín dụng (P0.10 = KHÔNG)'));
  if (/\d{8,}/.test(w.name)) out.push(err('PII', 'Tên ví không được chứa số tài khoản/số thẻ'));
  return out;
}

export const hasErrors = (issues: ValidationIssue[]): boolean => issues.some((i) => i.severity === 'ERROR');
