// Tab Sổ giao dịch (kiểu Money Lover): chọn ví hoặc Tổng cộng, dải kỳ, số dư đầu/cuối, gộp theo ngày, menu ba chấm.
import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, CalendarDays, Check, ChevronLeft, ChevronRight, ChevronsUpDown, Download, MoreHorizontal, Scale, Search, SlidersHorizontal, Trash2, CheckSquare, Clock3, X } from 'lucide-react';
import type { Transaction } from '../types/finance';
import { addDays, daysBetween, getPeriod } from '../utils/dateUtils';
import { getRangeReport, getWalletBalance, getNetWorth, isPersonalWallet, isRefund, live, indexById } from '../utils/accountingEngine';
import { listPeriods } from '../utils/compare';
import { formatVndShort, parseVndAmount } from '../utils/moneyParser';
import { buildCsv, csvFileName } from '../utils/exportCsv';
import { emptyFilter, isFilterActive, matchesFilter, totalsOf } from '../utils/txFilter';
import type { TxFilter } from '../utils/txFilter';
import { adjustWalletBalance, restoreMany, softDeleteMany } from '../app/mutations';
import { newId } from '../app/model';
import { store, useApp, useSummary, useUi } from './ctx';
import { Empty, Money, Sheet, downloadText } from './kit';
import { CatIcon } from './icons';
import { Scope, dateLong, dayTitle, monthYear, rangeOf, shift, weekStart } from './period';
import type { CustomRange } from './period';
import { allTags, tagsOf } from '../utils/tags';

const dayNum = (s: string) => String(Number(s.slice(8, 10)));
const SCOPES: Array<[Scope, string]> = [['DAY', 'Ngày'], ['WEEK', 'Tuần'], ['MONTH', 'Tháng'], ['QUARTER', 'Quý'], ['YEAR', 'Năm'], ['ALL', 'Tất cả thời gian'], ['CUSTOM', 'Tùy chỉnh']];
const jarName = (t: Transaction) => (t.jarId === 'jar_fixed' ? 'Cố định' : t.jarId === 'jar_guilt' ? 'Hưởng thụ' : t.fundId === 'fund_travel' ? 'Quỹ du lịch' : '');

function WalletPicker({ value, onPick, onClose }: { value: string; onPick: (id: string) => void; onClose: () => void }) {
  const sum = useSummary();
  const row = (id: string, name: string, sub: string, amount: number) => (
    <button key={id || 'all'} className="row" onClick={() => { onPick(id); onClose(); }} aria-pressed={value === id}>
      <div className="flex-1 min-w-0 text-left"><div style={{ fontWeight: 600 }}>{name}</div><div className="t-cap c-muted">{sub}</div></div>
      <Money amount={amount} className="t-money-md" />
      <span style={{ width: 22, flex: 'none' }}>{value === id && <Check size={20} strokeWidth={2} aria-label="Đang chọn" />}</span>
    </button>
  );
  return (
    <Sheet title="Chọn ví" onClose={onClose}>
      <div className="hairline">
        {row('', 'Tổng cộng', 'Các ví tính vào tài sản', sum.netWorth)}
        {sum.wallets.map((w) => row(w.id, w.name, w.type === 'BUSINESS' ? 'Kinh doanh · không tính vào tổng' : w.type === 'CREDIT_CARD' ? 'Thẻ tín dụng' : w.type === 'SAVINGS' ? 'Tiết kiệm' : w.type === 'BANK' ? 'Ngân hàng' : 'Tiền mặt', w.balance))}
      </div>
    </Sheet>
  );
}

function AdjustSheet({ walletId, onClose }: { walletId: string; onClose: () => void }) {
  const { core } = useApp();
  const { toast } = useUi();
  const w = core.data.wallets.find((x) => x.id === walletId);
  const cur = w ? getWalletBalance(core.data, walletId) : 0;
  const [v, setV] = useState('');
  const [err, setErr] = useState('');
  const neg = v.trim().startsWith('-');
  const parsed = parseVndAmount(v.trim().replace(/^-/, ''));
  const target = parsed.kind === 'OK' ? (neg ? -parsed.amount : parsed.amount) : null;
  const save = () => {
    if (target === null) { setErr('Nhập số dư thực tế, ví dụ 12tr5 hoặc 12.500.000.'); return; }
    if (target === cur) { setErr('Số dư thực tế bằng số dư trong app, không cần điều chỉnh.'); return; }
    if (target < 0 && w?.type !== 'CREDIT_CARD') { setErr('Chỉ thẻ tín dụng được số dư âm.'); return; }
    const res = adjustWalletBalance(store.getState().core, walletId, target, store.today(), store.nowIso(), newId);
    store.commit(res.core);
    toast(`Đã điều chỉnh số dư ${w?.name ?? ''}`);
    onClose();
  };
  return (
    <Sheet title={`Điều chỉnh số dư${w ? ` · ${w.name}` : ''}`} onClose={onClose}>
      <p className="t-small c-sec mt-0">Số dư trong app: <b><Money amount={cur} /></b>. Nhập số dư thực tế, app ghi khoản chênh lệch thành một dòng "Điều chỉnh số dư" (không tính vào thu/chi, không vào hũ).</p>
      <div className="field"><label htmlFor="adj" className="sr">Số dư thực tế</label><input id="adj" className="input" inputMode="text" placeholder="Số dư thực tế" value={v} onChange={(e) => { setV(e.target.value); setErr(''); }} /></div>
      {target !== null && <div className="t-cap c-muted mt-1">= <Money amount={target} />. Chênh lệch: <Money amount={target - cur} /></div>}
      <p className="err-text m-0" role="alert">{err}</p>
      <button className="btn w-full mt-3" onClick={save}>Lưu điều chỉnh</button>
    </Sheet>
  );
}

function FilterSheet({ value, cats, tagList, onApply, onClose }: { value: TxFilter; cats: string[]; tagList: string[]; onApply: (f: TxFilter) => void; onClose: () => void }) {
  const [f, setF] = useState<TxFilter>(value);
  const [min, setMin] = useState(value.min !== undefined ? String(value.min) : '');
  const [max, setMax] = useState(value.max !== undefined ? String(value.max) : '');
  const amt = (v: string): number | undefined => { const p = parseVndAmount(v.trim()); return p.kind === 'OK' ? p.amount : undefined; };
  const toggle = <K extends 'cats' | 'types' | 'tags'>(k: K, v: TxFilter[K][number]) => setF((x) => { const arr = x[k] as string[]; return { ...x, [k]: arr.includes(v as string) ? arr.filter((y) => y !== v) : [...arr, v as string] } as TxFilter; });
  const apply = () => onApply({ ...f, min: amt(min), max: amt(max), from: f.from || undefined, to: f.to || undefined });
  const TYPES: Array<[TxFilter['types'][number], string]> = [['EXPENSE', 'Chi'], ['INCOME', 'Thu'], ['TRANSFER', 'Chuyển ví'], ['ADVANCE', 'Cho mượn']];
  return (
    <Sheet title="Bộ lọc nâng cao" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="flex gap-2">
          <div className="field flex-1"><label htmlFor="fmin" className="t-cap c-muted">Từ số tiền</label><input id="fmin" className="input" inputMode="text" placeholder="vd 100k" value={min} onChange={(e) => setMin(e.target.value)} /></div>
          <div className="field flex-1"><label htmlFor="fmax" className="t-cap c-muted">Đến số tiền</label><input id="fmax" className="input" inputMode="text" placeholder="vd 2tr" value={max} onChange={(e) => setMax(e.target.value)} /></div>
        </div>
        <div className="flex gap-2">
          <div className="field flex-1"><label htmlFor="ffrom" className="t-cap c-muted">Từ ngày</label><input id="ffrom" type="date" className="input" value={f.from ?? ''} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>
          <div className="field flex-1"><label htmlFor="fto" className="t-cap c-muted">Đến ngày</label><input id="fto" type="date" className="input" value={f.to ?? ''} onChange={(e) => setF({ ...f, to: e.target.value })} /></div>
        </div>
        <div className="t-cap c-muted">Loại giao dịch</div>
        <div className="scroll-x" role="group" aria-label="Loại giao dịch">{TYPES.map(([v, l]) => <button key={v} className="chip" aria-pressed={f.types.includes(v)} onClick={() => toggle('types', v)}>{l}</button>)}</div>
        <div className="t-cap c-muted">Nhóm</div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Nhóm">{cats.map((c) => <button key={c} className="chip" aria-pressed={f.cats.includes(c)} onClick={() => toggle('cats', c)}>{c}</button>)}</div>
        {tagList.length > 0 && <><div className="t-cap c-muted">Nhãn</div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Nhãn">{tagList.map((g) => <button key={g} className="chip" aria-pressed={f.tags.includes(g)} onClick={() => toggle('tags', g)}>#{g}</button>)}</div></>}
        <div className="field"><label htmlFor="fwho" className="t-cap c-muted">Với</label><input id="fwho" className="input" placeholder="Tên người cùng chi" value={f.who} onChange={(e) => setF({ ...f, who: e.target.value })} /></div>
        <div className="scroll-x"><button className="chip" aria-pressed={!!f.noReport} onClick={() => setF({ ...f, noReport: !f.noReport })}>Chỉ khoản không tính báo cáo</button></div>
        <p className="t-cap c-muted m-0">Nếu chọn khoảng ngày, bộ lọc xét trên mọi thời gian thay vì chỉ kỳ đang xem.</p>
        <div className="flex gap-2"><button className="btn btn-glass flex-1" onClick={() => onApply(emptyFilter())}>Xóa lọc</button><button className="btn flex-1" onClick={apply}>Áp dụng</button></div>
      </div>
    </Sheet>
  );
}

function ScopeSheet({ value, onPick, onClose }: { value: Scope; onPick: (s: Scope) => void; onClose: () => void }) {
  return (
    <Sheet title="Khoảng thời gian" onClose={onClose}>
      <div className="hairline">{SCOPES.map(([v, l]) => (
        <button key={v} className="row" style={{ minHeight: 52 }} onClick={() => { onPick(v); onClose(); }} aria-pressed={value === v}>
          <span className="flex-1 text-left" style={{ fontWeight: 600 }}>{l}</span>{value === v && <Check size={20} strokeWidth={2} aria-label="Đang chọn" />}
        </button>))}</div>
    </Sheet>
  );
}

/** Lịch của kỳ đang xem (tối đa 6 tuần): mỗi ô ghi chênh lệch thu − chi trong ngày; chạm một ngày để chỉ xem ngày đó. */
function CalendarGrid({ from, to, net, picked, onPick }: { from: string; to: string; net: Map<string, number>; picked: string; onPick: (d: string) => void }) {
  const lead = daysBetween(weekStart(from), from);
  const n = daysBetween(from, to);
  const cells: Array<string | null> = [...Array.from({ length: lead }, () => null), ...Array.from({ length: n }, (_, i) => addDays(from, i))];
  return (
    <div style={{ padding: '4px 0 10px' }}>
      <div className="cal t-cap c-muted" style={{ marginBottom: 2 }} aria-hidden="true">{['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((x) => <span key={x}>{x}</span>)}</div>
      <div className="cal" role="group" aria-label="Lịch giao dịch">{cells.map((c, i) => {
        if (!c) return <span key={`b${i}`} />;
        const v = net.get(c);
        return <button key={c} aria-pressed={picked === c} aria-label={`Ngày ${Number(c.slice(8, 10))}${v ? `, chênh lệch ${v}` : ''}`} onClick={() => onPick(picked === c ? '' : c)}>{Number(c.slice(8, 10))}<small>{v ? `${v < 0 ? '−' : '+'}${formatShort(Math.abs(v))}` : ' '}</small></button>;
      })}</div>
    </div>
  );
}
const formatShort = (v: number) => formatVndShort(v).replace(/đ$/, '');

export function Ledger({ onEdit, onReport, initialWalletId = '', initialSearch = false }: { onEdit: (t: Transaction) => void; onReport: () => void; initialWalletId?: string; initialSearch?: boolean }) {
  const { core } = useApp();
  const { toast } = useUi();
  const d = core.data;
  const today = store.today();
  const startDay = d.config.monthStartDay;
  const [scope, setScope] = useState<Scope>('MONTH');
  const [anchor, setAnchor] = useState(today);
  const [custom, setCustom] = useState<CustomRange>({ from: addDays(today, -6), to: today });
  const [walletId, setWalletId] = useState(initialWalletId);
  const [q, setQ] = useState('');
  const [searchOpen, setSearchOpen] = useState(initialSearch);
  const [filter, setFilter] = useState<TxFilter>(emptyFilter());
  const [filterOpen, setFilterOpen] = useState(false);
  const filtering = isFilterActive(filter);
  const [limit, setLimit] = useState(60);
  const [picker, setPicker] = useState(false);
  const [menu, setMenu] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [adjust, setAdjust] = useState(false);
  const [cal, setCal] = useState(false);
  const [dayPick, setDayPick] = useState('');
  const [select, setSelect] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const r = rangeOf(scope, scope === 'FUTURE' ? today : anchor, startDay, custom);
  const fixedRange = scope === 'ALL' || scope === 'CUSTOM' || scope === 'FUTURE';
  const atEnd = fixedRange || r.to > today;
  const wallets = useMemo(() => indexById(d.wallets), [d.wallets]);
  const curWallet = walletId ? wallets.get(walletId) : undefined;
  const strip = useMemo(() => listPeriods(d, today, 12), [d, today]);
  const curKey = getPeriod(today, startDay).key;
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => { stripRef.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }, [scope, r.from]);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (searchOpen) searchRef.current?.focus(); }, [searchOpen]);

  const rep = useMemo(() => {
    if (!walletId) return getRangeReport(d, r.from, r.to);
    let income = 0; let refunds = 0; let gross = 0;
    for (const t of live(d.transactions)) {
      if (t.walletId !== walletId || t.date < r.from || t.date >= r.to || t.source === 'ADJUSTMENT' || t.excludeFromReport) continue;
      if (t.type === 'INCOME') { if (isRefund(t)) refunds += t.amount; else income += t.amount; } else if (t.type === 'EXPENSE') gross += t.amount;
    }
    return { income, refunds, expenseGross: gross, netExpense: gross - refunds, adjustmentsNet: 0 };
  }, [d, r.from, r.to, walletId]);
  const future = scope === 'FUTURE';
  const startAsOf = addDays(r.from, -1);
  const endAsOf = r.to > today ? today : addDays(r.to, -1);
  const balAt = (asOf?: string) => (walletId ? getWalletBalance(d, walletId, asOf) : getNetWorth(d, asOf));
  const openBal = balAt(future ? today : startAsOf);
  const closeBal = future ? balAt() : balAt(endAsOf);
  const nowBal = balAt(today);

  const txs = useMemo(() => {
    const search = { ...emptyFilter(), text: q };
    const customRange = !!(filter.from || filter.to);
    return live(d.transactions).filter((t) => (customRange || (t.date >= r.from && t.date < r.to)) && matchesFilter(t, filter) && (!walletId || t.walletId === walletId || t.toWalletId === walletId) && matchesFilter(t, search))
      .sort((a, b) => (a.date === b.date ? (a.createdAt < b.createdAt ? 1 : -1) : a.date < b.date ? 1 : -1));
  }, [d.transactions, r.from, r.to, q, walletId, filter]);
  const fTotals = useMemo(() => totalsOf(txs.filter((t) => t.source !== 'ADJUSTMENT')), [txs]);
  const tagList = useMemo(() => allTags(d.transactions), [d.transactions]);
  const catNames = useMemo(() => [...new Set(live(d.transactions).filter((t) => t.source !== 'ADJUSTMENT' && (t.type === 'EXPENSE' || t.type === 'INCOME')).map((t) => t.category))].sort((a, b) => a.localeCompare(b, 'vi')), [d.transactions]);
  const dayNetOf = (items: Transaction[]) => items.reduce((s, t) => {
    if (t.source === 'ADJUSTMENT' || t.excludeFromReport || !isPersonalWallet(wallets.get(t.walletId))) return s;
    return s + (t.type === 'INCOME' ? t.amount : t.type === 'EXPENSE' ? -t.amount : 0);
  }, 0);
  const dayNets = useMemo(() => { const m = new Map<string, Transaction[]>(); for (const t of txs) m.set(t.date, [...(m.get(t.date) ?? []), t]); const out = new Map<string, number>(); for (const [k, v] of m) out.set(k, dayNetOf(v)); return out; }, [txs, wallets]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = dayPick ? txs.filter((t) => t.date === dayPick) : txs;
  const shown = visible.slice(0, limit);
  const groups = useMemo(() => {
    const g: Array<{ date: string; items: Transaction[] }> = [];
    for (const t of shown) { const last = g[g.length - 1]; if (last && last.date === t.date) last.items.push(t); else g.push({ date: t.date, items: [t] }); }
    return g;
  }, [shown]);
  const calOk = !fixedRange && daysBetween(r.from, r.to) <= 42;

  const exportCsv = () => {
    setMenu(false);
    downloadText(csvFileName(today, `${curWallet?.name ?? 'tong-cong'}_${r.label}`), buildCsv(txs, d.wallets), 'text/csv;charset=utf-8');
    toast(`Đã tải ${txs.length} giao dịch`);
  };
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const leaveSelect = () => { setSelect(false); setPicked(new Set()); };
  const deleteSelected = () => {
    const ids = [...picked];
    if (ids.length === 0) return;
    const res = softDeleteMany(store.getState().core, ids, store.nowIso());
    store.commit(res.core);
    toast(`Đã xóa ${res.deleted.length} giao dịch`, () => store.update((c) => restoreMany(c, res.deleted, store.nowIso())));
    leaveSelect();
  };
  const pickScope = (s: Scope) => { setScope(s); setAnchor(today); setLimit(60); setDayPick(''); setCal(false); };
  const goMonth = (start: string) => { setScope('MONTH'); setAnchor(start); setLimit(60); setDayPick(''); };
  const monthLabel = (key: string, i: number, n: number) => (key === curKey ? 'Tháng này' : i === n - 2 && strip[n - 1]?.key === curKey ? 'Tháng trước' : `${key.slice(5)}/${key.slice(2, 4)}`);

  return (
    <div className="flex flex-col gap-3 fade-in">
      <div className="flex items-center gap-2">
        <button className="ibtn" aria-label="Bộ lọc nâng cao" aria-pressed={filtering} onClick={() => setFilterOpen(true)}><SlidersHorizontal size={20} strokeWidth={1.75} />{filtering && <span className="badge" style={{ minWidth: 12, height: 12, padding: 0, top: 2, right: 2 }} />}</button>
        <button className="pill flex-1 justify-center" style={{ minWidth: 0, padding: '0 14px', gap: 8 }} onClick={() => setPicker(true)} aria-label={`Chọn ví, đang xem ${curWallet?.name ?? 'Tổng cộng'}`}>
          <span className="truncate" style={{ fontWeight: 700 }}>{curWallet?.name ?? 'Tổng cộng'}</span><ChevronsUpDown size={18} strokeWidth={1.75} style={{ flex: 'none' }} />
        </button>
        <div className="pill">
          <button aria-label="Tìm giao dịch" aria-pressed={searchOpen} onClick={() => { setSearchOpen(!searchOpen); if (searchOpen) setQ(''); }}><Search size={20} strokeWidth={1.75} /></button>
          <button aria-label="Thêm tùy chọn" aria-expanded={menu} onClick={() => setMenu(true)}><MoreHorizontal size={20} strokeWidth={1.75} /></button>
        </div>
      </div>

      <div className="text-center" style={{ marginTop: -2 }}>
        <div className="t-small c-sec">{curWallet ? `Số dư ${curWallet.name}` : 'Số dư'}</div>
        <div className="money" style={{ fontSize: 28, lineHeight: '34px', fontWeight: 700 }}><Money amount={nowBal} /></div>
      </div>

      {scope === 'MONTH' && strip.length > 0 ? (
        <div className="ptabs" ref={stripRef} role="group" aria-label="Chọn kỳ">
          {strip.map((p, i) => <button key={p.key} aria-pressed={r.from === p.start} onClick={() => goMonth(p.start)}>{monthLabel(p.key, i, strip.length)}</button>)}
          <button aria-pressed={false} onClick={() => pickScope('FUTURE')}>Tương lai</button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2" ref={stripRef}>
          {fixedRange ? <button className="ibtn" aria-label="Về xem theo tháng" onClick={() => pickScope('MONTH')}><ChevronLeft size={20} strokeWidth={1.75} /></button>
            : <button className="ibtn" aria-label="Kỳ trước" onClick={() => setAnchor(shift(scope, anchor, -1, startDay))}><ChevronLeft size={20} strokeWidth={1.75} /></button>}
          <button className="bg-transparent border-0 t-h3" onClick={() => setScopeOpen(true)} aria-label={`${r.label}, đổi khoảng thời gian`}>{r.label}</button>
          {fixedRange ? <span style={{ width: 44 }} /> : <button className="ibtn" aria-label="Kỳ sau" disabled={atEnd} onClick={() => setAnchor(shift(scope, anchor, 1, startDay))}><ChevronRight size={20} strokeWidth={1.75} /></button>}
        </div>
      )}
      {scope === 'CUSTOM' && <div className="flex gap-2">
        <div className="field flex-1"><label htmlFor="cfrom" className="t-cap c-muted">Từ ngày</label><input id="cfrom" type="date" className="input" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })} /></div>
        <div className="field flex-1"><label htmlFor="cto" className="t-cap c-muted">Đến ngày</label><input id="cto" type="date" className="input" value={custom.to} min={custom.from} onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })} /></div>
      </div>}

      {searchOpen && <div style={{ position: 'relative' }}><Search size={18} strokeWidth={1.75} style={{ position: 'absolute', left: 16, top: 17 }} aria-hidden="true" /><label htmlFor="q" className="sr">Tìm theo nhóm, ghi chú hoặc #nhãn</label><input id="q" ref={searchRef} className="input" style={{ paddingLeft: 44, paddingRight: 44 }} placeholder="Tìm nhóm, ghi chú, #nhãn" value={q} onChange={(e) => setQ(e.target.value)} />{q && <button className="bg-transparent border-0" style={{ position: 'absolute', right: 8, top: 8, width: 36, height: 36 }} aria-label="Xóa nội dung tìm" onClick={() => setQ('')}><X size={18} strokeWidth={1.75} /></button>}</div>}

      <section className="mlc" style={{ padding: 0 }} aria-label="Tóm tắt kỳ">
        <div className="flex flex-col gap-2" style={{ padding: '14px 16px 12px' }}>
          <div className="flex items-center justify-between t-small"><span className="c-sec">Số dư đầu</span><Money amount={openBal} /></div>
          <div className="flex items-center justify-between t-small"><span className="c-sec">Số dư cuối</span><Money amount={closeBal} /></div>
          <div className="grid grid-cols-3 gap-2 t-small" style={{ borderTop: '1px solid var(--hairline)', paddingTop: 10, marginTop: 2 }}>
            <div><div className="t-cap c-muted">Thu</div><Money amount={rep.income} sign="income" /></div>
            <div><div className="t-cap c-muted">Chi (ròng)</div><Money amount={rep.netExpense} sign="expense" /></div>
            <div className="text-right"><div className="t-cap c-muted">Thu nhập ròng</div><b><Money amount={rep.income - rep.netExpense} sign={rep.income - rep.netExpense >= 0 ? 'income' : 'expense'} /></b></div>
          </div>
        </div>
        <div className="grid grid-cols-2" style={{ borderTop: '1px solid var(--hairline)' }}>
          <button className="bg-transparent border-0 inline-flex items-center justify-center gap-2" style={{ height: 48, fontWeight: 700, color: 'var(--accent-text)' }} onClick={onReport}><BarChart3 size={18} strokeWidth={1.75} />Xem báo cáo</button>
          <button className="bg-transparent border-0 inline-flex items-center justify-center gap-2" style={{ height: 48, fontWeight: 700, color: 'var(--accent-text)', borderLeft: '1px solid var(--hairline)', opacity: calOk ? 1 : 0.4 }} disabled={!calOk} aria-expanded={cal} onClick={() => { setCal(!cal); if (cal) setDayPick(''); }}><CalendarDays size={18} strokeWidth={1.75} />{cal ? 'Ẩn lịch' : 'Hiện lịch'}</button>
        </div>
        {cal && calOk && <div style={{ padding: '0 10px', borderTop: '1px solid var(--hairline)' }}><CalendarGrid from={r.from} to={r.to} net={dayNets} picked={dayPick} onPick={(x) => { setDayPick(x); setLimit(60); }} /></div>}
      </section>

      {filtering && <section className="mlc pd flex items-center gap-3" aria-label="Kết quả lọc"><div className="flex-1 t-small"><div style={{ fontWeight: 600 }}>{fTotals.count} giao dịch khớp bộ lọc</div><div className="c-sec">Thu <Money amount={fTotals.income} sign="income" /> · Chi <Money amount={fTotals.expense} sign="expense" /></div></div><button className="btn btn-glass btn-sm" onClick={() => setFilter(emptyFilter())}>Xóa lọc</button></section>}
      {dayPick && <div className="flex items-center gap-2 t-small"><Clock3 size={16} strokeWidth={1.75} /><span className="flex-1">Đang xem ngày {dateLong(dayPick)}</span><button className="btn btn-glass btn-sm" onClick={() => setDayPick('')}>Xem cả kỳ</button></div>}

      {select && <div className="flex items-center gap-2"><span className="t-small c-sec flex-1">Đã chọn {picked.size} giao dịch</span><button className="btn btn-glass btn-sm" onClick={leaveSelect}>Xong</button><button className="btn btn-sm" disabled={picked.size === 0} onClick={deleteSelected}><Trash2 size={16} strokeWidth={1.75} />Xóa</button></div>}

      {groups.length === 0 ? <div className="mlc"><Empty icon={<Search size={24} strokeWidth={1.75} />} title="Chưa có giao dịch" hint={future ? 'Chưa có giao dịch nào ghi cho ngày sau hôm nay.' : 'Không có giao dịch nào trong kỳ này. Chạm nút + để ghi mới.'} /></div> : (
        groups.map((g) => {
          const dayNet = dayNetOf(g.items);
          return (
            <section key={g.date} className="mlc" aria-label={dateLong(g.date)}>
              <div className="flex items-center gap-3" style={{ padding: '12px 0 4px' }}>
                <span style={{ fontSize: 32, fontWeight: 500, lineHeight: 1, minWidth: 40 }}>{dayNum(g.date)}</span>
                <span className="t-cap c-muted flex-1"><b>{dayTitle(g.date, today)}</b><br />{monthYear(g.date)}</span>
                {dayNet !== 0 && <b className="t-small"><Money amount={dayNet} sign={dayNet > 0 ? 'income' : 'expense'} /></b>}
              </div>
              <div className="hairline">
                {g.items.map((t) => (
                  <button key={t.id} className="row" onClick={() => (select ? toggle(t.id) : onEdit(t))} aria-label={`${t.category}, ${select ? 'chọn' : 'sửa'} giao dịch`} aria-pressed={select ? picked.has(t.id) : undefined}>
                    {select && <span style={{ width: 22, height: 22, borderRadius: 6, border: '2px solid var(--text-muted)', display: 'grid', placeItems: 'center', flex: 'none', background: picked.has(t.id) ? 'var(--text-primary)' : 'transparent', color: 'var(--btn-fg)' }}>{picked.has(t.id) && <Check size={14} strokeWidth={3} />}</span>}
                    <div className="ico"><CatIcon category={t.category} type={t.type} /></div>
                    <div className="flex-1 min-w-0">
                      <div className="truncate" style={{ fontWeight: 600 }}>{t.category}{t.syncStatus === 'PENDING' && <span className="dot-pending ml-2" role="img" aria-label="Chờ đồng bộ" />}{t.syncStatus === 'FAILED' && <span className="dot-failed ml-2" role="img" aria-label="Đồng bộ lỗi" />}</div>
                      <div className="t-cap c-muted truncate">{[t.note, wallets.get(t.walletId)?.name, t.toWalletId ? `→ ${wallets.get(t.toWalletId)?.name}` : '', jarName(t), t.withWho ? `với ${t.withWho}` : '', tagsOf(t).map((x) => `#${x}`).join(' '), t.excludeFromReport ? 'không tính báo cáo' : ''].filter(Boolean).join(' · ')}</div>
                    </div>
                    <Money amount={t.amount} sign={t.source === 'ADJUSTMENT' ? 'none' : t.type === 'INCOME' ? 'income' : t.type === 'EXPENSE' ? 'expense' : 'none'} className={`t-small ${t.type === 'TRANSFER' || t.type === 'ADVANCE' || t.source === 'ADJUSTMENT' ? 'c-sec' : ''}`} />
                  </button>))}
              </div>
            </section>);
        })
      )}
      {visible.length > limit && <button className="btn btn-glass w-full" onClick={() => setLimit(limit + 60)}>Xem thêm ({visible.length - limit})</button>}

      {picker && <WalletPicker value={walletId} onPick={(id) => { setWalletId(id); }} onClose={() => setPicker(false)} />}
      {scopeOpen && <ScopeSheet value={scope} onPick={pickScope} onClose={() => setScopeOpen(false)} />}
      {filterOpen && <FilterSheet value={filter} cats={catNames} tagList={tagList} onApply={(f) => { setFilter(f); setLimit(60); setFilterOpen(false); }} onClose={() => setFilterOpen(false)} />}
      {adjust && walletId && <AdjustSheet walletId={walletId} onClose={() => setAdjust(false)} />}
      {menu && (
        <Sheet title="Tùy chọn" onClose={() => setMenu(false)}>
          <div className="hairline">
            <button className="row" onClick={() => { setMenu(false); setScopeOpen(true); }}><Clock3 size={20} strokeWidth={1.75} /><span className="flex-1 text-left">Khoảng thời gian · {SCOPES.find(([v]) => v === scope)?.[1] ?? 'Tương lai'}</span></button>
            <button className="row" onClick={() => { setMenu(false); setSelect(true); }}><CheckSquare size={20} strokeWidth={1.75} /><span className="flex-1 text-left">Chọn nhiều giao dịch để xóa</span></button>
            <button className="row" onClick={() => { if (!walletId) { setMenu(false); setPicker(true); toast('Chọn một ví trước khi điều chỉnh số dư'); return; } setMenu(false); setAdjust(true); }}><Scale size={20} strokeWidth={1.75} /><span className="flex-1 text-left">Điều chỉnh số dư{curWallet ? ` · ${curWallet.name}` : ''}</span></button>
            <button className="row" onClick={exportCsv}><Download size={20} strokeWidth={1.75} /><span className="flex-1 text-left">Xuất CSV ({txs.length} giao dịch trong kỳ)</span></button>
          </div>
        </Sheet>)}
    </div>
  );
}
