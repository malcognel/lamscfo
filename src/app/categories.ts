// Danh mục (Nhóm): hợp của danh mục mặc định, nhóm tự thêm và nhóm đã xuất hiện trong sổ (kể cả từ Nhập CSV). Hàm thuần, không phụ thuộc React.
import type { CategoryDef, Config, JarId, LedgerState, Transaction } from '../types/finance';
import { REFUND_CATEGORY } from '../types/finance';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from './model';

export type CatType = 'EXPENSE' | 'INCOME';
export const ADJUST_CATEGORY = 'Điều chỉnh số dư';
const SYSTEM = new Set([REFUND_CATEGORY, ADJUST_CATEGORY, 'Chuyển ví nội bộ', 'Chuyển vào kinh doanh', 'Cho mượn']);

export interface CategoryInfo {
  name: string;
  type: CatType;
  parent?: string;
  hidden: boolean;
  count: number;
  /** undefined = để hệ thống tự quyết (theo quy tắc ngưỡng hoặc hỏi lại khi ghi). */
  jar?: JarId;
  /** Có quy tắc tách hũ theo số tiền (Ăn uống), không đổi hũ tay. */
  amountRule: boolean;
  system: boolean;
}

const catTypeOf = (t: Transaction): CatType | null => (t.type === 'EXPENSE' ? 'EXPENSE' : t.type === 'INCOME' ? 'INCOME' : null);

export function listCategories(data: Pick<LedgerState, 'transactions' | 'config'>, type: CatType): CategoryInfo[] {
  const cfg = data.config;
  const overlay = new Map((cfg.categories ?? []).filter((c) => c.type === type).map((c) => [c.name, c]));
  const counts = new Map<string, number>();
  for (const t of data.transactions) {
    if (t.isDeleted || t.source === 'ADJUSTMENT' || catTypeOf(t) !== type) continue;
    counts.set(t.category, (counts.get(t.category) ?? 0) + 1);
  }
  const names = new Set<string>([...(type === 'EXPENSE' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES), ...overlay.keys(), ...counts.keys()]);
  if (type === 'EXPENSE') for (const k of Object.keys(cfg.categoryJarMap)) names.add(k);
  if (type === 'EXPENSE') for (const k of Object.keys(cfg.categoryJarRules)) names.add(k);
  const out: CategoryInfo[] = [];
  for (const name of names) {
    const o = overlay.get(name);
    out.push({
      name, type, parent: o?.parent, hidden: !!o?.hidden, count: counts.get(name) ?? 0,
      jar: type === 'EXPENSE' ? cfg.categoryJarMap[name] : undefined,
      amountRule: type === 'EXPENSE' && !!cfg.categoryJarRules[name], system: SYSTEM.has(name),
    });
  }
  return out.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'));
}

/** Danh sách để chọn khi ghi giao dịch: bỏ nhóm ẩn (trừ nhóm đang dùng), đưa nhóm gần đây lên đầu. Nhóm con hiển thị "Con · Cha". */
export function pickerCategories(data: Pick<LedgerState, 'transactions' | 'config'>, type: CatType, recent: string[], keep?: string): Array<{ name: string; label: string }> {
  const list = listCategories(data, type).filter((c) => !c.hidden || c.name === keep).filter((c) => !c.system || c.name === keep);
  const byName = new Map(list.map((c) => [c.name, c]));
  const rank = (n: string) => { const i = recent.indexOf(n); return i < 0 ? 999 : i; };
  return [...list].sort((a, b) => rank(a.name) - rank(b.name) || b.count - a.count || a.name.localeCompare(b.name, 'vi'))
    .map((c) => ({ name: c.name, label: c.parent && byName.has(c.parent) ? `${c.name} · ${c.parent}` : c.name }));
}

export const upsertDef = (defs: CategoryDef[] | undefined, def: CategoryDef): CategoryDef[] => {
  const rest = (defs ?? []).filter((d) => !(d.name === def.name && d.type === def.type));
  const clean: CategoryDef = { name: def.name, type: def.type, ...(def.parent ? { parent: def.parent } : {}), ...(def.hidden ? { hidden: true } : {}) };
  return clean.parent || clean.hidden || !isDefault(def) ? [...rest, clean] : rest;
};
const isDefault = (d: CategoryDef): boolean => (d.type === 'EXPENSE' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES).includes(d.name);

export type CategoryCheck = { ok: true } | { ok: false; reason: string };

export function validateCategoryName(raw: string): CategoryCheck {
  const n = raw.trim();
  if (n.length < 1 || n.length > 40) return { ok: false, reason: 'Tên nhóm dài 1 đến 40 ký tự.' };
  if (/^[=+\-@\t\r]/.test(n)) return { ok: false, reason: 'Tên nhóm không được bắt đầu bằng = + - @.' };
  return { ok: true };
}

export function canRename(cfg: Pick<Config, 'categoryJarRules'>, name: string): CategoryCheck {
  if (SYSTEM.has(name)) return { ok: false, reason: 'Nhóm hệ thống, không đổi tên được.' };
  if (cfg.categoryJarRules[name]) return { ok: false, reason: 'Nhóm này có quy tắc tách hũ theo số tiền, không đổi tên được.' };
  return { ok: true };
}

/** Hũ hay dùng nhất của nhóm chi trong sổ hiện có (để gợi ý khi nhóm chưa có hũ mặc định). */
export function inferJar(data: Pick<LedgerState, 'transactions'>, name: string): JarId | undefined {
  const c: Record<JarId, number> = { jar_fixed: 0, jar_guilt: 0 };
  for (const t of data.transactions) if (!t.isDeleted && t.type === 'EXPENSE' && t.source !== 'ADJUSTMENT' && t.category === name && t.jarId) c[t.jarId] += 1;
  if (c.jar_fixed === 0 && c.jar_guilt === 0) return undefined;
  return c.jar_fixed >= c.jar_guilt ? 'jar_fixed' : 'jar_guilt';
}
