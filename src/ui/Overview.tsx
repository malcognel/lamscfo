// Tab Tổng quan, bố cục theo Money Lover: tổng số dư + tìm kiếm + chuông, Ví của tôi, Báo cáo tháng này (đường lũy kế, xu hướng),
// Chi tiêu nhiều nhất, Giao dịch gần đây. Phần CFO (quỹ vốn, chưa phân bổ) gọn trong một thẻ. Thẻ phẳng, không blur.
import { useMemo, useRef, useState } from 'react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { Bell, Banknote, ChevronLeft, ChevronRight, CreditCard, Eye, EyeOff, Landmark, PiggyBank, Search, Store, Wallet } from 'lucide-react';
import type { Transaction } from '../types/finance';
import { addDays, daysBetween, getPeriod } from '../utils/dateUtils';
import { getRangeReport, indexById, live } from '../utils/accountingEngine';
import { averageCumulative, cumulate, dailyAmounts } from '../utils/cumulative';
import type { CumKind } from '../utils/cumulative';
import { topExpenseCategories } from '../utils/topCategories';
import { formatVndShort } from '../utils/moneyParser';
import { needsBackupBanner } from '../app/backup';
import { isConfigured } from '../app/api';
import { cloudProtected, computeSaveState, saveLabel, saveTone } from '../app/saveStatus';
import { pendingCount } from '../app/mutations';
import { store, useApp, useSummary, useUi } from './ctx';
import { Banner, Money, Sheet } from './kit';
import { BillBanner, useBillAlerts } from './Recurring';
import { CatIcon } from './icons';
import { dateLong, rangeOf, shift } from './period';

const LEVEL_LABEL = { L0: 'Đúng nhịp', L1: 'Chậm nhẹ', L2: 'Chậm', L3: 'Lệch nặng' } as const;
const WALLET_ICON = { CASH: Banknote, BANK: Landmark, CREDIT_CARD: CreditCard, SAVINGS: PiggyBank, BUSINESS: Store } as const;
const short = (v: number) => formatVndShort(v).replace(/đ$/, '');
const dmy = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;

function Arc({ pct }: { pct: number }) {
  const r = 34; const cx = 44; const cy = 44;
  const pt = (deg: number) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)] as const;
  const arc = (from: number, to: number) => { const [x1, y1] = pt(from); const [x2, y2] = pt(to); return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`; };
  const end = 150 + 240 * Math.min(1, Math.max(0, pct));
  return (
    <svg width="88" height="80" viewBox="0 0 88 80" aria-hidden="true">
      <path d={arc(150, 390)} fill="none" stroke="var(--track)" strokeWidth="8" strokeLinecap="round" />
      {pct > 0 && <path d={arc(150, end)} fill="none" stroke="var(--accent)" strokeWidth="8" strokeLinecap="round" />}
    </svg>
  );
}

interface Notice { key: string; tone: 'ok' | 'warn' | 'red'; text: string; action?: { label: string; run: () => void } }

/** Gom mọi nhắc nhở vào một chỗ (chuông) để trang Tổng quan không bị dài. */
function useNotices(goto: (t: 'wallets' | 'cfo' | 'settings' | 'recurring') => void): Notice[] {
  const { core, settings, syncStatus } = useApp();
  const bills = useBillAlerts();
  const today = store.today();
  const lastTx = live(core.data.transactions).map((t) => t.date).sort().pop();
  const pend = pendingCount(core.meta);
  const st = computeSaveState({ configured: isConfigured(settings), syncStatus, pending: pend, lastSyncAt: core.meta.lastSyncAt });
  const cloudOk = cloudProtected(st, today);
  const dowToday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const out: Notice[] = [];
  const tone = saveTone(st);
  out.push({ key: 'save', tone: tone === 'ok' ? 'ok' : tone === 'warn' ? 'warn' : 'red', text: saveLabel(st), action: st.kind === 'NOT_CONNECTED' ? { label: 'Kết nối', run: () => goto('settings') } : undefined });
  if (bills.overdue + bills.due + bills.soon > 0) out.push({ key: 'bills', tone: bills.overdue ? 'red' : 'warn', text: `Hóa đơn: ${[bills.overdue ? `${bills.overdue} quá hạn` : '', bills.due ? `${bills.due} đến hạn hôm nay` : '', bills.soon ? `${bills.soon} sắp đến hạn` : ''].filter(Boolean).join(' · ')}`, action: { label: 'Xem', run: () => goto('recurring') } });
  if (needsBackupBanner(dowToday, today, settings.lastBackupAt, cloudOk)) out.push({ key: 'backup', tone: 'warn', text: 'Hôm nay Chủ nhật: xuất backup vào thư mục riêng trong Google Drive cá nhân.', action: { label: 'Backup', run: () => goto('settings') } });
  if (lastTx !== undefined && lastTx <= addDays(today, -2)) out.push({ key: 'idle', tone: 'warn', text: '2 ngày chưa ghi giao dịch nào. Chốt sổ nhanh 1–2 phút để số dư luôn đúng.' });
  const failed = core.data.transactions.filter((t) => t.syncStatus === 'FAILED' && !t.isDeleted).length;
  if (failed > 0) out.push({ key: 'failed', tone: 'red', text: `${failed} giao dịch đồng bộ lỗi: mở giao dịch có chấm đỏ để sửa rồi lưu lại.` });
  return out;
}

function BellSheet({ notices, onClose }: { notices: Notice[]; onClose: () => void }) {
  return (
    <Sheet title="Thông báo" onClose={onClose}>
      <div className="hairline">
        {notices.map((n) => (
          <div key={n.key} className="row" style={{ alignItems: 'flex-start', minHeight: 0, padding: '12px 4px' }}>
            <span className={`chip-status ${n.tone === 'red' ? 'chip-red' : n.tone === 'warn' ? 'chip-warn' : 'chip-ok'}`} style={{ borderRadius: 999, width: 10, height: 10, padding: 0, marginTop: 6 }} aria-hidden="true" />
            <div className="flex-1 t-small">{n.text}</div>
            {n.action && <button className="btn btn-sm" onClick={() => { onClose(); n.action!.run(); }}>{n.action.label}</button>}
          </div>))}
      </div>
    </Sheet>
  );
}

function SecHead({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return <div className="sec-head"><h2>{title}</h2>{action && <button onClick={onAction}>{action}</button>}</div>;
}

function CfoCard({ goSetup }: { goSetup: () => void }) {
  const sum = useSummary();
  const { core } = useApp();
  const { privacy } = useUi();
  const biz = core.data.funds.find((f) => f.id === 'fund_biz_capital');
  const bal = sum.funds.fund_biz_capital;
  const goal = biz?.goalAmount ?? 0;
  const pct = goal > 0 ? bal / goal : 0;
  const tr = sum.trajectory;
  return (
    <section className="mlc flex items-center gap-3" style={{ padding: '10px 16px' }} aria-label="Quỹ vốn và chưa phân bổ">
      <div style={{ position: 'relative', width: 88, height: 80, flex: 'none' }}>
        <Arc pct={privacy ? 0 : pct} />
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', paddingTop: 2 }} className="text-center">
          <div><div style={{ fontSize: 18, fontWeight: 700, lineHeight: '20px' }} className="money">{privacy ? '•••' : `${Math.floor(pct * 100)}%`}</div><div className="t-cap c-muted" style={{ fontSize: 11 }}>Quỹ vốn</div></div>
        </div>
      </div>
      <div className="flex flex-col gap-1 min-w-0 flex-1">
        {goal > 0 ? <div className="t-small" style={{ fontWeight: 600 }}><Money amount={bal} short /> / <Money amount={goal} short /></div> : <button className="t-small bg-transparent border-0 p-0 text-left" style={{ fontWeight: 600, color: 'var(--accent-text)' }} onClick={goSetup}>Đặt mục tiêu quỹ vốn</button>}
        <div className="flex flex-wrap items-center gap-2">
          {tr && <span className={`chip-status ${tr.level === 'L0' ? 'chip-ok' : tr.level === 'L1' ? 'chip-warn' : 'chip-red'}`} style={{ borderRadius: 999 }}>{tr.level} · {LEVEL_LABEL[tr.level]}</span>}
          {tr && <span className="t-cap c-sec">{tr.eta.kind === 'DATE' ? `Dự kiến đạt ${dmy(tr.eta.date)}/${tr.eta.date.slice(0, 4)}` : tr.eta.kind === 'DONE' ? 'Đã đủ vốn' : 'Chưa có ngày dự kiến'}</span>}
        </div>
        <div className="t-cap c-sec">Chưa phân bổ <b className={sum.unallocated.red ? 'c-danger' : ''}><Money amount={sum.unallocated.amount} /></b>{sum.unallocated.red ? ' · âm' : ''}{sum.receivableTotal > 0 && <> · Phải thu <b><Money amount={sum.receivableTotal} /></b></>}</div>
      </div>
    </section>
  );
}

function Wallets({ onPick, onManage }: { onPick: (walletId: string) => void; onManage: () => void }) {
  const sum = useSummary();
  const [all, setAll] = useState(false);
  const list = all ? sum.wallets : sum.wallets.slice(0, 3);
  if (sum.wallets.length === 0) return null;
  const many = sum.wallets.length > 3;
  return (
    <>
      <SecHead title="Ví của tôi" action={many ? (all ? 'Thu gọn' : `Xem tất cả (${sum.wallets.length})`) : 'Quản lý'} onAction={many ? () => setAll(!all) : onManage} />
      <section className="mlc hairline" aria-label="Ví">
        {list.map((w) => {
          const I = WALLET_ICON[w.type as keyof typeof WALLET_ICON] ?? Wallet;
          return (
            <button key={w.id} className="row" style={{ minHeight: 56 }} onClick={() => onPick(w.id)} aria-label={`Mở sổ của ví ${w.name}`}>
              <div className="ico"><I size={20} strokeWidth={1.75} aria-hidden="true" /></div>
              <div className="flex-1 min-w-0"><div className="truncate" style={{ fontWeight: 600 }}>{w.name}</div>{w.type === 'BUSINESS' && <div className="t-cap c-muted">Kinh doanh · không tính vào tổng</div>}</div>
              <Money amount={w.balance} className="t-small" />
            </button>);
        })}
      </section>
    </>
  );
}

/** Đường lũy kế của kỳ so với trung bình các kỳ trước; chạm/kéo để xem từng ngày. */
function CumChart({ kind, p, today }: { kind: CumKind; p: { start: string; endExclusive: string }; today: string }) {
  const { core } = useApp();
  const { privacy } = useUi();
  const d = core.data;
  const days = daysBetween(p.start, p.endExclusive);
  const todayIdx = Math.min(days - 1, Math.max(0, daysBetween(p.start, today)));
  const startDay = d.config.monthStartDay;
  const { cur, avg } = useMemo(() => {
    const first = d.transactions.filter((t) => !t.isDeleted).reduce<string>((m, t) => (t.date < m ? t.date : m), '9999-12-31');
    const prev: number[][] = [];
    let a = today;
    for (let i = 0; i < 3; i++) { a = shift('MONTH', a, -1, startDay); const q = getPeriod(a, startDay); if (q.endExclusive > first) prev.push(dailyAmounts(d, q.start, q.endExclusive, kind)); }
    return { cur: cumulate(dailyAmounts(d, p.start, addDays(today, 1) < p.endExclusive ? addDays(today, 1) : p.endExclusive, kind)), avg: averageCumulative(prev, days) };
  }, [d, p.start, p.endExclusive, today, kind, startDay, days]);
  const [sel, setSel] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const idx = Math.min(sel ?? todayIdx, todayIdx);
  const W = 320; const H = 150; const L = 6; const R = 266; const T = 10; const B = 126;
  const peak = Math.max(1, ...cur, ...avg);
  const step = (() => { const raw = peak / 3; const mag = 10 ** Math.floor(Math.log10(raw)); const f = [1, 2, 2.5, 5, 10].find((x) => x * mag >= raw) ?? 10; return f * mag; })();
  const top = step * 3;
  const x = (i: number) => L + (days <= 1 ? 0 : (i / (days - 1)) * (R - L));
  const y = (v: number) => B - (v / top) * (B - T);
  const line = (xs: number[]) => xs.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const color = kind === 'EXPENSE' ? 'var(--accent)' : 'var(--success-bar)';
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = ref.current?.getBoundingClientRect(); if (!r) return;
    const vx = ((e.clientX - r.left) / r.width) * W;
    setSel(Math.max(0, Math.min(todayIdx, Math.round(((vx - L) / (R - L)) * (days - 1)))));
  };
  const curV = cur[idx] ?? 0; const avgV = avg[idx] ?? 0;
  const date = addDays(p.start, idx);
  return (
    <div>
      <div className="t-small" style={{ background: 'var(--hairline)', borderRadius: 12, padding: '6px 10px' }} aria-live="polite">
        <span className="c-sec">{dmy(date)}/{date.slice(0, 4)}: </span><b><Money amount={curV} /></b>
        <div className="t-cap c-sec">Trung bình 3 kỳ trước: <b><Money amount={avgV} /></b></div>
      </div>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Đường ${kind === 'EXPENSE' ? 'chi' : 'thu'} lũy kế trong kỳ so với trung bình 3 kỳ trước`} style={{ touchAction: 'pan-y', display: 'block', marginTop: 6 }} onPointerDown={pick} onPointerMove={(e) => { if (e.buttons || e.pointerType === 'touch') pick(e); }}>
        {[1, 2, 3].map((k) => <g key={k}><line x1={L} x2={R} y1={y(step * k)} y2={y(step * k)} stroke="var(--hairline)" strokeDasharray="3 4" />{!privacy && <text x={R + 6} y={y(step * k) + 4} fontSize="11" fill="var(--text-muted)">{short(step * k)}</text>}</g>)}
        <line x1={L} x2={R} y1={B} y2={B} stroke="var(--hairline)" />
        {avg.length > 0 && <path d={line(avg)} fill="none" stroke="var(--text-muted)" strokeOpacity=".55" strokeWidth="2" strokeLinejoin="round" />}
        {cur.length > 1 && <path d={`${line(cur)} L${x(cur.length - 1).toFixed(1)} ${B} L${x(0).toFixed(1)} ${B} Z`} fill={color} fillOpacity=".12" />}
        {cur.length > 0 && <path d={line(cur)} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
        <line x1={x(idx)} x2={x(idx)} y1={T} y2={B} stroke="var(--text-primary)" strokeOpacity=".5" />
        <circle cx={x(idx)} cy={y(curV)} r="5" fill="var(--btn-fg)" stroke={color} strokeWidth="3" />
        <text x={L} y={H - 6} fontSize="11" fill="var(--text-muted)">{dmy(p.start)}</text>
        <text x={R} y={H - 6} fontSize="11" fill="var(--text-muted)" textAnchor="end">{dmy(addDays(p.endExclusive, -1))}</text>
      </svg>
      <div className="flex gap-4 t-cap c-sec" style={{ marginTop: 2 }}>
        <span><i style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 5, background: color, marginRight: 6 }} />Tháng này</span>
        <span><i style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 5, background: 'var(--text-muted)', opacity: 0.55, marginRight: 6 }} />Trung bình 3 tháng trước</span>
      </div>
    </div>
  );
}

function MonthReport({ onCompare }: { onCompare: () => void }) {
  const { core } = useApp();
  const d = core.data;
  const today = store.today();
  const startDay = d.config.monthStartDay;
  const p = getPeriod(today, startDay);
  const [kind, setKind] = useState<CumKind>('EXPENSE');
  const [slide, setSlide] = useState(0);
  const rep = useMemo(() => getRangeReport(d, p.start, p.endExclusive), [d, p.start, p.endExclusive]);
  const avgExpense = useMemo(() => {
    const first = d.transactions.filter((t) => !t.isDeleted).reduce<string>((m, t) => (t.date < m ? t.date : m), '9999-12-31');
    const v: number[] = []; let a = today;
    for (let i = 0; i < 3; i++) { a = shift('MONTH', a, -1, startDay); const q = getPeriod(a, startDay); if (q.endExclusive > first) v.push(getRangeReport(d, q.start, q.endExclusive).netExpense); }
    return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : 0;
  }, [d, today, startDay]);
  const diffPct = avgExpense > 0 ? Math.round(((rep.netExpense - avgExpense) / avgExpense) * 100) : null;
  const bars = useMemo(() => {
    const list: string[] = []; let a = today;
    for (let i = 0; i < 6; i++) { list.unshift(a); a = shift('MONTH', a, -1, startDay); }
    return list.map((x) => { const q = getPeriod(x, startDay); const r = getRangeReport(d, q.start, q.endExclusive); return { name: q.key.slice(5), Thu: r.income, Chi: r.netExpense }; });
  }, [d, today, startDay]);
  return (
    <>
      <SecHead title="Báo cáo tháng này" action="Xem báo cáo" onAction={onCompare} />
      <section className="mlc pd" aria-label="Báo cáo tháng này">
        {slide === 0 ? (
          <>
            <div className="utabs" role="tablist" aria-label="Chi hoặc thu">
              <button role="tab" aria-selected={kind === 'EXPENSE'} onClick={() => setKind('EXPENSE')}><div className="t-small">Tổng đã chi</div><div className="t-money-md" style={{ fontSize: 18 }}><Money amount={rep.netExpense} /></div></button>
              <button role="tab" aria-selected={kind === 'INCOME'} onClick={() => setKind('INCOME')}><div className="t-small">Tổng thu</div><div className="t-money-md c-success" style={{ fontSize: 18 }}><Money amount={rep.income} /></div></button>
            </div>
            <div style={{ marginTop: 10 }}><CumChart kind={kind} p={p} today={today} /></div>
            {kind === 'EXPENSE' && diffPct !== null && <div className="t-cap c-sec" style={{ marginTop: 6 }}>So với trung bình 3 kỳ trước ({formatVndShort(avgExpense)}): chi {diffPct >= 0 ? 'cao hơn' : 'thấp hơn'} {Math.abs(diffPct)}%.</div>}
          </>
        ) : (
          <>
            <h3 className="t-h3 m-0 mb-2">Thu và chi 6 kỳ gần nhất</h3>
            <div style={{ height: 170 }} role="img" aria-label="Biểu đồ cột thu và chi theo kỳ">
              <ResponsiveContainer>
                <BarChart data={bars} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
                  <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: 'var(--text-muted)', fontSize: 12 }} />
                  <Tooltip cursor={false} formatter={(v) => formatVndShort(Number(v))} contentStyle={{ borderRadius: 12, border: '1px solid var(--border)', background: 'var(--glass-solid)', color: 'var(--text-primary)' }} />
                  <Bar dataKey="Thu" fill="var(--success-bar)" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="Chi" fill="var(--text-primary)" fillOpacity={0.7} radius={[6, 6, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="flex gap-4 t-cap c-sec mt-1"><span><i style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: 'var(--success-bar)', marginRight: 6 }} />Thu</span><span><i style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: 'var(--text-primary)', opacity: 0.7, marginRight: 6 }} />Chi</span></div>
          </>)}
        <div className="flex items-center justify-between" style={{ marginTop: 8 }}>
          <button className="ibtn" style={{ width: 36, height: 36, boxShadow: 'none' }} aria-label="Báo cáo trước" onClick={() => setSlide(slide === 0 ? 1 : 0)}><ChevronLeft size={18} strokeWidth={2} /></button>
          <div className="text-center"><div className="t-small" style={{ fontWeight: 700, color: 'var(--accent-text)' }}>{slide === 0 ? 'Báo cáo xu hướng' : 'Báo cáo tháng này'}</div><div className="flex gap-2 justify-center" style={{ marginTop: 4 }} aria-hidden="true">{[0, 1].map((i) => <span key={i} style={{ width: 7, height: 7, borderRadius: 4, background: slide === i ? 'var(--text-primary)' : 'var(--track)' }} />)}</div></div>
          <button className="ibtn" style={{ width: 36, height: 36, boxShadow: 'none' }} aria-label="Báo cáo sau" onClick={() => setSlide(slide === 0 ? 1 : 0)}><ChevronRight size={18} strokeWidth={2} /></button>
        </div>
      </section>
    </>
  );
}

function TopSpending({ onMore }: { onMore: () => void }) {
  const { core } = useApp();
  const today = store.today();
  const startDay = core.data.config.monthStartDay;
  const [scope, setScope] = useState<'WEEK' | 'MONTH'>('MONTH');
  const r = rangeOf(scope, today, startDay);
  const top = useMemo(() => topExpenseCategories(core.data, r.from, r.to, 3), [core.data, r.from, r.to]);
  return (
    <>
      <SecHead title="Chi tiêu nhiều nhất" action="Xem chi tiết" onAction={onMore} />
      <section className="mlc pd flex flex-col gap-2" aria-label="Chi tiêu nhiều nhất">
        <div className="seg-sm" role="tablist" aria-label="Tuần hoặc tháng">
          <button role="tab" aria-selected={scope === 'WEEK'} onClick={() => setScope('WEEK')}>Tuần</button>
          <button role="tab" aria-selected={scope === 'MONTH'} onClick={() => setScope('MONTH')}>Tháng</button>
        </div>
        {top.items.length === 0 ? <p className="t-small c-sec m-0 py-2">Chưa có khoản chi trong {scope === 'WEEK' ? 'tuần' : 'kỳ'} này.</p> : (
          <div className="hairline">{top.items.map((x) => (
            <div key={x.name} className="row" style={{ minHeight: 56 }}>
              <div className="ico"><CatIcon category={x.name} type="EXPENSE" /></div>
              <div className="flex-1 min-w-0"><div className="truncate" style={{ fontWeight: 600 }}>{x.name}</div><div className="t-cap c-muted"><Money amount={x.amount} /></div></div>
              <span className="t-small" style={{ fontWeight: 700, color: 'var(--accent-text)' }}>{x.pct}%</span>
            </div>))}</div>)}
      </section>
    </>
  );
}

function Recent({ onEdit, goLedger }: { onEdit: (t: Transaction) => void; goLedger: () => void }) {
  const { core } = useApp();
  const wallets = useMemo(() => indexById(core.data.wallets), [core.data.wallets]);
  const txs = useMemo(() => live(core.data.transactions).filter((t) => t.source !== 'ADJUSTMENT').sort((a, b) => (a.date === b.date ? (a.createdAt < b.createdAt ? 1 : -1) : a.date < b.date ? 1 : -1)).slice(0, 4), [core.data.transactions]);
  return (
    <>
      <SecHead title="Giao dịch gần đây" action="Xem tất cả" onAction={goLedger} />
      <section className="mlc" aria-label="Giao dịch gần đây">
        {txs.length === 0 ? <p className="t-small c-sec" style={{ padding: '12px 0' }}>Chạm nút + để ghi giao dịch đầu tiên.</p> : (
          <div className="hairline">{txs.map((t) => (
            <button key={t.id} className="row" style={{ minHeight: 60 }} onClick={() => onEdit(t)} aria-label={`${t.category}, sửa giao dịch`}>
              <div className="ico"><CatIcon category={t.category} type={t.type} /></div>
              <div className="flex-1 min-w-0"><div className="truncate" style={{ fontWeight: 600 }}>{t.category}</div><div className="t-cap c-muted truncate">{dateLong(t.date)} · {wallets.get(t.walletId)?.name}</div></div>
              <Money amount={t.amount} sign={t.type === 'INCOME' ? 'income' : t.type === 'EXPENSE' ? 'expense' : 'none'} className={`t-small ${t.type === 'TRANSFER' || t.type === 'ADVANCE' ? 'c-sec' : ''}`} />
            </button>))}</div>)}
      </section>
    </>
  );
}

export function Overview({ goto, onEdit, goLedger, onCompare }: { goto: (t: 'wallets' | 'cfo' | 'settings' | 'recurring') => void; onEdit: (t: Transaction) => void; goLedger: (walletId?: string, search?: boolean) => void; onCompare: () => void }) {
  const { core } = useApp();
  const sum = useSummary();
  const { privacy, togglePrivacy } = useUi();
  const notices = useNotices(goto);
  const [bell, setBell] = useState(false);
  const alerting = notices.filter((n) => n.tone !== 'ok');
  const failed = core.data.transactions.some((t) => t.syncStatus === 'FAILED' && !t.isDeleted);
  return (
    <div className="flex flex-col gap-3 fade-in">
      <header className="flex items-start justify-between gap-3" style={{ padding: '4px 4px 0' }}>
        <div className="min-w-0">
          <div className="money" style={{ fontSize: 34, lineHeight: '40px', fontWeight: 700, letterSpacing: '-.02em' }}><Money amount={sum.netWorth} /></div>
          <div className="t-small c-sec flex items-center gap-1">Tài sản ròng cá nhân
            <button className="bg-transparent border-0 p-1 c-sec inline-flex" onClick={togglePrivacy} aria-label={privacy ? 'Hiện số tiền' : 'Ẩn số tiền'} aria-pressed={privacy}>{privacy ? <EyeOff size={18} strokeWidth={1.75} /> : <Eye size={18} strokeWidth={1.75} />}</button>
          </div>
        </div>
        <div className="flex gap-2">
          <button className="ibtn" aria-label="Tìm giao dịch" onClick={() => goLedger('', true)}><Search size={20} strokeWidth={1.75} /></button>
          <button className="ibtn" aria-label={`Thông báo${alerting.length ? `, ${alerting.length} mục cần chú ý` : ''}`} onClick={() => setBell(true)}><Bell size={20} strokeWidth={1.75} />{alerting.length > 0 && <span className="badge">{alerting.length}</span>}</button>
        </div>
      </header>
      {core.data.wallets.length === 0 && <Banner tone="info" title="Bắt đầu: thêm ví và số dư mở đầu" text="Số tiền thật bạn tự nhập trong app, không gõ qua chat." action={<button className="btn btn-sm" onClick={() => goto('wallets')}>Thiết lập</button>} />}
      {failed && <Banner tone="red" title="Có giao dịch đồng bộ lỗi" text="Mở chuông để xem chi tiết." action={<button className="btn btn-sm" onClick={() => setBell(true)}>Xem</button>} />}
      <BillBanner open={() => goto('recurring')} />
      <Wallets onPick={(id) => goLedger(id)} onManage={() => goto('wallets')} />
      <CfoCard goSetup={() => goto('cfo')} />
      <MonthReport onCompare={onCompare} />
      <TopSpending onMore={onCompare} />
      <Recent onEdit={onEdit} goLedger={() => goLedger()} />
      {bell && <BellSheet notices={notices} onClose={() => setBell(false)} />}
    </div>
  );
}
