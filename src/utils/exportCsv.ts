// Xuất CSV giao dịch để mở bằng Excel/Google Trang tính. Ô chữ chống chèn công thức (tiền tố '), có BOM UTF-8.
import type { Transaction, Wallet } from '../types/finance';

const TYPE_LABEL: Record<string, string> = { EXPENSE: 'Chi', INCOME: 'Thu', TRANSFER: 'Chuyển ví', ADVANCE: 'Ứng trước' };
const JAR_LABEL: Record<string, string> = { jar_fixed: 'Hũ cố định', jar_guilt: 'Hũ hưởng thụ' };
const guard = (s: string): string => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
const cell = (s: string): string => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const dmy = (d: string): string => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

export const CSV_HEADER = ['Ngày', 'Loại', 'Nhóm', 'Số tiền', 'Đơn vị tiền tệ', 'Ví', 'Ví đích', 'Hũ/Quỹ', 'Ghi chú', 'Nhãn', 'Với', 'Không tính vào báo cáo'];

/** Số tiền có dấu: chi và ứng trước âm, thu dương; chuyển ví để dương (cột Ví đích nói rõ hướng). */
export function buildCsv(txs: Transaction[], wallets: Wallet[]): string {
  const name = new Map(wallets.map((w) => [w.id, w.name]));
  const rows = [...txs].filter((t) => !t.isDeleted).sort((a, b) => (a.date === b.date ? (a.createdAt < b.createdAt ? -1 : 1) : a.date < b.date ? -1 : 1));
  const lines = [CSV_HEADER.join(',')];
  for (const t of rows) {
    const signed = t.type === 'EXPENSE' || (t.type === 'ADVANCE' && !t.settlesId) ? -t.amount : t.amount;
    const bucket = t.fundId === 'fund_travel' ? 'Quỹ du lịch' : t.jarId ? JAR_LABEL[t.jarId] ?? '' : '';
    lines.push([
      dmy(t.date), TYPE_LABEL[t.type] ?? t.type, cell(guard(t.category)), String(signed), 'VND', cell(guard(name.get(t.walletId) ?? '')),
      cell(guard(t.toWalletId ? name.get(t.toWalletId) ?? '' : '')), bucket, cell(guard(t.note)),
      cell(guard((t.tags ?? '').split(',').filter(Boolean).map((g) => `#${g}`).join(' '))), cell(guard(t.withWho ?? '')), t.excludeFromReport ? 'x' : '',
    ].join(','));
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

export const csvFileName = (today: string, label: string): string => `giao-dich_${label.replace(/[^A-Za-z0-9_-]+/g, '-')}_${today}.csv`;
