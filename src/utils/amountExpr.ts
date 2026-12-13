// Máy tính trong ô số tiền: cộng, trừ, nhân, chia số nguyên VND. Không dùng eval, không số thực.
import { parseVndAmount } from './moneyParser';
import { roundDivHalfUp } from './accountingEngine';

export type ExprResult = { kind: 'OK'; amount: number; isExpr: boolean } | { kind: 'EMPTY' } | { kind: 'ERROR'; reason: string };

const MAX = 1_000_000_000_000;
const OPS = /([+\-*/×÷x])/;

/** "55k + 3tr5 - 20k", "120k x 3", "450k / 4". Toán hạng đọc bằng parseVndAmount; kết quả phải là số nguyên dương. */
export function evalAmountExpr(input: string): ExprResult {
  const text = input.trim();
  if (text === '') return { kind: 'EMPTY' };
  // "x" chỉ là phép nhân khi đứng giữa hai toán hạng có chữ số (tránh nhầm với chữ trong đơn vị)
  const norm = text.replace(/([\dkKtTrR]|tr|nghìn|ngàn)\s+x\s+(?=\d)|(\d)\s*x\s*(?=\d)/gi, (_m, a, b) => (a ?? b) + '*').replace(/×/g, '*').replace(/÷/g, '/');
  if (!/[+\-*/]/.test(norm.replace(/^-/, ''))) {
    const r = parseVndAmount(norm);
    if (r.kind === 'OK') return { kind: 'OK', amount: r.amount, isExpr: false };
    return { kind: 'ERROR', reason: r.reason };
  }
  const parts = norm.split(OPS).map((p) => p.trim());
  if (parts.length < 3 || parts.length % 2 === 0) return { kind: 'ERROR', reason: 'Biểu thức chưa hoàn chỉnh.' };
  const nums: number[] = []; const ops: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (i % 2 === 1) { ops.push(p); continue; }
    if (p === '') return { kind: 'ERROR', reason: 'Biểu thức chưa hoàn chỉnh.' };
    const prevOp = i > 0 ? parts[i - 1] : '';
    if ((prevOp === '*' || prevOp === '/') && /^\d{1,6}$/.test(p)) { nums.push(Number(p)); continue; }
    const r = parseVndAmount(p);
    if (r.kind !== 'OK') return { kind: 'ERROR', reason: r.kind === 'AMBIGUOUS' ? `Số "${p}" chưa rõ: thêm đơn vị (k, tr).` : r.reason };
    nums.push(r.amount);
  }
  // nhân chia trước, cộng trừ sau; chia làm tròn nửa lên theo roundDivHalfUp
  const terms: number[] = [nums[0]!]; const signs: string[] = ['+'];
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]!; const n = nums[i + 1]!;
    if (op === '*') terms[terms.length - 1] = (terms[terms.length - 1] as number) * n;
    else if (op === '/') { if (n === 0) return { kind: 'ERROR', reason: 'Không chia cho 0.' }; terms[terms.length - 1] = roundDivHalfUp(terms[terms.length - 1] as number, n); }
    else { terms.push(n); signs.push(op); }
    if (Math.abs(terms[terms.length - 1] as number) > MAX) return { kind: 'ERROR', reason: 'Số tiền quá lớn.' };
  }
  let total = 0;
  terms.forEach((t, i) => { total += signs[i] === '-' ? -t : t; });
  if (!Number.isSafeInteger(total) || total <= 0) return { kind: 'ERROR', reason: 'Kết quả phải là số tiền dương.' };
  if (total > MAX) return { kind: 'ERROR', reason: 'Số tiền quá lớn.' };
  return { kind: 'OK', amount: total, isExpr: true };
}

/** Số tiền hay dùng: ưu tiên cùng nhóm trong 120 ngày gần nhất (>= 2 lần), bổ sung bằng số hay dùng cùng loại. */
export function frequentAmounts(txs: Array<{ amount: number; category: string; type: string; date: string; isDeleted: boolean; source: string }>, category: string, type: string, today: string, n = 4): number[] {
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - 120 * 86_400_000).toISOString().slice(0, 10);
  const count = (pred: (t: (typeof txs)[number]) => boolean) => {
    const m = new Map<number, number>();
    for (const t of txs) if (!t.isDeleted && t.source !== 'ADJUSTMENT' && t.type === type && t.date >= since && pred(t)) m.set(t.amount, (m.get(t.amount) ?? 0) + 1);
    return [...m].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([a]) => a);
  };
  const out = category ? count((t) => t.category === category) : [];
  for (const a of count(() => true)) if (!out.includes(a)) out.push(a);
  return out.slice(0, n);
}
