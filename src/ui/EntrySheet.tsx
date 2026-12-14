// FAB: nhập tay ≤ 4 chạm + AI Quick-Add (thẻ xem trước, bấm Xác nhận mới ghi). Gatekeeper chỉ cảnh báo, không từ chối ghi sổ.
import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Camera, Check, ChevronDown, ChevronLeft, ChevronRight, Delete, ImagePlus, Mic, MicOff, Pencil, Search, Send, Sparkles, Trash2, TriangleAlert, Users, Wallet as WalletIcon, WifiOff, X } from 'lucide-react';
import type { JarId, Transaction, TxType } from '../types/finance';
import { FUND_NAMES, newId } from '../app/model';
import { inferJar, pickerCategories } from '../app/categories';
import { evalAmountExpr, frequentAmounts } from '../utils/amountExpr';
import { allTags, cleanWith, formatTags, MAX_TAGS, MAX_WITH_LEN, parseTags } from '../utils/tags';
import { restoreTransaction, saveTransaction, softDeleteTransaction } from '../app/mutations';
import { appendSpoken, useSpeech } from './speech';
import { commitDrafts, patchDraft, processQuickAdd, requestQuickAdd } from '../app/quickAdd';
import { ImageError, prepareImage } from '../app/image';
import type { PreparedImage } from '../app/image';
import type { Answer, Draft, QuickAddResult } from '../app/quickAdd';
import { evaluateGatekeeper, resolveJarForCategory } from '../utils/accountingEngine';
import type { GatekeeperResult } from '../utils/accountingEngine';
import { parseVndAmount, formatVnd } from '../utils/moneyParser';
import { isConfigured } from '../app/api';
import { runner, store, useApp, useUi } from './ctx';
import { Money, Sheet } from './kit';
import { CatIcon } from './icons';
import { dowFull } from './period';
import { addDays } from '../utils/dateUtils';

const JAR_NAME: Record<JarId, string> = { jar_fixed: 'Cố định', jar_guilt: 'Hưởng thụ' };
const TYPES: Array<[TxType, string]> = [['EXPENSE', 'Khoản chi'], ['INCOME', 'Khoản thu'], ['TRANSFER', 'Chuyển ví'], ['ADVANCE', 'Ứng']];

export function GatekeeperNote({ gk, amount }: { gk: GatekeeperResult; amount: number }) {
  return (
    <div className="card-sm glass-1 flex flex-col gap-2" role="alert" style={{ borderColor: 'var(--error-bar)' }}>
      <div className="flex items-center gap-2 c-danger" style={{ fontWeight: 600 }}><TriangleAlert size={18} strokeWidth={1.75} /> Chi ngoài kế hoạch</div>
      {gk.triggers.includes('THRESHOLD') && <div className="t-small">Khoản <Money amount={amount} /> từ ngưỡng cảnh báo.</div>}
      {gk.triggers.includes('OVER_LIMIT') && <div className="t-small">Vượt hạn mức hũ <Money amount={gk.overage} /> (còn lại trước khi chi: <Money amount={gk.jarRemainingBefore ?? 0} />).</div>}
      <div className="t-small">Lùi ngày đạt vốn kinh doanh: <b>{gk.delayBizDays === 'KHÔNG_TÍNH_ĐƯỢC' ? 'chưa tính được (chưa đặt mức góp)' : `${gk.delayBizDays} ngày`}</b>.</div>
      {gk.travelGap !== null && <div className="t-small">Hụt quỹ du lịch cho chuyến sắp tới: <b><Money amount={gk.travelGap} /></b>.</div>}
      <div className="t-cap c-sec">Hãy tự hỏi: khoản này trích từ hũ nào, và có làm lùi kế hoạch không? Quyết định cuối là của bạn.</div>
    </div>
  );
}

export function EntrySheet({ editing, onClose }: { editing?: Transaction; onClose: () => void }) {
  const { core } = useApp();
  const [ai, setAi] = useState<null | { photo: boolean }>(null);
  const [carry, setCarry] = useState('');
  return (
    <>
      <Sheet title={editing ? 'Sửa giao dịch' : 'Thêm giao dịch'} onClose={onClose} lead>
        <Manual key={carry} editing={editing} initialNote={carry} onClose={onClose} onAi={(photo) => setAi({ photo })} />
        {core.data.wallets.length === 0 && <p className="err-text">Chưa có ví nào. Thêm ví ở Thiết lập trước khi ghi.</p>}
      </Sheet>
      {ai && (
        <Sheet title="Thêm giao dịch bằng AI" onClose={() => setAi(null)} lead>
          <QuickAdd photo={ai.photo} onClose={onClose} onManual={(t) => { setCarry(t); setAi(null); }} />
        </Sheet>
      )}
    </>
  );
}

export function CategorySheet({ list, type, value, onPick, onClose }: { list: Array<{ name: string; label: string }>; type: TxType; value: string; onPick: (c: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const shown = list.filter((c) => !needle || c.label.toLowerCase().includes(needle));
  return (
    <Sheet title="Chọn nhóm" onClose={onClose}>
      <div className="field"><label htmlFor="catq" className="sr">Tìm nhóm</label><div style={{ position: 'relative' }}><Search size={18} strokeWidth={1.75} style={{ position: 'absolute', left: 16, top: 17 }} aria-hidden="true" /><input id="catq" className="input" style={{ paddingLeft: 44 }} placeholder="Tìm nhóm" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
      <div className="hairline mt-2" style={{ maxHeight: '50vh', overflowY: 'auto' }}>
        {shown.length === 0 ? <p className="t-small c-sec">Không có nhóm nào khớp. Thêm nhóm mới ở Tài khoản, mục Nhóm.</p> : shown.map((c) => (
          <button key={c.name} className="row" onClick={() => onPick(c.name)} aria-pressed={value === c.name}><div className="ico"><CatIcon category={c.name} type={type} /></div><span className="flex-1 text-left">{c.label}</span></button>))}
      </div>
    </Sheet>
  );
}

function WalletSheet({ title, wallets, value, onPick, onClose }: { title: string; wallets: Array<{ id: string; name: string; type: string }>; value: string; onPick: (id: string) => void; onClose: () => void }) {
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="hairline">{wallets.map((w) => (
        <button key={w.id} className="row" style={{ minHeight: 52 }} onClick={() => { onPick(w.id); onClose(); }} aria-pressed={value === w.id}>
          <div className="ico"><WalletIcon size={20} strokeWidth={1.75} aria-hidden="true" /></div><span className="flex-1 text-left" style={{ fontWeight: 600 }}>{w.name}</span>{value === w.id && <Check size={20} strokeWidth={2} aria-label="Đang chọn" />}
        </button>))}</div>
    </Sheet>
  );
}

/** Một dòng của biểu mẫu kiểu Money Lover: biểu tượng, nhãn nhỏ, giá trị, mũi tên. */
function FormRow({ icon, label, value, onClick, placeholder }: { icon: React.ReactNode; label: string; value?: string; onClick: () => void; placeholder?: string }) {
  return (
    <button type="button" className="row" style={{ minHeight: 56 }} onClick={onClick} aria-label={`${label}: ${value || placeholder || ''}`}>
      <div className="ico">{icon}</div>
      <div className="flex-1 min-w-0 text-left"><div className="t-cap c-muted">{label}</div><div className="truncate" style={{ fontWeight: 600, color: value ? undefined : 'var(--text-muted)' }}>{value || placeholder}</div></div>
      <ChevronRight size={18} strokeWidth={1.75} className="c-muted" aria-hidden="true" />
    </button>
  );
}

function Manual({ editing, initialNote, onClose, onAi }: { editing?: Transaction; initialNote: string; onClose: () => void; onAi: (photo: boolean) => void }) {
  const { core, settings } = useApp();
  const { toast } = useUi();
  const d = core.data;
  const today = store.today();
  const wallets = d.wallets.filter((w) => !w.isDeleted && !w.isArchived);
  const defaultWallet = wallets.find((w) => w.id === d.config.defaultWalletId) ?? wallets.find((w) => w.includeInNetWorth) ?? wallets[0];

  const [type, setType] = useState<TxType>(editing?.type ?? 'EXPENSE');
  const [amountText, setAmountText] = useState(editing ? String(editing.amount) : '');
  const [category, setCategory] = useState(editing?.category ?? '');
  const [walletId, setWalletId] = useState(editing?.walletId ?? defaultWallet?.id ?? '');
  const [toWalletId, setToWalletId] = useState(editing?.toWalletId ?? '');
  const [jarOverride, setJarOverride] = useState<JarId | undefined>(editing?.jarId);
  const [travel, setTravel] = useState(editing?.fundId === 'fund_travel');
  const [date, setDate] = useState(editing?.date ?? today);
  const [note, setNote] = useState(editing?.note ?? initialNote);
  const [tagText, setTagText] = useState(editing?.tags ? parseTags(editing.tags).map((g) => `#${g}`).join(' ') : '');
  const [withWho, setWithWho] = useState(editing?.withWho ?? '');
  const [excl, setExcl] = useState(!!editing?.excludeFromReport);
  const [more, setMore] = useState(!!(editing?.tags || editing?.withWho || editing?.excludeFromReport));
  const [errors, setErrors] = useState<string[]>([]);
  const [pad, setPad] = useState(!editing);
  const [gk, setGk] = useState<GatekeeperResult | null>(null);
  const knownTags = useMemo(() => allTags(d.transactions).slice(0, 12), [d.transactions]);
  const curTags = parseTags(tagText);
  const toggleTag = (g: string) => setTagText((curTags.includes(g) ? curTags.filter((x) => x !== g) : [...curTags, g]).map((x) => `#${x}`).join(' '));

  const isExpr = /[+×÷*/]|(^|[^\s])\s*-\s*\S|\d\s*x\s*\d/i.test(amountText.trim().replace(/^-/, ''));
  const parsed = amountText.trim() === '' ? null : isExpr ? evalAmountExpr(amountText) : parseVndAmount(amountText);
  const amount = parsed?.kind === 'OK' ? parsed.amount : 0;
  const wallet = wallets.find((w) => w.id === walletId);
  const isBiz = wallet?.type === 'BUSINESS';
  const [catSheet, setCatSheet] = useState(false);
  const [walletSheet, setWalletSheet] = useState<null | 'from' | 'to'>(null);
  const allCats = useMemo(() => (type === 'INCOME' || type === 'EXPENSE' ? pickerCategories(d, type, settings.recentCategories, category) : []), [d, type, settings.recentCategories, category]);
  const cats = allCats.slice(0, 8);
  const freq = useMemo(() => (type === 'INCOME' || type === 'EXPENSE' ? frequentAmounts(d.transactions, category, type, today) : []), [d.transactions, category, type, today]);
  const appendKey = (k: string) => {
    setAmountText((t) => {
      if (k === 'C') return '';
      if (k === '⌫') return t.slice(0, -1);
      if ('+-×÷'.includes(k)) return t === '' ? t : /[+\-×÷]$/.test(t) ? t.slice(0, -1) + k : t + k; // đổi dấu nếu bấm liền hai dấu
      if (k === 'k' && (t === '' || /[+\-×÷k]$/.test(t))) return t;
      return t + k;
    });
    setErrors([]);
  };

  const autoJar = type === 'EXPENSE' && !isBiz && !travel && category ? resolveJarForCategory(category, amount || 1, d.config) ?? inferJar(d, category) : undefined;
  const jarId: JarId | undefined = type === 'EXPENSE' && !isBiz && !travel ? jarOverride ?? autoJar : undefined;

  const build = (): Transaction => ({
    id: editing?.id ?? newId('t'), date, type, amount, category: category || (type === 'TRANSFER' ? 'Chuyển ví nội bộ' : 'Cho mượn'), // thu/chi bắt buộc chọn nhóm có sẵn, không tự tạo nhóm
    walletId, toWalletId: type === 'TRANSFER' ? toWalletId || undefined : undefined,
    jarId, fundId: type === 'EXPENSE' && travel && !isBiz ? 'fund_travel' : undefined,
    tripId: type === 'EXPENSE' && travel ? editing?.tripId ?? d.trips.filter((t) => !t.isDeleted && t.status !== 'DONE').sort((a, b) => (a.startDate < b.startDate ? -1 : 1))[0]?.id : undefined,
    note: note.trim().slice(0, 200), source: editing?.source ?? 'MANUAL',
    ...(excl ? { excludeFromReport: true } : {}), ...(formatTags(curTags) ? { tags: formatTags(curTags) } : {}), ...(cleanWith(withWho) ? { withWho: cleanWith(withWho) } : {}), importBatchId: editing?.importBatchId, settlesId: editing?.settlesId,
    syncStatus: 'PENDING', createdAt: editing?.createdAt ?? store.nowIso(), updatedAt: store.nowIso(), isDeleted: false,
  });

  const save = (skipGk = false) => {
    const t = build();
    if (!skipGk && type === 'EXPENSE' && !isBiz && !editing) {
      const g = evaluateGatekeeper(d, { amount, jarId: t.jarId, today, tripId: t.tripId });
      if (g.triggers.length) { setGk(g); return; }
    }
    const r = saveTransaction(store.getState().core, t, today, store.nowIso());
    if (!r.ok) { setErrors(r.issues.filter((i) => i.severity === 'ERROR').map((i) => i.message)); setGk(null); return; }
    store.commit(r.core);
    if (category && !settings.recentCategories.slice(0, 1).includes(category)) store.updateSettings({ recentCategories: [category, ...settings.recentCategories.filter((c) => c !== category)].slice(0, 8) });
    runner.requestSoon();
    toast(editing ? 'Đã cập nhật' : 'Đã ghi');
    onClose();
  };
  const del = () => {
    if (!editing) return;
    store.update((c) => softDeleteTransaction(c, editing.id, store.nowIso()));
    runner.requestSoon();
    toast('Đã xóa giao dịch', () => { store.update((c) => restoreTransaction(c, editing.id, store.nowIso())); runner.requestSoon(); });
    onClose();
  };

  useEffect(() => { if (gk) document.getElementById('gk-note')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [gk]);
  useEffect(() => { if (editing) return undefined; const id = setTimeout(() => document.getElementById('amt')?.focus(), 60); return () => clearTimeout(id); }, [editing]);
  const canSave = amount > 0 && !!walletId && (type !== 'TRANSFER' || !!toWalletId) && ((type !== 'EXPENSE' && type !== 'INCOME') || !!category);
  const catIcon = category ? <CatIcon category={category} type={type} /> : <CatIcon category="" type={type} />;
  const shownAmount = /^\d+$/.test(amountText) ? amountText.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : amountText;
  const needCat = type === 'EXPENSE' || type === 'INCOME';
  return (
    <div className="flex flex-col gap-3">
      <section className="mlc hairline" style={{ padding: '2px 14px 2px' }} aria-label="Chi tiết giao dịch">
        <div style={{ padding: '10px 0' }}>
          <div className="seg-sm" role="tablist" aria-label="Loại giao dịch">
            {TYPES.map(([t, l]) => <button key={t} type="button" role="tab" aria-selected={type === t} onClick={() => { setType(t); setCategory(''); setJarOverride(undefined); setErrors([]); }}>{l}</button>)}
          </div>
        </div>
        <FormRow icon={<WalletIcon size={20} strokeWidth={1.75} />} label={type === 'TRANSFER' ? 'Từ ví' : 'Ví'} value={wallet?.name} placeholder="Chọn ví" onClick={() => setWalletSheet('from')} />
        {type === 'TRANSFER' && <FormRow icon={<WalletIcon size={20} strokeWidth={1.75} />} label="Đến ví" value={wallets.find((w) => w.id === toWalletId)?.name} placeholder="Chọn ví đích" onClick={() => setWalletSheet('to')} />}
        <div className="row" style={{ minHeight: 76 }}>
          <span className="t-small c-sec" style={{ fontWeight: 700, width: 40, flex: 'none', textAlign: 'center', border: '1px solid var(--border)', borderRadius: 8, padding: '4px 0' }}>VND</span>
          <div className="flex-1 min-w-0">
            <label htmlFor="amt" className="t-cap c-muted">Số tiền</label>
            <input id="amt" className={`kbd ${parsed && parsed.kind !== 'OK' ? 'err' : ''}`} style={{ width: '100%', border: 0, background: 'transparent', outline: 'none', fontSize: 30, fontWeight: 700, padding: 0, display: 'block' }} inputMode="none" autoComplete="off" placeholder="0" value={shownAmount} onFocus={() => setPad(true)} onClick={() => setPad(true)} onChange={(e) => { setAmountText(e.target.value.replace(/,/g, '')); setErrors([]); }} />
          </div>
          {amountText && <button type="button" className="ibtn" aria-label="Xóa số tiền" onClick={() => { setAmountText(''); setPad(true); }}><X size={18} strokeWidth={1.75} /></button>}
        </div>
        {needCat && <FormRow icon={catIcon} label="Nhóm" value={category} placeholder="Chọn nhóm" onClick={() => setCatSheet(true)} />}
        <div className="row" style={{ minHeight: 56 }}>
          <div className="ico"><Pencil size={20} strokeWidth={1.75} aria-hidden="true" /></div>
          <div className="flex-1 min-w-0"><label htmlFor="nt" className="t-cap c-muted">Ghi chú</label><input id="nt" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Tùy chọn" style={{ width: '100%', border: 0, background: 'transparent', outline: 'none', fontWeight: 600, fontSize: 16, padding: 0, display: 'block', color: 'var(--text-primary)' }} /></div>
        </div>
        <div className="row" style={{ minHeight: 56 }}>
          <div className="ico"><CalendarDays size={20} strokeWidth={1.75} aria-hidden="true" /></div>
          <button type="button" className="ibtn" aria-label="Ngày trước" onClick={() => setDate(addDays(date, -1))}><ChevronLeft size={20} strokeWidth={1.75} /></button>
          <label className="flex-1 text-center" style={{ position: 'relative', fontWeight: 700, color: 'var(--accent-text)', minHeight: 44, display: 'grid', placeItems: 'center' }}>{dowFull(date)}, {date.slice(8)}/{date.slice(5, 7)}/{date.slice(0, 4)}
            <input id="dt" type="date" aria-label="Chọn ngày" max={today} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0 }} />
          </label>
          <button type="button" className="ibtn" aria-label="Ngày sau" disabled={date >= today} onClick={() => setDate(addDays(date, 1) > today ? today : addDays(date, 1))}><ChevronRight size={20} strokeWidth={1.75} /></button>
        </div>
      </section>
      <div className="t-cap" style={{ minHeight: 16, marginTop: -6, padding: '0 6px' }}>
        {parsed?.kind === 'OK' && <span className="c-sec">= {formatVnd(parsed.amount)}{'needsConfirm' in parsed && parsed.needsConfirm ? ' · kiểm tra: củ = triệu, lít = trăm nghìn' : ''}</span>}
        {parsed && parsed.kind !== 'OK' && 'reason' in parsed && <span className="err-text">{parsed.reason}</span>}
      </div>
      <section className="mlc" style={{ padding: '2px 14px' }}>
        <div className="row" style={{ minHeight: 56 }}>
          <div className="ico"><Users size={20} strokeWidth={1.75} aria-hidden="true" /></div>
          <input id="wh" aria-label="Với" maxLength={MAX_WITH_LEN} value={withWho} onChange={(e) => setWithWho(e.target.value)} placeholder="Với" autoComplete="off" style={{ flex: 1, minWidth: 0, border: 0, background: 'transparent', outline: 'none', fontWeight: 600, fontSize: 16, color: 'var(--text-primary)' }} />
        </div>
      </section>
      {needCat && cats.length > 0 && (
        <div className="scroll-x" role="group" aria-label="Nhóm hay dùng">
          {cats.slice(0, 6).map((c) => <button key={c.name} className="chip" aria-pressed={category === c.name} onClick={() => { setCategory(c.name); setJarOverride(undefined); }}><CatIcon category={c.name} type={type} size={16} />{c.label}</button>)}
        </div>
      )}
      {catSheet && <CategorySheet list={allCats} type={type} value={category} onPick={(c) => { setCategory(c); setJarOverride(undefined); setCatSheet(false); }} onClose={() => setCatSheet(false)} />}
      {walletSheet && <WalletSheet title={walletSheet === 'from' ? (type === 'TRANSFER' ? 'Từ ví' : 'Chọn ví') : 'Đến ví'} wallets={walletSheet === 'from' ? wallets : wallets.filter((w) => w.id !== walletId)} value={walletSheet === 'from' ? walletId : toWalletId} onPick={(id) => { if (walletSheet === 'from') { setWalletId(id); if (id === toWalletId) setToWalletId(''); } else setToWalletId(id); }} onClose={() => setWalletSheet(null)} />}
      {type === 'EXPENSE' && !isBiz && (
        <div className="field"><span className="lbl">Nơi chịu chi</span>
          <div className="scroll-x" role="group" aria-label="Hũ hoặc quỹ">
            {(['jar_fixed', 'jar_guilt'] as JarId[]).map((j) => <button key={j} className="chip" aria-pressed={!travel && jarId === j} onClick={() => { setTravel(false); setJarOverride(j); }}>Hũ {JAR_NAME[j]}{!travel && !jarOverride && autoJar === j ? ' · tự chọn' : ''}</button>)}
            <button className="chip" aria-pressed={travel} onClick={() => setTravel(!travel)}>Quỹ du lịch</button>
          </div>
        </div>
      )}
      <button type="button" className="chip self-start" aria-expanded={more} onClick={() => setMore(!more)}><ChevronDown size={16} strokeWidth={1.75} style={{ transform: more ? 'rotate(180deg)' : undefined }} />Thêm chi tiết</button>
      {more && (
        <div className="flex flex-col gap-3">
          <div className="field"><label htmlFor="tg">Nhãn (#)</label><input id="tg" className="input" autoComplete="off" placeholder={`#sinhnhat #congtac (tối đa ${MAX_TAGS})`} value={tagText} onChange={(e) => setTagText(e.target.value)} />
            {knownTags.length > 0 && <div className="scroll-x" role="group" aria-label="Nhãn đã dùng">{knownTags.map((g) => <button key={g} type="button" className="chip" aria-pressed={curTags.includes(g)} onClick={() => toggleTag(g)}>#{g}</button>)}</div>}
          </div>
          <div className="field"><div className="scroll-x"><button type="button" className="chip" aria-pressed={excl} onClick={() => setExcl(!excl)}>Không tính vào báo cáo</button></div>
            {excl && <div className="t-cap c-sec">Số dư ví, hũ và quỹ vẫn tính khoản này. Chỉ báo cáo Thu/Chi, biểu đồ và so sánh bỏ qua.</div>}</div>
        </div>
      )}
      {errors.length > 0 && <div role="alert" className="err-text">{errors.map((e) => <div key={e}>{e}</div>)}</div>}
      {gk && <div id="gk-note"><GatekeeperNote gk={gk} amount={amount} /></div>}
      <div className="dock">
        {gk ? (
          <div className="flex gap-3"><button className="btn flex-1" onClick={() => save(true)}>Vẫn ghi</button><button className="btn btn-glass flex-1" onClick={() => setGk(null)}>Sửa</button></div>
        ) : (
          <>
            {pad && freq.length > 0 && <div className="scroll-x" role="group" aria-label="Số tiền hay dùng">{freq.map((f) => <button key={f} type="button" className="chip" aria-label={`Số tiền hay dùng ${formatVnd(f)}`} onClick={() => { setAmountText(String(f)); setErrors([]); }}>{formatVnd(f)}</button>)}</div>}
            {pad && <Keypad onKey={(k) => (k === 'XONG' ? setPad(false) : appendKey(k))} />}
            <div className="flex items-center gap-2">
              {editing && <button className="btn btn-glass btn-icon" aria-label="Xóa giao dịch" onClick={del}><Trash2 size={20} strokeWidth={1.75} /></button>}
              <button className="btn flex-1" disabled={!canSave} onClick={() => save()}>Lưu</button>
              {!editing && <>
                <button type="button" className="btn btn-glass btn-icon" aria-label="Thêm giao dịch bằng AI" onClick={() => onAi(false)}><Sparkles size={20} strokeWidth={1.75} /></button>
                <button type="button" className="btn btn-glass btn-icon" aria-label="Thêm giao dịch bằng ảnh" onClick={() => onAi(true)}><Camera size={20} strokeWidth={1.75} /></button>
              </>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const KEY_LABEL: Record<string, string> = { C: 'Xóa hết', '÷': 'Chia', '×': 'Nhân', '-': 'Trừ', '+': 'Cộng', '⌫': 'Xóa ký tự cuối', k: 'Nghìn', XONG: 'Xong' };
/** Bàn phím số tiền kiểu Money Lover: C ÷ × ⌫ / 7 8 9 − / 4 5 6 + / 1 2 3 XONG / 0 000 k. Không bật bàn phím điện thoại, ra số nhanh bằng ngón cái. */
function Keypad({ onKey }: { onKey: (k: string) => void }) {
  const keys: Array<[string, React.ReactNode, string]> = [
    ['C', 'C', 'op'], ['÷', '÷', 'op'], ['×', '×', 'op'], ['⌫', <Delete key="d" size={20} strokeWidth={1.75} />, 'op'],
    ['7', '7', ''], ['8', '8', ''], ['9', '9', ''], ['-', '−', 'op'],
    ['4', '4', ''], ['5', '5', ''], ['6', '6', ''], ['+', '+', 'op'],
    ['1', '1', ''], ['2', '2', ''], ['3', '3', ''], ['XONG', 'XONG', 'done'],
    ['0', '0', ''], ['000', '000', ''], ['k', 'k', ''],
  ];
  return (
    <div className="kp" role="group" aria-label="Bàn phím số tiền">
      {keys.map(([k, label, cls]) => <button key={k} type="button" className={`kp-k ${cls}`} aria-label={KEY_LABEL[k] ?? k} onClick={() => onKey(k)}>{label}</button>)}
    </div>
  );
}

function QuickAdd({ photo, onClose, onManual }: { photo: boolean; onClose: () => void; onManual: (text: string) => void }) {
  const { core, settings } = useApp();
  const { toast } = useUi();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [raw, setRaw] = useState<Parameters<typeof processQuickAdd>[0] | null>(null);
  const [answers, setAnswers] = useState<Record<number, Answer>>({});
  const [patches, setPatches] = useState<Record<number, Partial<Transaction>>>({});
  const speech = useSpeech((t) => setText((prev) => appendSpoken(prev, t)));
  const [img, setImg] = useState<PreparedImage | null>(null);
  const [imgBusy, setImgBusy] = useState(false);
  const [photoMenu, setPhotoMenu] = useState(photo);
  const imgRef = useRef<PreparedImage | null>(null);
  const cam = useRef<HTMLInputElement>(null); const pick = useRef<HTMLInputElement>(null);
  const dropImg = () => { if (imgRef.current) URL.revokeObjectURL(imgRef.current.previewUrl); imgRef.current = null; setImg(null); };
  useEffect(() => () => { if (imgRef.current) URL.revokeObjectURL(imgRef.current.previewUrl); }, []);
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setErr(''); setImgBusy(true);
    try { const p = await prepareImage(f); dropImg(); imgRef.current = p; setImg(p); setRaw(null); }
    catch (e) { setErr(e instanceof ImageError ? e.message : 'Không xử lý được ảnh.'); }
    finally { setImgBusy(false); }
  };
  const today = store.today();
  const online = typeof navigator === 'undefined' || navigator.onLine;
  const ready = isConfigured(settings) && online;

  const result: QuickAddResult | null = useMemo(() => {
    if (!raw) return null;
    const r = processQuickAdd(raw, core.data, { today, now: store.nowIso(), answers });
    return { ...r, drafts: r.drafts.map((dr) => (patches[dr.index] ? patchDraft(dr, patches[dr.index]!, core.data, today) : dr)) };
  }, [raw, core.data, answers, patches, today]);

  const canSend = ready && !busy && !imgBusy && (!!text.trim() || !!img);
  const analyze = async () => {
    if (!canSend) return;
    setBusy(true); setErr(''); setRaw(null); setAnswers({}); setPatches({});
    const res = await requestQuickAdd(settings, core.data, text, undefined, img ?? undefined);
    setBusy(false); dropImg();   // ảnh chỉ sống trong bộ nhớ đến lúc gửi xong
    if (!res.ok) { setErr(res.error.message); return; }
    setRaw(res.data);
  };
  const confirm = () => {
    if (!result) return;
    const r = commitDrafts(store.getState().core, result.drafts, today, store.nowIso());
    store.commit(r.core); runner.requestSoon();
    toast(`Đã ghi ${r.written} giao dịch`);
    onClose();
  };
  const nReady = result?.drafts.filter((x) => x.status === 'READY').length ?? 0;
  const nBlocked = (result?.drafts.length ?? 0) - nReady;

  return (
    <div className="flex flex-col gap-4">
      {!result && (
        <div className="text-center flex flex-col items-center gap-2" style={{ padding: '4px 8px 0' }}>
          <Sparkles size={40} strokeWidth={1.5} style={{ color: 'var(--accent)' }} aria-hidden="true" />
          <div className="t-small c-sec">Diễn đạt như nói chuyện với một người bạn. AI chỉ xếp vào nhóm và ví có sẵn trong app, bạn kiểm tra rồi bấm Xác nhận mới ghi sổ.</div>
          <div className="t-small c-sec">Thử nhập “Hôm nay ăn phở 50k, đổ xăng 100k trả tiền mặt”</div>
        </div>
      )}
      <div className="mlc pd flex flex-col gap-2">
        <label htmlFor="qa" className="sr">Nội dung giao dịch</label>
        <textarea id="qa" maxLength={300} rows={2} placeholder="Hôm nay bạn đã chi tiêu bao nhiêu?" value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void analyze(); } }}
          style={{ width: '100%', border: 0, outline: 'none', background: 'transparent', resize: 'none', fontSize: 18, color: 'var(--text-primary)', fontFamily: 'inherit' }} />
        {img && (
          <div className="flex items-start gap-3 fade-in">
            <img src={img.previewUrl} alt="Ảnh sẽ gửi cho AI đọc" style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 12, flex: 'none' }} />
            <div className="flex-1 min-w-0 t-cap c-sec">Ảnh được thu nhỏ trên máy rồi gửi AI đọc, không lưu ở đâu. Hãy che số thẻ, số tài khoản và tên người trước khi chụp.</div>
            <button className="ibtn" type="button" aria-label="Bỏ ảnh" onClick={dropImg}><X size={18} strokeWidth={1.75} /></button>
          </div>)}
        <div className="flex items-center gap-2">
          <button className="ibtn" type="button" aria-label="Xóa nội dung" disabled={!text && !raw} onClick={() => { setText(''); setRaw(null); setErr(''); dropImg(); }}><X size={18} strokeWidth={1.75} /></button>
          <div className="t-cap c-muted flex-1 truncate" role="status" aria-live="polite">{speech.listening ? (speech.interim || 'Đang nghe, hãy nói…') : imgBusy ? 'Đang thu nhỏ ảnh…' : `${text.length}/300`}</div>
          {speech.supported && <button className="ibtn" type="button" aria-label={speech.listening ? 'Dừng nghe' : 'Nói để nhập'} aria-pressed={speech.listening} onClick={speech.listening ? speech.stop : speech.start}>{speech.listening ? <MicOff size={18} strokeWidth={1.75} /> : <Mic size={18} strokeWidth={1.75} />}</button>}
          <button className="ibtn" type="button" aria-label="Thêm giao dịch bằng ảnh" disabled={imgBusy} onClick={() => setPhotoMenu(true)}><Camera size={18} strokeWidth={1.75} /></button>
          <button className="ibtn" type="button" aria-label={busy ? 'Đang phân tích' : 'Gửi cho AI'} disabled={!canSend} onClick={() => void analyze()} style={canSend ? { background: 'var(--btn-bg)', color: 'var(--btn-fg)', borderColor: 'transparent' } : undefined}><Send size={18} strokeWidth={1.75} /></button>
        </div>
        {speech.error && <div className="err-text" role="alert">{speech.error}</div>}
        <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
        <input ref={pick} type="file" accept="image/*" hidden onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {speech.supported && !result && <div className="t-cap c-muted">Nói: trình duyệt gửi âm thanh cho Google hoặc Apple để đổi thành chữ. App chỉ nhận chữ, không lưu âm thanh.</div>}
      {!ready && (
        <div className="mlc pd flex items-center gap-3"><WifiOff size={18} strokeWidth={1.75} /><div className="t-small flex-1">{!isConfigured(settings) ? 'Chưa nhập Web App URL và APP_SECRET ở Cài đặt.' : 'Đang offline: AI tắt.'}</div></div>
      )}
      {busy && <div className="t-small c-sec text-center" role="status">Đang phân tích…</div>}
      {err && <div className="err-text" role="alert">{err}</div>}
      {text.trim() && <button className="btn btn-glass" type="button" onClick={() => onManual(text)}>Nhập tay nội dung này</button>}
      {result?.empty && <div className="t-small c-sec">Không tìm thấy giao dịch trong nội dung này.</div>}
      {result?.extraNote && <div className="t-small c-warning">{result.extraNote}</div>}
      {result?.drafts.map((dr) => (
        <DraftCard key={dr.index} draft={dr} onAnswer={(a) => setAnswers((x) => ({ ...x, [dr.index]: a }))} onPatch={(p) => setPatches((x) => ({ ...x, [dr.index]: { ...x[dr.index], ...p } }))} />
      ))}
      {result && !result.empty && (
        <div className="dock">
          {nBlocked > 0 && <div className="t-cap c-sec text-center">{nBlocked} giao dịch cần chọn nhóm, ví hoặc trả lời câu hỏi trước khi ghi.</div>}
          <button className="btn" disabled={nReady === 0} onClick={confirm}>Xác nhận {nReady} giao dịch</button>
        </div>
      )}
      {photoMenu && (
        <Sheet title="Thêm giao dịch bằng ảnh" onClose={() => setPhotoMenu(false)}>
          <div className="flex flex-col gap-2">
            <button className="btn btn-glass" type="button" onClick={() => { setPhotoMenu(false); pick.current?.click(); }}><ImagePlus size={18} strokeWidth={1.75} />Mở Thư viện ảnh</button>
            <button className="btn btn-glass" type="button" onClick={() => { setPhotoMenu(false); cam.current?.click(); }}><Camera size={18} strokeWidth={1.75} />Mở Máy ảnh</button>
            <button className="btn btn-glass" type="button" onClick={() => setPhotoMenu(false)}>Huỷ</button>
          </div>
        </Sheet>
      )}
    </div>
  );
}

function DraftCard({ draft, onAnswer, onPatch }: { draft: Draft; onAnswer: (a: Answer) => void; onPatch: (p: Partial<Transaction>) => void }) {
  const { core, settings } = useApp();
  const d = core.data;
  const [sheet, setSheet] = useState<null | 'cat' | 'wallet' | 'to'>(null);
  const [amtText, setAmtText] = useState<string | null>(null);
  const wallets = d.wallets.filter((x) => !x.isDeleted && !x.isArchived);
  const w = (id?: string) => d.wallets.find((x) => x.id === id)?.name ?? '';
  const main = draft.txs[draft.txs.length - 1];
  const editable = !!main && draft.kind === 'TX';
  const catType = main?.type === 'INCOME' ? 'INCOME' : 'EXPENSE';
  const needsCat = editable && (main!.type === 'EXPENSE' || main!.type === 'INCOME');
  const amount = main?.amount ?? draft.fundMove?.amount ?? 0;
  const needsJar = draft.status === 'NEEDS_INPUT' && main?.type === 'EXPENSE' && !!main.category && !main.jarId && !main.fundId && draft.issues.some((i) => i.code === 'V4');
  const typeName = main ? (main.type === 'TRANSFER' ? 'Chuyển' : main.type === 'INCOME' ? 'Thu' : main.type === 'ADVANCE' ? 'Ứng' : 'Chi') : '';
  const title = draft.fundMove ? `${draft.fundMove.direction === 'IN' ? 'Góp' : 'Rút'} ${FUND_NAMES[draft.fundMove.fundId].toLowerCase()}` : main ? main.category : draft.raw.category;
  const commitAmount = () => {
    if (amtText === null) return;
    const p = parseVndAmount(amtText);
    if (p.kind === 'OK' && p.amount > 0) onPatch({ amount: p.amount });
    setAmtText(null);
  };
  const hidden = needsJar || (editable && needsCat && !main!.category) ? 'V4' : '';
  return (
    <div className="mlc pd flex flex-col gap-2 fade-in" style={draft.status === 'BLOCKED' ? { borderColor: 'var(--error-bar)' } : undefined}>
      <div className="flex items-center gap-3">
        <div className="ico"><CatIcon category={title} type={main?.type} /></div>
        <div className="flex-1 min-w-0">
          {needsCat ? (
            <button type="button" className="bg-transparent border-0 p-0 text-left inline-flex items-center gap-1" style={{ fontWeight: 600, color: main!.category ? undefined : 'var(--text-muted)' }} aria-label={`Nhóm: ${main!.category || 'chưa chọn'}. Đổi nhóm`} onClick={() => setSheet('cat')}>{main!.category || 'Chọn nhóm'}<ChevronRight size={16} strokeWidth={1.75} className="c-muted" aria-hidden="true" /></button>
          ) : <div style={{ fontWeight: 600 }}>{title}</div>}
          <div className="t-cap c-muted">{draft.fundMove ? 'Góp/rút quỹ, không đổi số dư ví' : `${typeName}${main?.jarId ? ` · Hũ ${JAR_NAME[main.jarId]}` : ''}${main?.fundId ? ' · Quỹ du lịch' : ''}`}</div>
        </div>
        {editable ? (
          <input aria-label="Số tiền" className="kbd" inputMode="decimal" autoComplete="off" value={amtText ?? formatVnd(amount).replace(/đ$/, '')} onFocus={(e) => { setAmtText(String(amount)); e.currentTarget.select(); }} onChange={(e) => setAmtText(e.target.value)} onBlur={commitAmount} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            style={{ width: 118, textAlign: 'right', border: 0, borderBottom: '1px dashed var(--hairline)', background: 'transparent', outline: 'none', fontSize: 18, fontWeight: 700, color: 'var(--text-primary)' }} />
        ) : amount > 0 ? <Money amount={amount} /> : null}
      </div>
      {editable && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="chip" aria-label={`Ví: ${w(main!.walletId)}. Đổi ví`} onClick={() => setSheet('wallet')}><WalletIcon size={14} strokeWidth={1.75} />{w(main!.walletId) || 'Chọn ví'}</button>
          {main!.type === 'TRANSFER' && <button type="button" className="chip" aria-label={`Ví đích: ${w(main!.toWalletId) || 'chưa chọn'}`} onClick={() => setSheet('to')}>→ {w(main!.toWalletId) || 'Chọn ví đích'}</button>}
          <label className="chip" style={{ position: 'relative' }}><CalendarDays size={14} strokeWidth={1.75} aria-hidden="true" />{main!.date.slice(8)}/{main!.date.slice(5, 7)}
            <input type="date" aria-label="Đổi ngày" max={store.today()} value={main!.date} onChange={(e) => e.target.value && onPatch({ date: e.target.value })} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0 }} /></label>
        </div>
      )}
      {draft.fundMove && <div className="t-cap c-sec">{w(draft.fundMove.walletId)} · {draft.fundMove.date}</div>}
      {draft.txs.length === 2 && <div className="t-cap c-sec">Cặp ghi sổ: chuyển {w(draft.txs[0]!.walletId)} → {w(draft.txs[0]!.toWalletId)} rồi chi tại ví kinh doanh.</div>}
      {draft.chips.filter((c) => !(editable && needsCat && main!.category && /^(AI gợi ý|Hãy chọn nhóm|AI chưa chắc)/.test(c)) && !(main?.jarId && c.startsWith('Chưa biết nhóm'))).map((c) => <span key={c} className="chip-status chip-warn" style={{ borderRadius: 999, alignSelf: 'flex-start' }}>{c}</span>)}
      {draft.status !== 'READY' && draft.issues.filter((i) => i.code !== hidden && i.code !== 'CAT' && i.code !== 'TO').map((i) => <div key={i.code + i.message} className="err-text">{i.message}</div>)}
      {draft.question && (
        <div className="flex flex-col gap-2"><div className="t-small" style={{ fontWeight: 600 }}>{draft.question.text}</div>
          <div className="flex flex-wrap gap-2">{draft.question.options.map((o) => <button key={o.label} className="chip" onClick={() => onAnswer(o.answer)}>{o.label}</button>)}</div></div>
      )}
      {needsJar && <div className="flex gap-2">{(['jar_fixed', 'jar_guilt'] as JarId[]).map((j) => <button key={j} className="chip" onClick={() => onPatch({ jarId: j })}>Hũ {JAR_NAME[j]}</button>)}</div>}
      {draft.gatekeeper && draft.status === 'READY' && <GatekeeperNote gk={draft.gatekeeper} amount={amount} />}
      {sheet === 'cat' && <CategorySheet list={pickerCategories(d, catType, settings.recentCategories, main?.category)} type={catType} value={main?.category ?? ''} onPick={(c) => { onPatch({ category: c }); setSheet(null); }} onClose={() => setSheet(null)} />}
      {sheet === 'wallet' && <WalletSheet title="Chọn ví" wallets={wallets} value={main?.walletId ?? ''} onPick={(id) => onPatch({ walletId: id })} onClose={() => setSheet(null)} />}
      {sheet === 'to' && <WalletSheet title="Đến ví" wallets={wallets.filter((x) => x.id !== main?.walletId)} value={main?.toWalletId ?? ''} onPick={(id) => onPatch({ toWalletId: id })} onClose={() => setSheet(null)} />}
    </div>
  );
}
