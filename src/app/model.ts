// Mô hình dữ liệu cục bộ của app (Bước 4). Số tiền thật không nằm trong mã nguồn: chủ sở hữu tự nhập trong app.
import type { Config, Fund, FundId, JarConfig, LedgerState, RecurringRule, Wallet } from '../types/finance';

export const SCHEMA_VERSION = 4;

export type EntityName = 'Transactions' | 'Wallets' | 'Jars' | 'Funds' | 'FundMoves' | 'Trips' | 'Recurring' | 'Config';
export const ENTITY_ORDER: EntityName[] = ['Config', 'Wallets', 'Jars', 'Funds', 'Trips', 'Recurring', 'Transactions', 'FundMoves'];
export const CONFIG_RECORD_ID = 'app_config';

/** Dữ liệu sổ = LedgerState (hàm thuần của accountingEngine nhận trực tiếp) + quy tắc lặp (không ảnh hưởng số dư cho tới khi sinh giao dịch). */
export type AppData = LedgerState & { recurring: RecurringRule[] };

/** Chỉ mục đồng bộ (D.3): nguồn sự thật cho việc "cần đẩy"; syncStatus trên giao dịch chỉ để hiển thị. */
export interface SyncMeta {
  pending: Partial<Record<EntityName, string[]>>;
  cursor: number;
  configUpdatedAt: string;
  lastSyncAt?: string;
  lastError?: string;
}

export interface Settings {
  webAppUrl: string;
  appSecret: string;
  theme: 'light' | 'dark' | 'auto';
  pin?: { salt: string; hash: string; iterations: number };
  lastBackupAt?: string;
  recentCategories: string[];
  deviceStartedAt?: string;
}

export const emptyMeta = (): SyncMeta => ({ pending: {}, cursor: 0, configUpdatedAt: '' });
export const defaultSettings = (): Settings => ({ webAppUrl: '', appSecret: '', theme: 'light', recentCategories: [] });

/** Cờ cấu hình KHÔNG phải số tiền riêng tư (đã chốt trong Project Instructions v4.1). Số tiền = 0, chủ sở hữu nhập ở Thiết lập. */
export function defaultConfig(today: string): Config {
  return {
    monthStartDay: 1, paydayDay: 1, incomeBase: 0, balanceAsOf: today,
    gatekeeperThreshold: 1_000_000, guiltRedPct: 75, guiltPaceRedPoints: 15, guiltPaceMinDay: 5, fixedRedPct: 100,
    anomalyThreshold: 500_000, bizCapPct: 20, paydayGraceDays: 2,
    categoryJarMap: {
      Cafe: 'jar_guilt', 'Ăn ngoài': 'jar_guilt', 'Giao đồ ăn': 'jar_guilt', 'Tụ tập': 'jar_guilt', 'Quà tặng': 'jar_guilt',
      'Đồ nghề sở thích': 'jar_guilt', 'Giải trí': 'jar_guilt', Spa: 'jar_guilt',
      'Đi chợ': 'jar_fixed', 'Nhà ở': 'jar_fixed', 'Điện nước': 'jar_fixed', Internet: 'jar_fixed', Gym: 'jar_fixed',
      'Thú cưng': 'jar_fixed', 'Phần mềm': 'jar_fixed', 'Gửi gia đình': 'jar_fixed', 'Phí thẻ': 'jar_fixed', 'Di chuyển': 'jar_fixed',
    },
    categoryJarRules: { 'Ăn uống': { threshold: 100_000, below: 'jar_fixed', atOrAbove: 'jar_guilt' } },
    emergencyAdjustPolicy: 'GIẢM_PHẢI_GÕ_XÁC_NHẬN', surplusPolicy: 'SUGGEST', surplusTargetFund: 'fund_emergency',
    hasCreditCard: false,
  };
}

export const FUND_NAMES: Record<FundId, string> = { fund_biz_capital: 'Quỹ vốn kinh doanh', fund_travel: 'Quỹ du lịch', fund_emergency: 'Quỹ Dự phòng' };

export function defaultFunds(now: string): Fund[] {
  return (['fund_biz_capital', 'fund_travel', 'fund_emergency'] as FundId[]).map((id) => ({
    id, name: FUND_NAMES[id], openingBalance: 0, locked: id === 'fund_emergency', updatedAt: now, isDeleted: false,
  }));
}

export function defaultJarConfigs(month: string, now: string): JarConfig[] {
  return [
    { id: `jar_fixed@${month}`, jarId: 'jar_fixed', effectiveFrom: month, name: 'Hũ cố định', monthlyLimit: 0, updatedAt: now, isDeleted: false },
    { id: `jar_guilt@${month}`, jarId: 'jar_guilt', effectiveFrom: month, name: 'Hũ hưởng thụ', monthlyLimit: 0, updatedAt: now, isDeleted: false },
  ];
}

export function emptyData(today: string, now: string): AppData {
  return {
    wallets: [], funds: defaultFunds(now), fundMoves: [], transactions: [],
    jarConfigs: defaultJarConfigs(today.slice(0, 7), now), trips: [], recurring: [], config: defaultConfig(today),
  };
}

export const WALLET_TYPE_LABEL: Record<Wallet['type'], string> = {
  CASH: 'Tiền mặt', BANK: 'Ngân hàng', CREDIT_CARD: 'Thẻ tín dụng', SAVINGS: 'Tiết kiệm', BUSINESS: 'Kinh doanh',
};

export function newId(prefix: string): string {
  const g = globalThis.crypto;
  const rnd = g && 'randomUUID' in g ? g.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rnd}`;
}

export const EXPENSE_CATEGORIES = ['Cafe', 'Ăn uống', 'Đi chợ', 'Ăn ngoài', 'Tụ tập', 'Đồ nghề sở thích', 'Nhà ở', 'Di chuyển', 'Quà tặng', 'Gửi gia đình', 'Du lịch', 'Khác'];
export const INCOME_CATEGORIES = ['Lương', 'Bán hàng', 'Thu khác', 'Hoàn tiền'];
