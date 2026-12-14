// Tab Tổng quan (kiểu Money Lover): tài sản ròng + quỹ vốn CFO, dải thẻ ví, báo cáo tháng này, chi nhiều nhất, giao dịch gần đây.
import { useMemo } from 'react';
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { BarChart3, ChevronRight, Eye, EyeOff } from 'lucide-react';
import type { Transaction } from '../types/finance';
import { addDays, getPeriod } from '../utils/dateUtils';
import { getRangeReport, isPersonalWallet, live, indexById } from '../utils/accountingEngine';
import { formatVndShort } from '../utils/moneyParser';
import { needsBackupBanner } from '../app/backup';
import { isConfigured } from '../app/api';
import { cloudProtected, computeSaveState, saveLabel, saveTone } from '../app/saveStatus';
import { pendingCount } from '../app/mutations';
import { WALLET_TYPE_LABEL } from '../app/model';
import { store, useApp, useSummary, useUi } from './ctx';
import { Banner, Money } from './kit';
import { BillBanner } from './Recurring';
import { CatIcon } from './icons';
import { PALETTE, dmy, dow, shift } from './period';

const LEVEL_LABEL = { L0: 'Đúng nhịp', L1: 'Chậm nhẹ', L2: 'Chậm', L3: 'Lệch nặng' } as const;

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


/** Dải thẻ ví nằm ngang như Money Lover; chạm vào thẻ để xem sổ của ví đó. */
function WalletStrip({ onPick }: { onPick: (walletId: string) => void }) {
  const sum = useSummary();
  if (sum.wallets.length === 0) return null;
  return (
    <section aria-label="Ví">
      <div className="flex items-center justify-between px-2 mb-2"><h2 className="t-h3 m-0">Ví của tôi</h2><span className="t-cap c-muted">{sum.wallets.length} ví</span></div>
      <div className="scroll-x" style={{ gap: 12, paddingBottom: 4 }}>
        {sum.wallets.map((w) => (
          <button key={w.id} className="card-sm glass-1 text-left" style={{ minWidth: 150, flex: 'none' }} onClick={() => onPick(w.id)} aria-label={`Mở sổ của ví ${w.name}`}>
            <div className="t-cap c-muted truncate">{WALLET_TYPE_LABEL[w.type as keyof typeof WALLET_TYPE_LABEL]}{w.type === 'BUSINESS' ? ' · không tính' : ''}</div>
            <div className="truncate mt-1" style={{ fontWeight: 600 }}>{w.name}</div>
            <div className="t-money-md mt-2"><Money amount={w.balance} short /></div>
          </button>))}
      </div>
    </section>
  );
}

/** Báo cáo tháng này: tổng chi, tổng thu, so với trung bình 3 kỳ trước, chi nhiều nhất, thu chi 6 kỳ. */
function MonthReport({ onCompare }: { onCompare: () => void }) {
  const { core } = useApp();
  const d = core.data;
  const today = store.today();
  const startDay = d.config.monthStartDay;
  const wallets = useMemo(() => indexById(d.wallets), [d.wallets]);
  const p = getPeriod(today, startDay);
  const rep = useMemo(() => getRangeReport(d, p.start, p.endExclusive), [d, p.start, p.endExclusive]);
  const prev = useMemo(() => {
    const out: number[] = []; let a = today;
    for (let i = 0; i < 3; i++) { a = shift('MONTH', a, -1, startDay); const q = getPeriod(a, startDay); out.push(getRangeReport(d, q.start, q.endExclusive).netExpense); }
    return out;
  }, [d, today, startDay]);
  const avg = prev.length ? Math.round(prev.reduce((s, v) => s + v, 0) / prev.length) : 0;
  const diffPct = avg > 0 ? Math.round(((rep.netExpense - avg) / avg) * 100) : null;
  const pie = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of live(d.transactions)) {
      if (t.type !== 'EXPENSE' || t.source === 'ADJUSTMENT' || t.excludeFromReport || t.date < p.start || t.date >= p.endExclusive) continue;
      if (!isPersonalWallet(wallets.get(t.walletId))) continue;
      m.set(t.category, (m.get(t.category) ?? 0) + t.amount);
    }
    const arr = [...m].sort((a, b) => b[1] - a[1]);
    const top = arr.slice(0, 5).map(([name, value]) => ({ name, value }));
    const rest = arr.slice(5).reduce((s, [, v]) => s + v, 0);
    return rest > 0 ? [...top, { name: 'Khác', value: rest }] : top;
  }, [d.transactions, wallets, p.start, p.endExclusive]);
  const total = pie.reduce((s, x) => s + x.value, 0);
  const bars = useMemo(() => {
    const list: string[] = []; let a = today;
    for (let i = 0; i < 6; i++) { list.unshift(a); a = shift('MONTH', a, -1, startDay); }
    return list.map((x) => { const q = getPeriod(x, startDay); const r = getRangeReport(d, q.start, q.endExclusive); return { name: q.key.slice(5), Thu: r.income, Chi: r.netExpense }; });
  }, [d, today, startDay]);
  return (
    <>
      <section className="card glass-1 flex flex-col gap-3" aria-label="Báo cáo tháng này">
        <div className="flex items-center justify-between"><h2 className="t-h3 m-0">Báo cáo tháng này</h2><span className="t-cap c-muted">Kỳ {p.key.slice(5)}/{p.key.slice(0, 4)}</span></div>
        <div className="grid grid-cols-2 gap-3">
          <div><div className="t-meta c-muted">Tổng chi</div><div className="t-money-md mt-1"><Money amount={rep.netExpense} sign="expense" /></div></div>
          <div><div className="t-meta c-muted">Tổng thu</div><div className="t-money-md mt-1"><Money amount={rep.income} sign="income" /></div></div>
        </div>
        {diffPct !== null && <div className="t-small c-sec">So với trung bình 3 kỳ trước ({formatVndShort(avg)}): chi {diffPct >= 0 ? 'cao hơn' : 'thấp hơn'} {Math.abs(diffPct)}%.</div>}
        <button className="btn btn-glass self-start" onClick={onCompare}><BarChart3 size={18} strokeWidth={1.75} />So sánh các tháng</button>
      </section>
      <section className="card glass-1" aria-label="Chi tiêu nhiều nhất">
        <h2 className="t-h3 m-0 mb-2">Chi tiêu nhiều nhất</h2>
        {pie.length === 0 ? <p className="t-small c-sec m-0">Chưa có khoản chi trong kỳ này.</p> : (
          <div className="flex items-center gap-3">
            <div style={{ width: 130, height: 130, flex: 'none' }} role="img" aria-label={`Biểu đồ tròn chi nhiều nhất: ${pie.map((x) => x.name).join(', ')}`}>
              <ResponsiveContainer><PieChart><Pie data={pie} dataKey="value" innerRadius={38} outerRadius={62} paddingAngle={2} stroke="none" isAnimationActive={false}>{pie.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}</Pie></PieChart></ResponsiveContainer>
            </div>
            <ul className="list-none m-0 p-0 flex-1 min-w-0 flex flex-col gap-1">{pie.map((x, i) => (
              <li key={x.name} className="flex items-center gap-2 t-small" style={{ minHeight: 28 }}><span style={{ width: 10, height: 10, borderRadius: 3, background: PALETTE[i % PALETTE.length], flex: 'none' }} /><span className="flex-1 truncate">{x.name}</span><span className="c-muted">{total > 0 ? Math.round((x.value / total) * 100) : 0}%</span><Money amount={x.value} short /></li>))}</ul>
          </div>)}
      </section>
      <section className="card glass-1" aria-label="Thu và chi 6 kỳ">
        <h2 className="t-h3 m-0 mb-2">Thu và chi 6 kỳ gần nhất</h2>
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
      </section>
    </>
  );
}

function Recent({ onEdit, goLedger }: { onEdit: (t: Transaction) => void; goLedger: () => void }) {
  const { core } = useApp();
  const wallets = useMemo(() => indexById(core.data.wallets), [core.data.wallets]);
  const txs = useMemo(() => live(core.data.transactions).filter((t) => t.source !== 'ADJUSTMENT').sort((a, b) => (a.date === b.date ? (a.createdAt < b.createdAt ? 1 : -1) : a.date < b.date ? 1 : -1)).slice(0, 6), [core.data.transactions]);
  return (
    <section className="card glass-1" aria-label="Giao dịch gần đây" style={{ padding: '12px 16px' }}>
      <div className="flex items-center justify-between mb-1"><h2 className="t-h3 m-0">Giao dịch gần đây</h2><button className="btn btn-glass btn-sm" onClick={goLedger}>Xem tất cả<ChevronRight size={16} strokeWidth={1.75} /></button></div>
      {txs.length === 0 ? <p className="t-small c-sec">Chạm nút + để ghi giao dịch đầu tiên.</p> : (
        <div className="hairline">{txs.map((t) => (
          <button key={t.id} className="row" onClick={() => onEdit(t)} aria-label={`${t.category}, sửa giao dịch`}>
            <div className="ico"><CatIcon category={t.category} type={t.type} /></div>
            <div className="flex-1 min-w-0"><div className="truncate" style={{ fontWeight: 600 }}>{t.category}</div><div className="t-cap c-muted truncate">{dow(t.date)}, {dmy(t.date)} · {wallets.get(t.walletId)?.name}</div></div>
            <Money amount={t.amount} sign={t.type === 'INCOME' ? 'income' : t.type === 'EXPENSE' ? 'expense' : 'none'} className={t.type === 'TRANSFER' || t.type === 'ADVANCE' ? 'c-sec' : ''} />
          </button>))}</div>)}
    </section>
  );
}

export function Overview({ goto, onEdit, goLedger, onCompare }: { goto: (t: 'setup' | 'settings' | 'recurring') => void; onEdit: (t: Transaction) => void; goLedger: (walletId?: string) => void; onCompare: () => void }) {
  const { core, settings, syncStatus } = useApp();
  const today = store.today();
  const lastTx = live(core.data.transactions).map((t) => t.date).sort().pop();
  const idle = lastTx !== undefined && lastTx <= addDays(today, -2);
  const cloudOk = cloudProtected(computeSaveState({ configured: isConfigured(settings), syncStatus, pending: pendingCount(core.meta), lastSyncAt: core.meta.lastSyncAt }), today);
  const failed = core.data.transactions.filter((t) => t.syncStatus === 'FAILED' && !t.isDeleted).length;
  const dowToday = new Date(`${today}T12:00:00Z`).getUTCDay();
  return (
    <div className="flex flex-col gap-3 fade-in">
      <Header />
      <SaveStatus goSettings={() => goto('settings')} />
      {core.data.wallets.length === 0 && <Banner tone="info" title="Bắt đầu: thêm ví và số dư mở đầu" text="Số tiền thật bạn tự nhập trong app, không gõ qua chat." action={<button className="btn btn-sm" onClick={() => goto('setup')}>Thiết lập</button>} />}
      <BillBanner open={() => goto('recurring')} />
      {needsBackupBanner(dowToday, today, settings.lastBackupAt, cloudOk) && <Banner tone="warn" title="Hôm nay Chủ nhật: xuất backup" text="Lưu tệp vào thư mục riêng trong Google Drive cá nhân." action={<button className="btn btn-sm" onClick={() => goto('settings')}>Backup</button>} />}
      {idle && <Banner tone="info" title="2 ngày chưa ghi giao dịch nào" text="Chốt sổ nhanh 1–2 phút để số dư luôn đúng." />}
      {failed > 0 && <Banner tone="red" title={`${failed} giao dịch đồng bộ lỗi`} text="Mở giao dịch có chấm đỏ để sửa rồi lưu lại." />}
      {pendingCount(core.meta) > 0 && <div className="t-cap c-muted px-2"><span className="dot-pending mr-2" />{pendingCount(core.meta)} bản ghi chờ đồng bộ</div>}
      <WalletStrip onPick={(id) => goLedger(id)} />
      <MonthReport onCompare={onCompare} />
      <Recent onEdit={onEdit} goLedger={() => goLedger()} />
    </div>
  );
}
