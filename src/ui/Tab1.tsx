// Tab 1: Sổ Thu Chi & Ví Tiền. Header tài sản + quỹ vốn, ví, báo cáo (Ngày/Tháng/Năm), biểu đồ, danh sách theo ngày.
import { useMemo, useState } from 'react';
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { BarChart3, ChevronDown, ChevronLeft, ChevronRight, Eye, EyeOff, Plus, Search, WalletCards } from 'lucide-react';
import type { Transaction } from '../types/finance';
import { addDays, getPeriod, makeYmd, parseYmd } from '../utils/dateUtils';
import { getRangeReport, isPersonalWallet, isRefund, live, indexById } from '../utils/accountingEngine';
import { listPeriods } from '../utils/compare';
import { formatVndShort } from '../utils/moneyParser';
import { needsBackupBanner } from '../app/backup';
import { isConfigured } from '../app/api';
import { cloudProtected, computeSaveState, saveLabel, saveTone } from '../app/saveStatus';
import { pendingCount } from '../app/mutations';
import { store, useApp, useSummary, useUi } from './ctx';
import { Banner, Empty, Money, Seg } from './kit';
import { CatIcon } from './icons';
import { EntrySheet } from './EntrySheet';
import { Compare } from './Compare';

type Scope = 'DAY' | 'MONTH' | 'YEAR';
const PALETTE = ['#B5573F', '#6F8F7A', '#C9A24D', '#7C93A8', '#9C7B8E', '#A8A29A', '#D2A898'];
const LEVEL_LABEL = { L0: 'Đúng nhịp', L1: 'Chậm nhẹ', L2: 'Chậm', L3: 'Lệch nặng' } as const;
const dmy = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const dow = (s: string) => { const { y, m, d } = parseYmd(s); return DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]!; };

function Arc({ pct }: { pct: number }) {
  // cung 240°, bắt đầu 150° kết thúc 390° (đáy mở)
  const r = 52; const cx = 64; const cy = 64;
  const pt = (deg: number) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)] as const;
  const arc = (from: number, to: number) => { const [x1, y1] = pt(from); const [x2, y2] = pt(to); return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`; };
  const end = 150 + 240 * Math.min(1, Math.max(0, pct));
  const [kx, ky] = pt(end);
  return (
    <svg width="128" height="112" viewBox="0 0 128 112" aria-hidden="true">
      <path d={arc(150, 390)} fill="none" stroke="var(--track)" strokeWidth="10" strokeLinecap="round" />
      {pct > 0 && <path d={arc(150, end)} fill="none" stroke="var(--accent)" strokeWidth="10" strokeLinecap="round" />}
      <circle cx={kx} cy={ky} r="6" fill="var(--btn-fg)" stroke="var(--accent)" strokeWidth="3" />
    </svg>
  );
}

function SaveStatus({ goSettings }: { goSettings: () => void }) {
  const { core, settings, syncStatus } = useApp();
  const st = computeSaveState({ configured: isConfigured(settings), syncStatus, pending: pendingCount(core.meta), lastSyncAt: core.meta.lastSyncAt });
  const tone = saveTone(st);
  const color = tone === 'ok' ? 'var(--success-bar)' : tone === 'warn' ? 'var(--warning, #C9A24D)' : 'var(--danger, #B5573F)';
  const content = (<><span aria-hidden="true" style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 999, background: color, flex: 'none' }} /><span>{saveLabel(st)}</span></>);
  if (st.kind === 'NOT_CONNECTED') return <button className="t-cap c-sec flex items-center gap-2 px-2 bg-transparent border-0 text-left" onClick={goSettings} role="status">{content}<span className="c-muted">· Kết nối</span></button>;
  return <div className="t-cap c-sec flex items-center gap-2 px-2" role="status" aria-live="polite">{content}</div>;
}

function Header() {
  const sum = useSummary();
  const { core } = useApp();
  const { privacy, togglePrivacy } = useUi();
  const biz = core.data.funds.find((f) => f.id === 'fund_biz_capital');
  const bal = sum.funds.fund_biz_capital;
  const goal = biz?.goalAmount ?? 0;
  const pct = goal > 0 ? bal / goal : 0;
  const bizWalletsTotal = sum.wallets.filter((w) => w.type === 'BUSINESS').reduce((s, w) => s + w.balance, 0);
  const tr = sum.trajectory;
  return (
    <section className="hero glass-2 flex flex-col gap-4" aria-label="Tài sản">
      <div className="flex items-start justify-between">
        <div>
          <div className="t-meta c-muted">Tài sản ròng cá nhân</div>
          <div className="t-display money mt-1"><Money amount={sum.netWorth} /></div>
        </div>
        <button className="btn btn-glass btn-icon" onClick={togglePrivacy} aria-label={privacy ? 'Hiện số tiền' : 'Ẩn số tiền'} aria-pressed={privacy}>{privacy ? <EyeOff size={20} strokeWidth={1.75} /> : <Eye size={20} strokeWidth={1.75} />}</button>
      </div>
      <div className="flex flex-wrap gap-2">
        {sum.receivableTotal > 0 && <span className="chip-status chip-neutral" style={{ borderRadius: 999 }}>Phải thu <Money amount={sum.receivableTotal} /></span>}
        {bizWalletsTotal !== 0 && <span className="chip-status chip-neutral" style={{ borderRadius: 999 }}>Ví kinh doanh <Money amount={bizWalletsTotal} /> (không tính)</span>}
        <span className={`chip-status ${sum.unallocated.red ? 'chip-red' : 'chip-neutral'}`} style={{ borderRadius: 999 }}>Chưa phân bổ <Money amount={sum.unallocated.amount} />{sum.unallocated.red ? ' · âm' : ''}</span>
      </div>
      <div className="flex items-center gap-3" style={{ borderTop: '1px solid var(--hairline)', paddingTop: 16 }}>
        <div style={{ position: 'relative', width: 128, height: 112, flex: 'none' }}>
          <Arc pct={privacy ? 0 : pct} />
          <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', paddingTop: 8 }} className="text-center">
            <div><div className="t-money-md money">{privacy ? '•••' : `${Math.floor(pct * 100)}%`}</div><div className="t-cap c-muted">Quỹ vốn</div></div>
          </div>
        </div>
        <div className="flex flex-col gap-1 min-w-0">
          <div className="t-small"><Money amount={bal} short /> / {goal > 0 ? <Money amount={goal} short /> : 'chưa đặt mục tiêu'}</div>
          {tr && <>
            <span className={`chip-status ${tr.level === 'L0' ? 'chip-ok' : tr.level === 'L1' ? 'chip-warn' : 'chip-red'}`} style={{ borderRadius: 999, alignSelf: 'flex-start' }}>{tr.level} · {LEVEL_LABEL[tr.level]}</span>
            <div className="t-cap c-sec">{tr.eta.kind === 'DATE' ? `Dự kiến đạt ${dmy(tr.eta.date)}/${tr.eta.date.slice(0, 4)}` : tr.eta.kind === 'DONE' ? 'Đã đủ vốn' : 'Chưa có ngày dự kiến'}</div>
          </>}
          {!tr && <div className="t-cap c-sec">Đặt mục tiêu và mức góp ở Thiết lập để có ngày dự kiến.</div>}
        </div>
      </div>
    </section>
  );
}

function Wallets() {
  const sum = useSummary();
  const [open, setOpen] = useState(true);
  return (
    <section className="card glass-1" aria-label="Ví">
      <button className="flex items-center justify-between w-full bg-transparent border-0 p-0" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="t-h3 flex items-center gap-2"><WalletCards size={20} strokeWidth={1.75} /> Ví tiền</span>
        <ChevronDown size={20} strokeWidth={1.75} style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform .2s' }} />
      </button>
      {open && (sum.wallets.length === 0
        ? <p className="t-small c-sec">Chưa có ví. Vào Thiết lập để thêm ví và số dư mở đầu.</p>
        : <div className="hairline mt-2">{sum.wallets.map((w) => (
            <div key={w.id} className="flex items-center justify-between py-3">
              <div><div style={{ fontWeight: 600 }}>{w.name}</div><div className="t-cap c-muted">{w.type === 'BUSINESS' ? 'Kinh doanh · không tính vào tài sản' : w.type === 'CREDIT_CARD' ? 'Thẻ tín dụng' : w.type === 'SAVINGS' ? 'Tiết kiệm' : w.type === 'BANK' ? 'Ngân hàng' : 'Tiền mặt'}</div></div>
              <Money amount={w.balance} className="t-money-md" />
            </div>))}</div>)}
    </section>
  );
}

function rangeOf(scope: Scope, anchor: string, startDay: number): { from: string; to: string; label: string } {
  if (scope === 'DAY') return { from: anchor, to: addDays(anchor, 1), label: `${dow(anchor)}, ${dmy(anchor)}/${anchor.slice(0, 4)}` };
  if (scope === 'MONTH') { const p = getPeriod(anchor, startDay); return { from: p.start, to: p.endExclusive, label: `Kỳ ${p.key.slice(5)}/${p.key.slice(0, 4)}` }; }
  const y = parseYmd(anchor).y;
  return { from: makeYmd(y, 1, 1), to: makeYmd(y + 1, 1, 1), label: `Năm ${y}` };
}
function shift(scope: Scope, anchor: string, dir: 1 | -1, startDay: number): string {
  if (scope === 'DAY') return addDays(anchor, dir);
  if (scope === 'MONTH') { const p = getPeriod(anchor, startDay); return dir === 1 ? p.endExclusive : addDays(p.start, -1); }
  return makeYmd(parseYmd(anchor).y + dir, 6, 15);
}

function Reports({ onEdit, onCompare }: { onEdit: (t: Transaction) => void; onCompare: () => void }) {
  const { core } = useApp();
  const d = core.data;
  const today = store.today();
  const startDay = d.config.monthStartDay;
  const [scope, setScope] = useState<Scope>('MONTH');
  const [anchor, setAnchor] = useState(today);
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(60);
  const [pieBy, setPieBy] = useState<'CAT' | 'JAR'>('CAT');
  const [walletId, setWalletId] = useState('');
  const [cat, setCat] = useState('');
  const r = rangeOf(scope, anchor, startDay);
  const atEnd = r.to > today;

  const wallets = useMemo(() => indexById(d.wallets), [d.wallets]);
  const rep = useMemo(() => {
    if (!walletId) return getRangeReport(d, r.from, r.to);
    // một ví: Thu/Chi của riêng ví đó (kể cả ví kinh doanh), loại chuyển ví và điều chỉnh
    let income = 0; let refunds = 0; let gross = 0; let adj = 0;
    for (const t of live(d.transactions)) {
      if (t.walletId !== walletId || t.date < r.from || t.date >= r.to) continue;
      if (t.source === 'ADJUSTMENT') { adj += t.type === 'INCOME' ? t.amount : t.type === 'EXPENSE' ? -t.amount : 0; continue; }
      if (t.type === 'INCOME') { if (isRefund(t)) refunds += t.amount; else income += t.amount; } else if (t.type === 'EXPENSE') gross += t.amount;
    }
    return { income, refunds, expenseGross: gross, netExpense: gross - refunds, adjustmentsNet: adj };
  }, [d, r.from, r.to, walletId]);
  const strip = useMemo(() => listPeriods(d, today, 12), [d, today]);

  const pie = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of live(d.transactions)) {
      if (t.type !== 'EXPENSE' || t.source === 'ADJUSTMENT' || t.date < r.from || t.date >= r.to) continue;
      if (walletId ? t.walletId !== walletId : !isPersonalWallet(wallets.get(t.walletId))) continue;
      const k = pieBy === 'CAT' ? t.category : t.jarId === 'jar_fixed' ? 'Hũ cố định' : t.jarId === 'jar_guilt' ? 'Hũ hưởng thụ' : t.fundId === 'fund_travel' ? 'Quỹ du lịch' : 'Khác';
      m.set(k, (m.get(k) ?? 0) + t.amount);
    }
    const arr = [...m].sort((a, b) => b[1] - a[1]);
    const top = arr.slice(0, 6).map(([name, value]) => ({ name, value }));
    const rest = arr.slice(6).reduce((s, [, v]) => s + v, 0);
    return rest > 0 ? [...top, { name: 'Khác', value: rest }] : top;
  }, [d.transactions, wallets, r.from, r.to, pieBy, walletId]);

  const bars = useMemo(() => {
    const out: Array<{ name: string; Thu: number; Chi: number }> = [];
    if (scope === 'DAY') for (let i = 6; i >= 0; i--) { const a = addDays(anchor, -i); const x = getRangeReport(d, a, addDays(a, 1)); out.push({ name: dow(a), Thu: x.income, Chi: x.netExpense }); }
    else if (scope === 'MONTH') { let a = anchor; const list: string[] = []; for (let i = 0; i < 6; i++) { list.unshift(a); a = shift('MONTH', a, -1, startDay); } for (const x of list) { const p = getPeriod(x, startDay); const rp = getRangeReport(d, p.start, p.endExclusive); out.push({ name: p.key.slice(5), Thu: rp.income, Chi: rp.netExpense }); } }
    else { const y = parseYmd(anchor).y; for (let m = 1; m <= 12; m++) { const rp = getRangeReport(d, makeYmd(y, m, 1), m === 12 ? makeYmd(y + 1, 1, 1) : makeYmd(y, m + 1, 1)); out.push({ name: String(m), Thu: rp.income, Chi: rp.netExpense }); } }
    return out;
  }, [d, scope, anchor, startDay]);

  const txs = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return live(d.transactions).filter((t) => t.date >= r.from && t.date < r.to && (!walletId || t.walletId === walletId || t.toWalletId === walletId) && (!cat || t.category === cat) && (!needle || t.category.toLowerCase().includes(needle) || t.note.toLowerCase().includes(needle)))
      .sort((a, b) => (a.date === b.date ? (a.createdAt < b.createdAt ? 1 : -1) : a.date < b.date ? 1 : -1));
  }, [d.transactions, r.from, r.to, q, walletId, cat]);
  const shown = txs.slice(0, limit);
  const groups = useMemo(() => {
    const g: Array<{ date: string; items: Transaction[] }> = [];
    for (const t of shown) { const last = g[g.length - 1]; if (last && last.date === t.date) last.items.push(t); else g.push({ date: t.date, items: [t] }); }
    return g;
  }, [shown]);
  const jarName = (t: Transaction) => (t.jarId === 'jar_fixed' ? 'Cố định' : t.jarId === 'jar_guilt' ? 'Hưởng thụ' : t.fundId === 'fund_travel' ? 'Quỹ du lịch' : '');

  return (
    <section className="flex flex-col gap-3" aria-label="Báo cáo">
      <Seg label="Khoảng thời gian" value={scope} onChange={(s) => { setScope(s); setAnchor(today); setLimit(60); setCat(''); }} options={[['DAY', 'Ngày'], ['MONTH', 'Tháng'], ['YEAR', 'Năm']]} />
      <div className="scroll-x" role="group" aria-label="Lọc theo ví">
        <button className="chip" aria-pressed={walletId === ''} onClick={() => { setWalletId(''); setCat(''); }}>Tất cả ví</button>
        {d.wallets.filter((w) => !w.isDeleted && !w.isArchived).map((w) => <button key={w.id} className="chip" aria-pressed={walletId === w.id} onClick={() => { setWalletId(w.id); setCat(''); }}>{w.name}</button>)}
      </div>
      {scope === 'MONTH' && strip.length > 1 && (
        <div className="scroll-x" role="group" aria-label="Chọn kỳ">
          {[...strip].reverse().map((p) => <button key={p.key} className="chip" aria-pressed={r.from === p.start} onClick={() => { setAnchor(p.start); setCat(''); }}>{p.key.slice(5)}/{p.key.slice(2, 4)}</button>)}
        </div>)}
      <div className="flex items-center justify-between">
        <button className="btn btn-glass btn-icon" aria-label="Kỳ trước" onClick={() => setAnchor(shift(scope, anchor, -1, startDay))}><ChevronLeft size={20} strokeWidth={1.75} /></button>
        <div className="t-h3">{r.label}</div>
        <button className="btn btn-glass btn-icon" aria-label="Kỳ sau" disabled={atEnd} onClick={() => setAnchor(shift(scope, anchor, 1, startDay))}><ChevronRight size={20} strokeWidth={1.75} /></button>
      </div>
      <button className="btn btn-glass self-start" onClick={onCompare}><BarChart3 size={18} strokeWidth={1.75} />So sánh các tháng</button>
      <div className="grid grid-cols-2 gap-3">
        <div className="card-sm glass-1"><div className="t-meta c-muted">Thu</div><div className="t-money-md mt-1"><Money amount={rep.income} sign="income" /></div></div>
        <div className="card-sm glass-1"><div className="t-meta c-muted">Chi (ròng)</div><div className="t-money-md mt-1"><Money amount={rep.netExpense} sign="expense" /></div></div>
      </div>
      {rep.adjustmentsNet !== 0 && <div className="t-cap c-muted">Điều chỉnh số dư (không tính thu/chi): <Money amount={rep.adjustmentsNet} /></div>}

      <div className="card glass-1">
        <div className="flex items-center justify-between mb-2"><div className="t-h3">Cơ cấu chi</div>
          <div style={{ width: 160 }}><Seg label="Theo" value={pieBy} onChange={setPieBy} options={[['CAT', 'Danh mục'], ['JAR', 'Hũ']]} /></div></div>
        {pie.length === 0 ? <p className="t-small c-sec">Chưa có khoản chi trong khoảng này.</p> : (
          <div className="flex items-center gap-3">
            <div style={{ width: 130, height: 130, flex: 'none' }} role="img" aria-label={`Biểu đồ tròn cơ cấu chi: ${pie.map((p) => p.name).join(', ')}`}>
              <ResponsiveContainer><PieChart><Pie data={pie} dataKey="value" innerRadius={38} outerRadius={62} paddingAngle={2} stroke="none" isAnimationActive={false}>{pie.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}</Pie></PieChart></ResponsiveContainer>
            </div>
            <ul className="list-none m-0 p-0 flex-1 min-w-0 flex flex-col gap-1">{pie.map((p, i) => (
              <li key={p.name}><button className="flex items-center gap-2 t-small w-full bg-transparent border-0 p-0 text-left" style={{ minHeight: 28 }} disabled={pieBy !== 'CAT' || p.name === 'Khác'} aria-pressed={cat === p.name} onClick={() => setCat(cat === p.name ? '' : p.name)}><span style={{ width: 10, height: 10, borderRadius: 3, background: PALETTE[i % PALETTE.length], flex: 'none' }} /><span className="flex-1 truncate" style={{ fontWeight: cat === p.name ? 700 : 500 }}>{p.name}</span><Money amount={p.value} short /></button></li>))}</ul>
          </div>)}
      </div>
      <div className="card glass-1">
        <div className="t-h3 mb-2">Thu và chi</div>
        <div style={{ height: 150 }} role="img" aria-label="Biểu đồ cột thu và chi theo kỳ">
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
      </div>

      <div className="field"><label htmlFor="q" className="sr">Tìm theo danh mục hoặc ghi chú</label>
        <div style={{ position: 'relative' }}><Search size={18} strokeWidth={1.75} style={{ position: 'absolute', left: 16, top: 17 }} aria-hidden="true" /><input id="q" className="input" style={{ paddingLeft: 44 }} placeholder="Tìm danh mục hoặc ghi chú" value={q} onChange={(e) => setQ(e.target.value)} /></div></div>

      {cat && <div className="flex items-center gap-2"><span className="t-small c-sec">Đang lọc danh mục:</span><button className="chip on" onClick={() => setCat('')}>{cat} ✕</button></div>}
      {groups.length === 0 ? <div className="card glass-1"><Empty icon={<Plus size={24} strokeWidth={1.75} />} title="Chưa có giao dịch" hint="Chạm nút + để ghi giao dịch đầu tiên." /></div> : (
        <div className="card glass-1" style={{ padding: '8px 16px' }}>
          {groups.map((g) => {
            const dayExpense = g.items.filter((t) => t.type === 'EXPENSE' && t.source !== 'ADJUSTMENT' && isPersonalWallet(wallets.get(t.walletId))).reduce((s, t) => s + t.amount, 0);
            return (
              <div key={g.date}>
                <div className="flex items-center justify-between pt-3 pb-1"><span className="t-cap c-muted" style={{ fontWeight: 600 }}>{dow(g.date)}, {dmy(g.date)}</span>{dayExpense > 0 && <span className="t-cap c-muted"><Money amount={dayExpense} sign="expense" /></span>}</div>
                <div className="hairline">
                  {g.items.map((t) => (
                    <button key={t.id} className="row" onClick={() => onEdit(t)} aria-label={`${t.category}, sửa giao dịch`}>
                      <div className="ico"><CatIcon category={t.category} type={t.type} /></div>
                      <div className="flex-1 min-w-0">
                        <div className="truncate" style={{ fontWeight: 600 }}>{t.category}{t.syncStatus === 'PENDING' && <span className="dot-pending ml-2" role="img" aria-label="Chờ đồng bộ" />}{t.syncStatus === 'FAILED' && <span className="dot-failed ml-2" role="img" aria-label="Đồng bộ lỗi" />}</div>
                        <div className="t-cap c-muted truncate">{[wallets.get(t.walletId)?.name, t.toWalletId ? `→ ${wallets.get(t.toWalletId)?.name}` : '', jarName(t), t.note].filter(Boolean).join(' · ')}</div>
                      </div>
                      <Money amount={t.amount} sign={t.type === 'INCOME' ? 'income' : t.type === 'EXPENSE' ? 'expense' : 'none'} className={t.type === 'TRANSFER' || t.type === 'ADVANCE' ? 'c-sec' : ''} />
                    </button>))}
                </div>
              </div>);
          })}
          {txs.length > limit && <button className="btn btn-glass w-full my-3" onClick={() => setLimit(limit + 60)}>Xem thêm ({txs.length - limit})</button>}
        </div>)}
    </section>
  );
}

export function Tab1({ goto }: { goto: (t: 'setup' | 'settings') => void }) {
  const { core, settings, syncStatus } = useApp();
  const [sheet, setSheet] = useState<{ editing?: Transaction } | null>(null);
  const [view, setView] = useState<'main' | 'compare'>('main');
  const today = store.today();
  const lastTx = live(core.data.transactions).map((t) => t.date).sort().pop();
  const idle = lastTx !== undefined && lastTx <= addDays(today, -2);
  const cloudOk = cloudProtected(computeSaveState({ configured: isConfigured(settings), syncStatus, pending: pendingCount(core.meta), lastSyncAt: core.meta.lastSyncAt }), today);
  const failed = core.data.transactions.filter((t) => t.syncStatus === 'FAILED' && !t.isDeleted).length;
  const dowToday = new Date(`${today}T12:00:00Z`).getUTCDay();
  if (view === 'compare') return <Compare onBack={() => setView('main')} />;
  return (
    <div className="flex flex-col gap-3 fade-in">
      <Header />
      <SaveStatus goSettings={() => goto('settings')} />
      {core.data.wallets.length === 0 && <Banner tone="info" title="Bắt đầu: thêm ví và số dư mở đầu" text="Số tiền thật bạn tự nhập trong app, không gõ qua chat." action={<button className="btn btn-sm" onClick={() => goto('setup')}>Thiết lập</button>} />}
      {needsBackupBanner(dowToday, today, settings.lastBackupAt, cloudOk) && <Banner tone="warn" title="Hôm nay Chủ nhật: xuất backup" text="Lưu tệp vào thư mục riêng trong Google Drive cá nhân." action={<button className="btn btn-sm" onClick={() => goto('settings')}>Backup</button>} />}
      {idle && <Banner tone="info" title="2 ngày chưa ghi giao dịch nào" text="Chốt sổ nhanh 1–2 phút để số dư luôn đúng." />}
      {failed > 0 && <Banner tone="red" title={`${failed} giao dịch đồng bộ lỗi`} text="Mở giao dịch có chấm đỏ để sửa rồi lưu lại." />}
      {pendingCount(core.meta) > 0 && <div className="t-cap c-muted px-2"><span className="dot-pending mr-2" />{pendingCount(core.meta)} bản ghi chờ đồng bộ</div>}
      <Wallets />
      <Reports onEdit={(t) => setSheet({ editing: t })} onCompare={() => setView('compare')} />
      <button className="fab" aria-label="Ghi giao dịch mới" onClick={() => setSheet({})}><Plus size={28} strokeWidth={2} /></button>
      {sheet && <EntrySheet editing={sheet.editing} onClose={() => setSheet(null)} />}
    </div>
  );
}

