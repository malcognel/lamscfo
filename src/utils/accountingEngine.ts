// Lõi kế toán: hàm TypeScript thuần, KHÔNG import React/fetch/localStorage. AI giải thích, TS tính.
import type {
  AmountJarRule, COGSItem, Config, FundId, JarConfig, JarId, LedgerState, Period, Transaction,
} from '../types/finance';
import { ADJUST_CATEGORY, REFUND_CATEGORY } from '../types/finance';
import {
  addDays, daysBetween, daysElapsedInPeriod, getPeriod, inPeriod, nextPaydays, paydaysBetween, previousPeriod,
} from './dateUtils';
import {
  getFundBalances, getNetWorth, getUnallocated, getWalletBalances, indexById, isPersonalWallet, isRefund, live,
} from './ledger';
import { CONFIRM_TEXT, validateFundMove, validateTransaction } from './validate';

export * from './ledger';

/* ───────── tiện ích số nguyên ───────── */
/** a ÷ b, làm tròn nửa ra xa 0, chỉ dùng số nguyên. b > 0. */
export function roundDivHalfUp(a: number, b: number): number {
  const s = a < 0 ? -1 : 1;
  return s * Math.floor((Math.abs(a) * 2 + b) / (2 * b));
}
const ceilDiv = (a: number, b: number) => Math.floor((a + b - 1) / b);

/* ───────── hũ & ánh xạ danh mục ───────── */
export function getJarLimit(jarConfigs: JarConfig[], jarId: JarId, periodKey: string): number | undefined {
  let best: JarConfig | undefined;
  for (const j of jarConfigs) {
    if (j.isDeleted || j.jarId !== jarId || j.effectiveFrom > periodKey) continue;
    if (!best || j.effectiveFrom > best.effectiveFrom) best = j;
  }
  return best?.monthlyLimit;
}

export const applyAmountRule = (rule: AmountJarRule, amount: number): JarId => (amount >= rule.threshold ? rule.atOrAbove : rule.below);

/** Quy tắc theo mức tiền trước, rồi ánh xạ danh mục. undefined = chưa biết → hỏi chủ sở hữu (LUẬT 1). */
export function resolveJarForCategory(category: string, amount: number, config: Pick<Config, 'categoryJarMap' | 'categoryJarRules'>): JarId | undefined {
  const rule = config.categoryJarRules[category];
  if (rule) return applyAmountRule(rule, amount);
  return config.categoryJarMap[category];
}

/* ───────── báo cáo kỳ ───────── */
export interface RangeReport {
  income: number; // INCOME cá nhân, trừ hoàn tiền và điều chỉnh
  refunds: number;
  expenseGross: number;
  netExpense: number; // expenseGross − refunds
  adjustmentsNet: number;
}

/** Giao dịch có cờ excludeFromReport bị bỏ khỏi Thu/Chi (số dư vẫn tính). `includeExcluded` chỉ dành cho kiểm tra bất biến I2. */
export function getRangeReport(state: LedgerState, from: string, toExclusive: string, opts: { includeExcluded?: boolean } = {}): RangeReport {
  const wallets = indexById(state.wallets);
  const r: RangeReport = { income: 0, refunds: 0, expenseGross: 0, netExpense: 0, adjustmentsNet: 0 };
  for (const t of state.transactions) {
    if (t.isDeleted || t.date < from || t.date >= toExclusive) continue;
    if (!isPersonalWallet(wallets.get(t.walletId)) || (t.excludeFromReport && !opts.includeExcluded)) continue;
    if (t.source === 'ADJUSTMENT') {
      if (t.type === 'INCOME') r.adjustmentsNet += t.amount;
      else if (t.type === 'EXPENSE') r.adjustmentsNet -= t.amount;
    } else if (t.type === 'INCOME') {
      if (isRefund(t)) r.refunds += t.amount;
      else r.income += t.amount;
    } else if (t.type === 'EXPENSE') r.expenseGross += t.amount;
  }
  r.netExpense = r.expenseGross - r.refunds;
  return r;
}
export const getPeriodReport = (state: LedgerState, p: Period): RangeReport => getRangeReport(state, p.start, p.endExclusive);

export function getJarSpent(state: LedgerState, jarId: JarId, p: Period): number {
  const wallets = indexById(state.wallets);
  let spent = 0;
  for (const t of state.transactions) {
    if (t.isDeleted || t.jarId !== jarId || t.source === 'ADJUSTMENT' || !inPeriod(t.date, p)) continue;
    if (!isPersonalWallet(wallets.get(t.walletId))) continue;
    if (t.type === 'EXPENSE') spent += t.amount;
    else if (isRefund(t)) spent -= t.amount;
  }
  return spent;
}

/* ───────── Burn Pace & cờ đỏ (K1 5.7) ───────── */
export interface JarStatus {
  jarId: JarId;
  hasLimit: boolean;
  limit: number;
  spent: number;
  remaining: number;
  pctSpentTenths: number; // % đã tiêu × 10
  pctDayTenths: number; // % ngày đã qua × 10
  paceTenths: number; // Burn Pace (điểm %) × 10
  red: boolean;
  redReason: 'OVER_LIMIT' | 'PCT' | 'PACE' | null;
  insufficientData: boolean; // jar_guilt: chưa tới ngày guiltPaceMinDay
}

export function evaluateJar(
  i: { jarId: JarId; limit: number | undefined; spent: number; daysElapsed: number; totalDays: number },
  cfg: Pick<Config, 'guiltRedPct' | 'guiltPaceRedPoints' | 'guiltPaceMinDay' | 'fixedRedPct'>,
): JarStatus {
  const limit = i.limit ?? 0;
  const base = { jarId: i.jarId, limit, spent: i.spent, remaining: limit - i.spent };
  const pctDayTenths = i.totalDays > 0 ? roundDivHalfUp(i.daysElapsed * 1000, i.totalDays) : 0;
  if (limit <= 0) {
    return { ...base, hasLimit: false, pctSpentTenths: 0, pctDayTenths, paceTenths: 0, red: false, redReason: null, insufficientData: false };
  }
  const pctSpentTenths = roundDivHalfUp(i.spent * 1000, limit);
  let red = false;
  let redReason: JarStatus['redReason'] = null;
  let insufficientData = false;
  if (i.jarId === 'jar_fixed') {
    if (i.spent * 100 > cfg.fixedRedPct * limit) { red = true; redReason = 'OVER_LIMIT'; }
  } else {
    insufficientData = i.daysElapsed < cfg.guiltPaceMinDay;
    if (i.spent * 100 >= cfg.guiltRedPct * limit) { red = true; redReason = 'PCT'; }
    else if (
      !insufficientData &&
      i.spent * i.totalDays * 100 - i.daysElapsed * limit * 100 > cfg.guiltPaceRedPoints * limit * i.totalDays
    ) { red = true; redReason = 'PACE'; }
  }
  return { ...base, hasLimit: true, pctSpentTenths, pctDayTenths, paceTenths: pctSpentTenths - pctDayTenths, red, redReason, insufficientData };
}

/* ───────── ADVANCE / phải thu ───────── */
export interface Receivable { id: string; date: string; category: string; amount: number; settled: number; remaining: number; ageDays: number }

export function getReceivables(state: LedgerState, today: string): { items: Receivable[]; total: number; overdue30: Receivable[] } {
  const settled = new Map<string, number>();
  for (const t of live(state.transactions)) if (t.type === 'ADVANCE' && t.settlesId) settled.set(t.settlesId, (settled.get(t.settlesId) ?? 0) + t.amount);
  const items: Receivable[] = [];
  for (const t of live(state.transactions)) {
    if (t.type !== 'ADVANCE' || t.settlesId) continue;
    const s = settled.get(t.id) ?? 0;
    const remaining = t.amount - s;
    if (remaining > 0) items.push({ id: t.id, date: t.date, category: t.category, amount: t.amount, settled: s, remaining, ageDays: daysBetween(t.date, today) });
  }
  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  return { items, total: items.reduce((s, x) => s + x.remaining, 0), overdue30: items.filter((x) => x.ageDays > 30) };
}

/** Thực chi chuyến = Σ EXPENSE có tripId − hoàn tiền cùng chuyến. */
export function getTripSpent(state: LedgerState, tripId: string): number {
  let spent = 0;
  for (const t of live(state.transactions)) {
    if (t.tripId !== tripId) continue;
    if (t.type === 'EXPENSE') spent += t.amount;
    else if (isRefund(t)) spent -= t.amount;
  }
  return spent;
}

/* ───────── 80/20 (K1 5.9) ───────── */
export interface BizInflow {
  inflow: number;
  extraIncome: number; // thu vượt mức nền, được miễn trần
  inflowAdj: number;
  ratioPermille: number; // inflowAdj ÷ incomeBase × 1000
  warn: boolean;
}

export function getBizInflow(state: LedgerState, p: Period): BizInflow {
  const wallets = indexById(state.wallets);
  let inflow = 0;
  for (const m of state.fundMoves) {
    if (!m.isDeleted && m.fundId === 'fund_biz_capital' && m.direction === 'IN' && inPeriod(m.date, p)) inflow += m.amount;
  }
  for (const t of state.transactions) {
    if (t.isDeleted || t.type !== 'TRANSFER' || t.fundId || !inPeriod(t.date, p)) continue;
    const from = wallets.get(t.walletId);
    const to = t.toWalletId ? wallets.get(t.toWalletId) : undefined;
    if (isPersonalWallet(from) && to && to.type === 'BUSINESS') inflow += t.amount;
  }
  const base = state.config.incomeBase;
  const extraIncome = Math.max(0, getPeriodReport(state, p).income - base);
  const inflowAdj = Math.max(0, inflow - extraIncome);
  return {
    inflow, extraIncome, inflowAdj,
    ratioPermille: base > 0 ? roundDivHalfUp(inflowAdj * 1000, base) : 0,
    warn: base > 0 && inflowAdj * 100 > state.config.bizCapPct * base,
  };
}

/* ───────── quỹ đạo vốn, ETA, độ trễ (K1 5.8) ───────── */
export type EtaResult = { kind: 'DONE' } | { kind: 'NO_ETA' } | { kind: 'DATE'; date: string; paydays: number };

export function computeEtaDate(goal: number, balance: number, contribution: number, paydayDay: number, today: string): EtaResult {
  const remaining = goal - balance;
  if (remaining <= 0) return { kind: 'DONE' };
  if (contribution <= 0) return { kind: 'NO_ETA' };
  const n = ceilDiv(remaining, contribution);
  const days = nextPaydays(today, n, paydayDay);
  return { kind: 'DATE', date: days[n - 1] as string, paydays: n };
}

export function computeDelayDays(overage: number, contribution: number): number | 'KHÔNG_TÍNH_ĐƯỢC' {
  if (contribution <= 0) return 'KHÔNG_TÍNH_ĐƯỢC';
  if (overage <= 0) return 0;
  return ceilDiv(overage * 30, contribution);
}

export function computeTravelGap(i: {
  tripRemaining: number; fundTravelBalance: number; travelContribution: number; paydaysBeforeTrip: number; overage: number;
}): number {
  return Math.max(0, i.tripRemaining - (i.fundTravelBalance + i.travelContribution * i.paydaysBeforeTrip) + i.overage);
}

export type TrajectoryLevel = 'L0' | 'L1' | 'L2' | 'L3';
export interface Trajectory {
  goal: number; contribution: number; expected: number; actual: number; shortfall: number;
  level: TrajectoryLevel; eta: EtaResult; progressPermille: number;
}

export function computeTrajectoryLevel(shortfall: number, contribution: number): TrajectoryLevel {
  if (shortfall <= 0) return 'L0';
  if (shortfall * 2 <= contribution) return 'L1';
  if (shortfall <= contribution) return 'L2';
  return 'L3';
}

export function getTrajectory(state: LedgerState, today: string): Trajectory | null {
  const fund = state.funds.find((f) => f.id === 'fund_biz_capital' && !f.isDeleted);
  if (!fund || fund.goalAmount === undefined || !fund.goalStartDate || fund.monthlyContribution === undefined) return null;
  const C = fund.monthlyContribution;
  const opening = getFundBalances(state, addDays(fund.goalStartDate, -1)).fund_biz_capital;
  const lastDay = addDays(today, -state.config.paydayGraceDays);
  const nPay = paydaysBetween(fund.goalStartDate, addDays(lastDay, 1), state.config.paydayDay).length;
  const expected = opening + C * nPay;
  const actual = getFundBalances(state).fund_biz_capital;
  const shortfall = Math.max(0, expected - actual);
  return {
    goal: fund.goalAmount, contribution: C, expected, actual, shortfall,
    level: computeTrajectoryLevel(shortfall, C),
    eta: computeEtaDate(fund.goalAmount, actual, C, state.config.paydayDay, today),
    progressPermille: fund.goalAmount > 0 ? roundDivHalfUp(actual * 1000, fund.goalAmount) : 0,
  };
}

/** Số tháng sinh hoạt Quỹ Dự phòng đủ, × 10 (floor). undefined nếu chưa có P0.11. */
export function getEmergencyCoverageTenths(state: LedgerState): number | undefined {
  const cost = state.config.essentialMonthlyCost;
  if (!cost || cost <= 0) return undefined;
  return Math.floor((getFundBalances(state).fund_emergency * 10) / cost);
}

/* ───────── Gatekeeper (LUẬT 3): app chỉ cảnh báo, không từ chối ghi sổ ───────── */
export interface GatekeeperResult {
  triggers: Array<'THRESHOLD' | 'OVER_LIMIT'>;
  jarRemainingBefore: number | null;
  overage: number;
  delayBizDays: number | 'KHÔNG_TÍNH_ĐƯỢC';
  travelGap: number | null;
  tripId: string | null;
}

export function evaluateGatekeeper(
  state: LedgerState,
  i: { amount: number; jarId?: JarId; today: string; tripId?: string },
): GatekeeperResult {
  const p = getPeriod(i.today, state.config.monthStartDay);
  let remaining: number | null = null;
  if (i.jarId) {
    const limit = getJarLimit(state.jarConfigs, i.jarId, p.key);
    if (limit !== undefined && limit > 0) remaining = limit - getJarSpent(state, i.jarId, p);
  }
  const overage = i.jarId && remaining !== null ? Math.max(0, i.amount - Math.max(0, remaining)) : i.jarId ? 0 : i.amount;
  const triggers: GatekeeperResult['triggers'] = [];
  if (i.amount >= state.config.gatekeeperThreshold) triggers.push('THRESHOLD');
  if (i.jarId && remaining !== null && overage > 0) triggers.push('OVER_LIMIT');

  const biz = state.funds.find((f) => f.id === 'fund_biz_capital' && !f.isDeleted);
  const trip = i.tripId
    ? state.trips.find((t) => t.id === i.tripId && !t.isDeleted)
    : [...state.trips].filter((t) => !t.isDeleted && t.status === 'PLANNED' && t.startDate > i.today).sort((a, b) => (a.startDate < b.startDate ? -1 : 1))[0];
  let travelGap: number | null = null;
  if (trip) {
    const travel = state.funds.find((f) => f.id === 'fund_travel' && !f.isDeleted);
    travelGap = computeTravelGap({
      tripRemaining: trip.budget - getTripSpent(state, trip.id),
      fundTravelBalance: getFundBalances(state).fund_travel,
      travelContribution: travel?.monthlyContribution ?? 0,
      paydaysBeforeTrip: paydaysBetween(addDays(i.today, 1), trip.startDate, state.config.paydayDay).length,
      overage,
    });
  }
  return {
    triggers, jarRemainingBefore: remaining, overage,
    delayBizDays: computeDelayDays(overage, biz?.monthlyContribution ?? 0),
    travelGap, tripId: trip?.id ?? null,
  };
}

/* ───────── COGS (K1 5.13) ───────── */
export interface CogsResult {
  feeVnd: number; unitCost: number; contribution: number;
  netMarginTenths: number; // % × 10
  breakEvenUnits: number | 'KHÔNG_HÒA_VỐN';
}

export function computeCogs(c: Pick<COGSItem, 'sellingPrice' | 'materialCost' | 'packagingCost' | 'platformFeePercent' | 'fixedMonthlyCost'>): CogsResult {
  const bp = Math.round(c.platformFeePercent * 100);
  const feeVnd = Math.floor((c.sellingPrice * bp * 2 + 10_000) / 20_000);
  const unitCost = c.materialCost + c.packagingCost + feeVnd;
  const contribution = c.sellingPrice - unitCost;
  const netMarginTenths = c.sellingPrice > 0 ? roundDivHalfUp(contribution * 1000, c.sellingPrice) : 0;
  let breakEvenUnits: CogsResult['breakEvenUnits'];
  if (contribution <= 0) breakEvenUnits = 'KHÔNG_HÒA_VỐN';
  else if (c.fixedMonthlyCost <= 0) breakEvenUnits = 0;
  else breakEvenUnits = ceilDiv(c.fixedMonthlyCost, contribution);
  return { feeVnd, unitCost, contribution, netMarginTenths, breakEvenUnits };
}

/* ───────── bất biến kế toán I1–I8 (K1 5.12) ───────── */
export interface InvariantViolation { code: string; message: string; ids?: string[] }

export function checkInvariants(state: LedgerState, today: string): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  const wallets = indexById(state.wallets.filter((w) => !w.isDeleted));
  const txs = live(state.transactions);
  const valid = txs.filter((t) => wallets.has(t.walletId) && (t.type !== 'TRANSFER' || (!!t.toWalletId && wallets.has(t.toWalletId))));

  // I1
  const bal = getWalletBalances(state);
  const sumBal = Object.values(bal).reduce((s, x) => s + x, 0);
  let expect1 = state.wallets.filter((w) => !w.isDeleted).reduce((s, w) => s + w.openingBalance, 0);
  for (const t of valid) {
    if (t.type === 'INCOME') expect1 += t.amount;
    else if (t.type === 'EXPENSE') expect1 -= t.amount;
    else if (t.type === 'ADVANCE') expect1 += t.settlesId ? t.amount : -t.amount;
  }
  if (sumBal !== expect1) out.push({ code: 'I1', message: `Tổng số dư ví ${sumBal} ≠ ${expect1}` });

  // I2 — đường tính độc lập qua báo cáo Thu/Chi + TRANSFER + ADVANCE
  const rep = getRangeReport(state, '0000-01-01', '9999-12-31', { includeExcluded: true });
  let delta = rep.income - rep.netExpense + rep.adjustmentsNet;
  for (const t of valid) {
    const from = isPersonalWallet(wallets.get(t.walletId));
    if (t.type === 'TRANSFER') {
      const to = isPersonalWallet(wallets.get(t.toWalletId as string));
      if (from && !to) delta -= t.amount;
      else if (!from && to) delta += t.amount;
    } else if (t.type === 'ADVANCE' && from) delta += t.settlesId ? t.amount : -t.amount;
  }
  const nwOpening = state.wallets.filter(isPersonalWallet).reduce((s, w) => s + w.openingBalance, 0);
  const nwDelta = getNetWorth(state) - nwOpening;
  if (nwDelta !== delta) out.push({ code: 'I2', message: `Δ net worth ${nwDelta} ≠ ${delta}` });

  // I3 (+ I4 qua V7)
  const ctx = { ...state, today };
  for (const t of txs) {
    const errs = validateTransaction(t, ctx).filter((x) => x.severity === 'ERROR');
    if (errs.length) out.push({ code: errs.some((e) => e.code === 'V7') ? 'I4' : 'I3', message: errs.map((e) => `${e.code}: ${e.message}`).join('; '), ids: [t.id] });
  }
  for (const m of live(state.fundMoves)) {
    const errs = validateFundMove(m, ctx, { confirmText: CONFIRM_TEXT }).filter((x) => x.severity === 'ERROR');
    if (errs.length) out.push({ code: 'I3', message: errs.map((e) => `${e.code}: ${e.message}`).join('; '), ids: [m.id] });
  }

  // I5
  const leaks = [
    ...txs.filter((t) => t.fundId === 'fund_emergency' && (t.type === 'EXPENSE' || t.type === 'TRANSFER')).map((t) => t.id),
    ...live(state.fundMoves).filter((m) => m.fundId === 'fund_emergency' && m.direction === 'OUT' && m.source !== 'ADJUSTMENT').map((m) => m.id),
  ];
  if (leaks.length) out.push({ code: 'I5', message: 'Có dòng tiền ra khỏi Quỹ Dự phòng ngoài điều chỉnh có xác nhận', ids: leaks });

  // I6
  const seen = new Set<string>();
  const dup: string[] = [];
  for (const id of [...txs.map((t) => t.id), ...live(state.fundMoves).map((m) => m.id)]) {
    if (seen.has(id)) dup.push(id);
    seen.add(id);
  }
  if (dup.length) out.push({ code: 'I6', message: 'Id giao dịch trùng', ids: dup });

  // I7 (cảnh báo đỏ), I8
  const ua = getUnallocated(state);
  if (ua.red) out.push({ code: 'I7', message: `Đang tiêu vào tiền quỹ: chưa phân bổ ${ua.amount}` });
  const fb = getFundBalances(state);
  for (const id of Object.keys(fb) as FundId[]) if (fb[id] < 0) out.push({ code: 'I8', message: `Quỹ ${id} âm: ${fb[id]}` });
  return out;
}

/* ───────── tóm tắt cho UI / contextBuilder ───────── */
export interface LedgerSummary {
  today: string; period: Period; daysElapsed: number;
  wallets: Array<{ id: string; name: string; type: string; balance: number; includeInNetWorth: boolean }>;
  netWorth: number;
  jars: Array<{ status: JarStatus; prevSpent: number }>;
  funds: Record<FundId, number>;
  unallocated: { amount: number; red: boolean };
  trajectory: Trajectory | null;
  biz: BizInflow;
  anomalies: Transaction[];
  emergencyTenths: number | undefined;
  receivableTotal: number;
}

export function buildSummary(state: LedgerState, today: string): LedgerSummary {
  const cfg = state.config;
  const period = getPeriod(today, cfg.monthStartDay);
  const prev = previousPeriod(period, cfg.monthStartDay);
  const daysElapsed = daysElapsedInPeriod(period, today);
  const bal = getWalletBalances(state);
  const wallets = indexById(state.wallets);
  const jarIds: JarId[] = ['jar_fixed', 'jar_guilt'];
  return {
    today, period, daysElapsed,
    wallets: state.wallets
      .filter((w) => !w.isDeleted && !w.isArchived)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((w) => ({ id: w.id, name: w.name, type: w.type, balance: bal[w.id] ?? 0, includeInNetWorth: w.includeInNetWorth })),
    netWorth: getNetWorth(state),
    jars: jarIds.map((jarId) => ({
      status: evaluateJar({ jarId, limit: getJarLimit(state.jarConfigs, jarId, period.key), spent: getJarSpent(state, jarId, period), daysElapsed, totalDays: period.totalDays }, cfg),
      prevSpent: getJarSpent(state, jarId, prev),
    })),
    funds: getFundBalances(state),
    unallocated: getUnallocated(state),
    trajectory: getTrajectory(state, today),
    biz: getBizInflow(state, period),
    anomalies: live(state.transactions)
      .filter((t) => t.type === 'EXPENSE' && t.source !== 'ADJUSTMENT' && t.amount >= cfg.anomalyThreshold && inPeriod(t.date, period) && isPersonalWallet(wallets.get(t.walletId)))
      .sort((a, b) => b.amount - a.amount || (a.id < b.id ? -1 : 1))
      .slice(0, 5),
    emergencyTenths: getEmergencyCoverageTenths(state),
    receivableTotal: getReceivables(state, today).total,
  };
}

export { ADJUST_CATEGORY, REFUND_CATEGORY };
