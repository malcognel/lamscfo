// Thiết lập: ví + số dư mở đầu, quỹ, hạn mức hũ, cấu hình. Số tiền thật do chủ sở hữu tự nhập tại đây (không có trong mã nguồn).
import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import type { Fund, Wallet, WalletType } from '../types/finance';
import { WALLET_TYPE_LABEL, newId, FUND_NAMES } from '../app/model';
import { saveConfig, saveFund, saveJarConfig, saveWallet } from '../app/mutations';
import { parseVndAmount, formatVnd } from '../utils/moneyParser';
import { CONFIRM_TEXT } from '../utils/validate';
import { getFundBalance, getWalletBalance } from '../utils/accountingEngine';
import { demoData } from '../app/demo';
import { markAllPending } from '../app/sync';
import { runner, store, useApp, useUi } from './ctx';
import { Money, Sheet } from './kit';

/** '' → 0 (khi cho phép); số hợp lệ → số nguyên; còn lại → null (lỗi). */
export function readMoney(text: string, o: { allowNegative?: boolean } = {}): number | null {
  const t = text.trim();
  if (t === '' || t === '0') return 0;
  const neg = o.allowNegative && t.startsWith('-');
  const p = parseVndAmount(neg ? t.slice(1) : t);
  return p.kind === 'OK' ? (neg ? -p.amount : p.amount) : null;
}

function MoneyField({ id, label, value, onChange, hint, allowNegative }: { id: string; label: string; value: string; onChange: (v: string) => void; hint?: string; allowNegative?: boolean }) {
  const n = readMoney(value, { allowNegative });
  return (
    <div className="field"><label htmlFor={id}>{label}</label>
      <input id={id} className={`input ${n === null ? 'err' : ''}`} inputMode="text" autoComplete="off" placeholder="0" value={value} onChange={(e) => onChange(e.target.value)} />
      <div className="t-cap c-muted">{n === null ? <span className="err-text">Không đọc được số tiền</span> : n !== 0 ? `= ${formatVnd(n)}` : hint}</div></div>
  );
}
const asText = (n: number | undefined): string => (n ? String(n) : '');

function WalletsCard() {
  const { core } = useApp();
  const { toast } = useUi();
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState(''); const [type, setType] = useState<WalletType>('BANK'); const [open, setOpen] = useState('');
  const [err, setErr] = useState('');
  const wallets = core.data.wallets.filter((w) => !w.isDeleted).sort((a, b) => a.sortOrder - b.sortOrder);
  const begin = (w?: Wallet) => { setEditId(w?.id ?? 'new'); setName(w?.name ?? ''); setType(w?.type ?? 'BANK'); setOpen(asText(w?.openingBalance)); setErr(''); };
  const save = () => {
    const bal = readMoney(open, { allowNegative: type === 'CREDIT_CARD' });
    if (!name.trim()) { setErr('Nhập tên ví.'); return; }
    if (bal === null) { setErr('Số dư mở đầu không đọc được.'); return; }
    const prev = wallets.find((w) => w.id === editId);
    const w: Wallet = { id: prev?.id ?? newId('w'), name: name.trim().slice(0, 40), type, openingBalance: bal, includeInNetWorth: type !== 'BUSINESS', isArchived: prev?.isArchived ?? false, sortOrder: prev?.sortOrder ?? wallets.length + 1, updatedAt: store.nowIso(), isDeleted: false };
    const r = saveWallet(store.getState().core, w, store.nowIso());
    if (!r.ok) { setErr(r.issues.map((i) => i.message).join(' ')); return; }
    let c = r.core;
    if (!prev && wallets.length === 0) c = saveConfig(c, { defaultWalletId: w.type === 'BUSINESS' ? undefined : w.id }, store.nowIso());
    if (!prev && w.type === 'BUSINESS' && !c.data.config.defaultBizWalletId) c = saveConfig(c, { defaultBizWalletId: w.id }, store.nowIso());
    store.commit(c); runner.requestSoon(); setEditId(null); toast('Đã lưu ví');
  };
  const move = (i: number, dir: -1 | 1) => {
    const a = wallets[i]; const b = wallets[i + dir];
    if (!a || !b) return;
    const now = store.nowIso(); let c = store.getState().core;
    // Gán lại thứ tự 1..n theo danh sách mới để không có hai ví trùng sortOrder.
    const order = wallets.map((w) => w.id); order[i] = b.id; order[i + dir] = a.id;
    for (let k = 0; k < order.length; k++) {
      const w = wallets.find((x) => x.id === order[k])!;
      if (w.sortOrder === k + 1) continue;
      const r = saveWallet(c, { ...w, sortOrder: k + 1 }, now);
      if (r.ok) c = r.core;
    }
    store.commit(c); runner.requestSoon();
  };
  const archive = (w: Wallet) => { const r = saveWallet(store.getState().core, { ...w, isArchived: !w.isArchived }, store.nowIso()); if (r.ok) { store.commit(r.core); runner.requestSoon(); } };
  const editing = wallets.find((w) => w.id === editId);
  const idx = editing ? wallets.findIndex((w) => w.id === editing.id) : -1;
  return (
    <section className="flex flex-col gap-3">
      <button className="btn self-start" onClick={() => begin()}><Plus size={16} /> Thêm ví</button>
      <div className="mlc hairline" aria-label="Danh sách ví">{wallets.map((w) => (
        <button key={w.id} className="row" style={{ minHeight: 64, opacity: w.isArchived ? 0.55 : 1 }} onClick={() => begin(w)} aria-label={`Sửa ví ${w.name}`}>
          <div className="flex-1 min-w-0 text-left"><div className="truncate" style={{ fontWeight: 600 }}>{w.name}{w.isArchived ? ' (đã ẩn)' : ''}</div><div className="t-cap c-muted">{WALLET_TYPE_LABEL[w.type]}{w.type === 'BUSINESS' ? ' · không tính vào tổng' : ''} · mở đầu <Money amount={w.openingBalance} /></div></div>
          <Money amount={getWalletBalance(core.data, w.id)} className="t-money-md" />
        </button>))}</div>
      <p className="t-cap c-sec m-0 px-2">Số dư mở đầu là số dư thực của ví tại ngày mốc (mục Cấu hình). Không nhập số tài khoản hay số thẻ.</p>
      {editId && (
        <Sheet title={editing ? `Sửa ví · ${editing.name}` : 'Thêm ví'} onClose={() => setEditId(null)}>
          <div className="flex flex-col gap-3">
            <div className="field"><label htmlFor="wn">Tên ví</label><input id="wn" className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></div>
            <div className="field"><span className="lbl">Loại</span><div className="scroll-x">{(Object.keys(WALLET_TYPE_LABEL) as WalletType[]).filter((t) => t !== 'CREDIT_CARD' || core.data.config.hasCreditCard).map((t) => <button key={t} className="chip" aria-pressed={type === t} onClick={() => setType(t)}>{WALLET_TYPE_LABEL[t]}</button>)}</div></div>
            <MoneyField id="wo" label="Số dư mở đầu" value={open} onChange={setOpen} allowNegative={type === 'CREDIT_CARD'} />
            {err && <div className="err-text" role="alert">{err}</div>}
            <button className="btn w-full" onClick={save}>Lưu ví</button>
            {editing && <div className="flex gap-2">
              <button className="btn btn-glass flex-1" disabled={idx <= 0} onClick={() => { move(idx, -1); setEditId(null); }}><ArrowUp size={16} strokeWidth={2} />Lên</button>
              <button className="btn btn-glass flex-1" disabled={idx >= wallets.length - 1} onClick={() => { move(idx, 1); setEditId(null); }}><ArrowDown size={16} strokeWidth={2} />Xuống</button>
              <button className="btn btn-glass flex-1" onClick={() => { archive(editing); setEditId(null); }}>{editing.isArchived ? 'Hiện lại' : 'Ẩn ví'}</button>
            </div>}
          </div>
        </Sheet>)}
    </section>
  );
}

function ConfigCard() {
  const { core } = useApp();
  const { toast } = useUi();
  const c = core.data.config;
  const [income, setIncome] = useState(asText(c.incomeBase)); const [essential, setEssential] = useState(asText(c.essentialMonthlyCost));
  const [payday, setPayday] = useState(String(c.paydayDay)); const [asOf, setAsOf] = useState(c.balanceAsOf);
  const [card, setCard] = useState(c.hasCreditCard); const [defW, setDefW] = useState(c.defaultWalletId ?? ''); const [defB, setDefB] = useState(c.defaultBizWalletId ?? '');
  const [err, setErr] = useState('');
  const ws = core.data.wallets.filter((w) => !w.isDeleted && !w.isArchived);
  const save = () => {
    const inc = readMoney(income); const ess = readMoney(essential); const pd = Number(payday);
    if (inc === null || ess === null) { setErr('Số tiền không đọc được.'); return; }
    if (!Number.isInteger(pd) || pd < 1 || pd > 31) { setErr('Ngày nhận lương từ 1 đến 31.'); return; }
    store.commit(saveConfig(store.getState().core, { incomeBase: inc, essentialMonthlyCost: ess || undefined, paydayDay: pd, balanceAsOf: asOf, hasCreditCard: card, defaultWalletId: defW || undefined, defaultBizWalletId: defB || undefined }, store.nowIso()));
    runner.requestSoon(); setErr(''); toast('Đã lưu cấu hình');
  };
  return (
    <section className="card glass-1 flex flex-col gap-3">
      <h2 className="t-h3 m-0">Cấu hình</h2>
      <MoneyField id="ib" label="Thu nhập nền mỗi tháng (để lập kế hoạch)" value={income} onChange={setIncome} />
      <div className="grid grid-cols-2 gap-3">
        <div className="field"><label htmlFor="pd">Ngày nhận lương</label><input id="pd" className="input" inputMode="numeric" value={payday} onChange={(e) => setPayday(e.target.value)} /></div>
        <div className="field"><label htmlFor="ao">Ngày mốc số dư</label><input id="ao" type="date" className="input" value={asOf} onChange={(e) => setAsOf(e.target.value)} /></div>
      </div>
      <MoneyField id="es" label="Chi phí sinh hoạt/tháng (tính Quỹ Dự phòng đủ mấy tháng)" value={essential} onChange={setEssential} hint="Tùy chọn" />
      <div className="field"><span className="lbl">Ví mặc định khi ghi</span><div className="scroll-x">{ws.filter((w) => w.type !== 'BUSINESS').map((w) => <button key={w.id} className="chip" aria-pressed={defW === w.id} onClick={() => setDefW(w.id)}>{w.name}</button>)}</div></div>
      <div className="field"><span className="lbl">Ví kinh doanh mặc định</span><div className="scroll-x">{ws.filter((w) => w.type === 'BUSINESS').map((w) => <button key={w.id} className="chip" aria-pressed={defB === w.id} onClick={() => setDefB(w.id)}>{w.name}</button>)}{ws.every((w) => w.type !== 'BUSINESS') && <span className="t-cap c-muted">Chưa có ví kinh doanh</span>}</div></div>
      <button className="chip self-start" aria-pressed={card} onClick={() => setCard(!card)}>Có thẻ tín dụng</button>
      {err && <div className="err-text" role="alert">{err}</div>}
      <button className="btn" onClick={save}>Lưu cấu hình</button>
    </section>
  );
}

function FundsCard() {
  const { core } = useApp();
  const { toast } = useUi();
  const d = core.data;
  const [vals, setVals] = useState<Record<string, { open: string; goal: string; contrib: string; start: string }>>(() => Object.fromEntries(d.funds.map((f) => [f.id, { open: asText(f.openingBalance), goal: asText(f.goalAmount), contrib: asText(f.monthlyContribution), start: f.goalStartDate ?? '' }])));
  const [confirm, setConfirm] = useState(''); const [err, setErr] = useState('');
  const set = (id: string, k: 'open' | 'goal' | 'contrib' | 'start', v: string) => setVals((x) => ({ ...x, [id]: { ...x[id]!, [k]: v } }));
  const save = () => {
    let c = store.getState().core; const now = store.nowIso();
    for (const f of d.funds) {
      const v = vals[f.id]!; const open = readMoney(v.open); const goal = readMoney(v.goal); const contrib = readMoney(v.contrib);
      if (open === null || goal === null || contrib === null) { setErr(`${FUND_NAMES[f.id]}: số tiền không đọc được.`); return; }
      if (f.id === 'fund_emergency' && open < f.openingBalance && confirm.trim() !== CONFIRM_TEXT) { setErr(`Giảm Quỹ Dự phòng phải gõ "${CONFIRM_TEXT}".`); return; }
      const nf: Fund = { ...f, openingBalance: open, goalAmount: goal || undefined, monthlyContribution: contrib || undefined, goalStartDate: v.start || undefined };
      c = saveFund(c, nf, now);
    }
    store.commit(c); runner.requestSoon(); setErr(''); setConfirm(''); toast('Đã lưu quỹ');
  };
  return (
    <section className="card glass-1 flex flex-col gap-4">
      <h2 className="t-h3 m-0">Quỹ (không phải ví)</h2>
      <p className="t-cap c-sec m-0">Số dư quỹ = số mở đầu + góp − rút − chi gắn quỹ. Hiện tại: {d.funds.map((f) => `${FUND_NAMES[f.id]} ${formatVnd(getFundBalance(d, f.id))}`).join(' · ')}</p>
      {d.funds.map((f) => (
        <div key={f.id} className="flex flex-col gap-3" style={{ borderTop: '1px solid var(--hairline)', paddingTop: 12 }}>
          <div style={{ fontWeight: 600 }}>{FUND_NAMES[f.id]}{f.locked ? ' · khóa cứng' : ''}</div>
          <MoneyField id={`${f.id}o`} label="Số dư mở đầu tại ngày mốc" value={vals[f.id]!.open} onChange={(v) => set(f.id, 'open', v)} />
          {f.id !== 'fund_emergency' && <MoneyField id={`${f.id}c`} label="Mức góp mỗi kỳ lương" value={vals[f.id]!.contrib} onChange={(v) => set(f.id, 'contrib', v)} />}
          {f.id === 'fund_biz_capital' && <>
            <MoneyField id={`${f.id}g`} label="Số tiền mục tiêu" value={vals[f.id]!.goal} onChange={(v) => set(f.id, 'goal', v)} />
            <div className="field"><label htmlFor="gs">Ngày bắt đầu gom</label><input id="gs" type="date" className="input" value={vals[f.id]!.start} onChange={(e) => set(f.id, 'start', e.target.value)} /></div></>}
        </div>))}
      <div className="field"><label htmlFor="cf">Giảm Quỹ Dự phòng: gõ {CONFIRM_TEXT}</label><input id="cf" className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Chỉ cần khi giảm" /></div>
      {err && <div className="err-text" role="alert">{err}</div>}
      <button className="btn" onClick={save}>Lưu quỹ</button>
    </section>
  );
}

function JarsCard() {
  const { core } = useApp();
  const { toast } = useUi();
  const month = store.today().slice(0, 7);
  const cur = (j: 'jar_fixed' | 'jar_guilt') => [...core.data.jarConfigs].filter((x) => x.jarId === j && !x.isDeleted && x.effectiveFrom <= month).sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
  const [fixed, setFixed] = useState(asText(cur('jar_fixed')?.monthlyLimit)); const [guilt, setGuilt] = useState(asText(cur('jar_guilt')?.monthlyLimit)); const [err, setErr] = useState('');
  const save = () => {
    const f = readMoney(fixed); const g = readMoney(guilt);
    if (f === null || g === null) { setErr('Số tiền không đọc được.'); return; }
    let c = store.getState().core; const now = store.nowIso();
    for (const [jarId, v, name] of [['jar_fixed', f, 'Hũ cố định'], ['jar_guilt', g, 'Hũ hưởng thụ']] as const) {
      c = saveJarConfig(c, { id: `${jarId}@${month}`, jarId, effectiveFrom: month, name, monthlyLimit: v, updatedAt: now, isDeleted: false }, now);
    }
    store.commit(c); runner.requestSoon(); setErr(''); toast(`Đã lưu hạn mức từ tháng ${month}`);
  };
  return (
    <section className="card glass-1 flex flex-col gap-3">
      <h2 className="t-h3 m-0">Hạn mức hũ chi (từ {month})</h2>
      <MoneyField id="jf" label="Hũ cố định" value={fixed} onChange={setFixed} /><MoneyField id="jg" label="Hũ hưởng thụ" value={guilt} onChange={setGuilt} />
      {err && <div className="err-text" role="alert">{err}</div>}
      <button className="btn" onClick={save}>Lưu hạn mức</button>
    </section>
  );
}

function DataCard() {
  const { core } = useApp();
  const { toast } = useUi();
  const [confirm, setConfirm] = useState('');
  const hasData = core.data.wallets.length > 0 || core.data.transactions.length > 0;
  const ok = !hasData || confirm.trim() === CONFIRM_TEXT;
  const load = () => {
    const today = store.today(); const now = store.nowIso();
    store.replaceAll(markAllPending({ data: demoData(today, now), meta: { pending: {}, cursor: 0, configUpdatedAt: now } }));
    setConfirm(''); toast('Đã nạp dữ liệu mẫu giả');
  };
  return (
    <section className="card glass-1 flex flex-col gap-3">
      <h2 className="t-h3 m-0">Dữ liệu mẫu</h2>
      <p className="t-cap c-sec m-0">Nạp bộ số GIẢ để xem thử giao diện. Thay thế toàn bộ dữ liệu hiện có trên máy này.{hasData ? ` Gõ ${CONFIRM_TEXT} để xác nhận.` : ''}</p>
      {hasData && <input className="input" aria-label="Gõ XÁC NHẬN" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={CONFIRM_TEXT} />}
      <button className="btn btn-glass" disabled={!ok} onClick={load}>Nạp dữ liệu mẫu giả</button>
    </section>
  );
}

export function Setup({ part = 'all' }: { part?: 'all' | 'wallets' | 'cfo' }) {
  return (
    <div className="flex flex-col gap-3 fade-in">
      <h1 className="t-h2 m-0">{part === 'wallets' ? 'Ví của tôi' : part === 'cfo' ? 'Hũ, quỹ & mục tiêu' : 'Thiết lập'}</h1>
      {part !== 'cfo' && <WalletsCard />}
      {part !== 'wallets' && <><ConfigCard /><FundsCard /><JarsCard /><DataCard /></>}
    </div>
  );
}
