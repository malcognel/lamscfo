// buildCompactContextForAI (K1 5.14): chuỗi văn bản thuần ≤ 4,000 ký tự cứng. Mọi số do accountingEngine tính.
// Ghi chú giao dịch KHÔNG bao giờ đi vào đây (LUẬT 2).
import type { LedgerState } from '../types/finance';
import { buildSummary, type JarStatus, type LedgerSummary } from './accountingEngine';
import { formatVndShort } from './moneyParser';

export const CONTEXT_HARD_CAP = 4_000;
const CAPS = { period: 120, wallets: 450, jars: 650, trajectory: 250, anomalies: 300, plan: 600, memory: 420, chat: 900, question: 300 } as const;

export interface ChatMessage { role: 'user' | 'assistant'; text: string }
export interface ContextInput {
  state: LedgerState;
  today: string;
  question: string;
  chat?: ChatMessage[];
  memory?: string[]; // CFO_Memory, mới nhất ở cuối
  plan?: { title: string; summary: string } | null; // BusinessPlan đang bật
}

/** Làm sạch ký tự điều khiển và dấu < > (chống prompt injection / đóng thẻ dữ liệu). */
export function sanitizeForAI(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
}

const truncate = (s: string, max: number): string => (s.length <= max ? s : max <= 1 ? s.slice(0, Math.max(0, max)) : `${s.slice(0, max - 1)}…`);
const OPEN = '<du_lieu>';
const CLOSE = '</du_lieu>';
const dataBlock = (header: string, text: string, max: number): string =>
  `${header}${OPEN}${truncate(sanitizeForAI(text), Math.max(0, max - header.length - OPEN.length - CLOSE.length))}${CLOSE}`;

const signedTenths = (t: number) => `${t < 0 ? '-' : '+'}${Math.floor(Math.abs(t) / 10)}.${Math.abs(t) % 10}`;
const pct = (t: number) => `${Math.floor(t / 10)}${t % 10 ? `.${t % 10}` : ''}%`;

function jarLine(j: { status: JarStatus; prevSpent: number }): string {
  const s = j.status;
  const name = s.jarId === 'jar_fixed' ? 'fixed' : 'guilt';
  if (!s.hasLimit) return `${name}: chưa đặt hạn mức (đã tiêu ${formatVndShort(s.spent)}, kỳ trước ${formatVndShort(j.prevSpent)})`;
  const flag = s.red ? `ĐỎ(${s.redReason})` : s.insufficientData ? 'chưa đủ dữ liệu' : 'xanh';
  return `${name}: ${formatVndShort(s.spent)}/${formatVndShort(s.limit)} (${pct(s.pctSpentTenths)}) pace ${signedTenths(s.paceTenths)} ${flag}; kỳ trước ${formatVndShort(j.prevSpent)}`;
}

function blocks(sum: LedgerSummary) {
  const period = truncate(`[KỲ] ${sum.period.key} | ngày ${sum.daysElapsed}/${sum.period.totalDays} (${pct(Math.floor((sum.daysElapsed * 1000) / sum.period.totalDays))})`, CAPS.period);

  const biz = sum.wallets.filter((w) => w.type === 'BUSINESS').map((w) => `${sanitizeForAI(w.name)} ${formatVndShort(w.balance)}`);
  const personal = sum.wallets.filter((w) => w.type !== 'BUSINESS').map((w) => `${sanitizeForAI(w.name)} ${formatVndShort(w.balance)}`);
  const wallets = truncate(`[VÍ] ${personal.join('; ')} | NW ${formatVndShort(sum.netWorth)}${biz.length ? ` | KD ${biz.join('; ')}` : ''}`, CAPS.wallets);

  const f = sum.funds;
  const emerg = sum.emergencyTenths === undefined ? '' : ` (${Math.floor(sum.emergencyTenths / 10)}.${sum.emergencyTenths % 10} tháng)`;
  const goal = sum.trajectory ? `/${formatVndShort(sum.trajectory.goal)}` : '';
  const jars = truncate(
    ['[HŨ]', ...sum.jars.map(jarLine),
      `quỹ vốn ${formatVndShort(f.fund_biz_capital)}${goal}; du lịch ${formatVndShort(f.fund_travel)}; dự phòng ${formatVndShort(f.fund_emergency)}${emerg}`,
      `chưa phân bổ ${formatVndShort(sum.unallocated.amount)}${sum.unallocated.red ? ' ĐỎ' : ''}`].join('\n'),
    CAPS.jars,
  );

  const t = sum.trajectory;
  const eta = !t ? '' : t.eta.kind === 'DONE' ? 'ETA đã đủ' : t.eta.kind === 'NO_ETA' ? 'ETA không có' : `ETA ${t.eta.date}`;
  const trajectory = truncate(
    `[QUỸ_ĐẠO] ${t ? `${t.level} kỳ vọng ${formatVndShort(t.expected)} thực ${formatVndShort(t.actual)}; ${eta}; ` : ''}kinh doanh ${pct(sum.biz.ratioPermille)}${sum.biz.warn ? ' CẢNH BÁO' : ''}`,
    CAPS.trajectory,
  );

  const anomalies = sum.anomalies.map((a) => `${a.date.slice(5)} ${sanitizeForAI(a.category)} ${formatVndShort(a.amount)}`);
  return { period, wallets, jars, trajectory, anomalies };
}

export function buildCompactContextForAI(input: ContextInput): string {
  const sum = buildSummary(input.state, input.today);
  const b = blocks(sum);

  const anomalyBlock = (): string => {
    if (!b.anomalies.length) return '';
    let lines = [...b.anomalies];
    let s = `[BẤT_THƯỜNG] ${lines.join('; ')}`;
    while (s.length > CAPS.anomalies && lines.length > 1) { lines = lines.slice(0, -1); s = `[BẤT_THƯỜNG] ${lines.join('; ')}`; }
    return truncate(s, CAPS.anomalies);
  };
  const planBlock = input.plan ? dataBlock('[KẾ_HOẠCH] ', `${input.plan.title}: ${input.plan.summary}`, CAPS.plan) : '';
  const memLines = (input.memory ?? []).slice(-3).map((m) => truncate(sanitizeForAI(m), 140));
  const memoryBlock = memLines.length ? truncate(`[TRÍ_NHỚ] ${OPEN}${memLines.join(' | ')}${CLOSE}`, CAPS.memory) : '';
  // [CHAT]: tối đa 6 tin, mỗi tin ≤ 150; bỏ tin cũ nhất tới khi vừa trần
  let chat = (input.chat ?? []).slice(-6).map((m) => `${m.role === 'user' ? 'U' : 'C'}: ${truncate(sanitizeForAI(m.text), 150)}`);
  const chatBlock = () => (chat.length ? `[CHAT] ${OPEN}${chat.join(' | ')}${CLOSE}` : '');
  while (chat.length > 1 && chatBlock().length > CAPS.chat) chat = chat.slice(1);
  const question = dataBlock('[HỎI] ', input.question, CAPS.question);

  const parts = { chat: truncate(chatBlock(), CAPS.chat), anomalies: anomalyBlock(), plan: planBlock };
  const assemble = () => [b.period, b.wallets, b.jars, b.trajectory, parts.anomalies, parts.plan, memoryBlock, parts.chat, question].filter(Boolean).join('\n');
  let out = assemble();
  // Vượt trần thì cắt theo thứ tự: chat cũ → bất thường → kế hoạch (mọi khối đã có trần riêng, đây là lưới an toàn)
  for (const k of ['chat', 'anomalies', 'plan'] as const) {
    if (out.length <= CONTEXT_HARD_CAP) break;
    parts[k] = '';
    out = assemble();
  }
  return truncate(out, CONTEXT_HARD_CAP);
}
