// Kiểu dữ liệu toàn app (K1 mục 5). Tiền luôn là số nguyên VNĐ.

export type WalletType = 'CASH' | 'BANK' | 'CREDIT_CARD' | 'SAVINGS' | 'BUSINESS';
export type TxType = 'INCOME' | 'EXPENSE' | 'TRANSFER' | 'ADVANCE';
export type JarId = 'jar_fixed' | 'jar_guilt';
export type FundId = 'fund_biz_capital' | 'fund_travel' | 'fund_emergency';
export type TxSource = 'MANUAL' | 'QUICK_ADD' | 'IMPORT' | 'RECURRING' | 'ADJUSTMENT';

export interface Wallet {
  id: string;
  name: string;
  type: WalletType;
  openingBalance: number; // âm chỉ cho CREDIT_CARD
  includeInNetWorth: boolean; // BUSINESS luôn false
  isArchived: boolean;
  sortOrder: number;
  updatedAt: string;
  isDeleted: boolean;
}

export interface Transaction {
  id: string;
  date: string; // YYYY-MM-DD (Asia/Saigon)
  type: TxType;
  amount: number; // số nguyên > 0
  category: string;
  walletId: string;
  toWalletId?: string;
  jarId?: JarId;
  fundId?: FundId;
  tripId?: string;
  settlesId?: string;
  recurringRuleId?: string;
  isRecurring?: boolean;
  note: string; // ≤ 200 ký tự, không gửi sang CFO AI
  /** Không tính vào báo cáo Thu/Chi (số dư ví, hũ, quỹ, chuyến vẫn tính). Chỉ có khi true. */
  excludeFromReport?: boolean;
  tags?: string; // nhãn, 'a,b,c' (utils/tags.ts), không gửi sang CFO AI
  withWho?: string; // "Với": người cùng chi, ≤ 80 ký tự, không gửi sang CFO AI
  source: TxSource;
  importBatchId?: string;
  syncStatus: 'SYNCED' | 'PENDING' | 'FAILED';
  syncError?: string;
  createdAt: string;
  updatedAt: string;
  isDeleted: boolean;
}

export interface JarConfig {
  id: string; // `${jarId}@${effectiveFrom}`
  jarId: JarId;
  effectiveFrom: string; // 'YYYY-MM'
  name: string;
  monthlyLimit: number;
  updatedAt: string;
  isDeleted: boolean;
}

export interface Fund {
  id: FundId;
  name: string;
  openingBalance: number; // số đã dành ra tại mốc balanceAsOf, ≥ 0
  goalAmount?: number;
  goalStartDate?: string;
  monthlyContribution?: number;
  locked: boolean;
  updatedAt: string;
  isDeleted: boolean;
}

export interface FundMove {
  id: string;
  date: string;
  fundId: FundId;
  direction: 'IN' | 'OUT';
  amount: number;
  walletId: string;
  note: string;
  source: TxSource;
  importBatchId?: string;
  updatedAt: string;
  isDeleted: boolean;
}

export interface Trip {
  id: string;
  name: string;
  budget: number;
  startDate: string;
  endDate?: string;
  status: 'PLANNED' | 'ONGOING' | 'DONE';
  updatedAt: string;
  isDeleted: boolean;
}

export type RecurFreq = 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';

/**
 * Quy tắc lặp (K1 5.4, mở rộng Gói 2B). kind 'RULE' = giao dịch định kỳ, tự sinh khi đến hạn;
 * kind 'BILL' = hóa đơn, nhắc đến hạn và chỉ ghi sổ khi chủ sở hữu bấm "Đã trả".
 * Kỳ lặp: mỗi `interval` ngày/tuần/tháng/năm tính từ `startDate` (mỏ neo). Tháng ngắn lấy ngày cuối tháng.
 * dayOfMonth, startMonth, endMonth giữ lại cho tương thích sheet Recurring (luôn suy ra từ startDate/endDate).
 */
export interface RecurringRule {
  id: string;
  kind: 'RULE' | 'BILL';
  type: TxType;
  amount: number;
  category: string;
  walletId: string;
  toWalletId?: string;
  jarId?: JarId;
  note: string;
  freq: RecurFreq;
  interval: number; // 1–365
  startDate: string; // YYYY-MM-DD, kỳ đầu tiên
  endDate?: string; // kỳ cuối được phép (gồm cả ngày này)
  dayOfMonth: number;
  startMonth: string;
  endMonth?: string;
  active: boolean;
  remindDays: number; // hóa đơn: nhắc trước bao nhiêu ngày (0–30)
  updatedAt: string;
  isDeleted: boolean;
}

export interface COGSItem {
  id: string;
  name: string;
  sellingPrice: number;
  materialCost: number;
  packagingCost: number;
  platformFeePercent: number; // ≤ 2 chữ số thập phân
  fixedMonthlyCost: number;
  updatedAt: string;
  isDeleted: boolean;
}

/** Quy tắc tách hũ theo số tiền từng dòng (ví dụ Ăn uống). */
export interface AmountJarRule {
  threshold: number;
  below: JarId; // amount < threshold
  atOrAbove: JarId; // amount >= threshold
}

export type EmergencyAdjustPolicy = 'GIẢM_PHẢI_GÕ_XÁC_NHẬN' | 'CHẶN_TUYỆT_ĐỐI';

/** Lớp phủ danh mục do chủ sở hữu quản lý: nhóm tự thêm, nhóm ẩn, nhóm cha. Danh mục mặc định và danh mục xuất hiện trong giao dịch vẫn được liệt kê. */
export interface CategoryDef {
  name: string;
  type: 'EXPENSE' | 'INCOME';
  parent?: string;
  hidden?: boolean;
}

export interface Config {
  monthStartDay: number;
  paydayDay: number;
  incomeBase: number; // P0.1
  balanceAsOf: string;
  gatekeeperThreshold: number;
  guiltRedPct: number;
  guiltPaceRedPoints: number;
  guiltPaceMinDay: number;
  fixedRedPct: number;
  anomalyThreshold: number;
  bizCapPct: number;
  paydayGraceDays: number;
  categoryJarMap: Record<string, JarId>;
  categoryJarRules: Record<string, AmountJarRule>;
  defaultWalletId?: string;
  defaultBizWalletId?: string;
  emergencyAdjustPolicy: EmergencyAdjustPolicy;
  surplusPolicy?: 'SUGGEST';
  surplusTargetFund?: FundId;
  essentialMonthlyCost?: number;
  hasCreditCard: boolean; // P0.10
  categories?: CategoryDef[];
  /** Ngân sách tháng theo nhóm chi (tên nhóm → hạn mức VNĐ, > 0). Lặp mỗi kỳ. Đồng bộ qua bản ghi Config, không cần cột mới ở Sheet. */
  categoryBudgets?: Record<string, number>;
}

/** Toàn bộ dữ liệu sổ mà accountingEngine nhận vào (hàm thuần). */
export interface LedgerState {
  wallets: Wallet[];
  funds: Fund[];
  fundMoves: FundMove[];
  transactions: Transaction[];
  jarConfigs: JarConfig[];
  trips: Trip[];
  config: Config;
}

export interface Period {
  key: string; // 'YYYY-MM'
  start: string;
  endExclusive: string;
  totalDays: number;
}

export interface ValidationIssue {
  code: string; // 'V1'…'V12' hoặc mã phụ
  severity: 'ERROR' | 'WARN';
  message: string;
}

export const REFUND_CATEGORY = 'Hoàn tiền';
export const ADJUST_CATEGORY = 'Điều chỉnh số dư';
