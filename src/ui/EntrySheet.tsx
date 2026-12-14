// FAB: nhập tay ≤ 4 chạm + AI Quick-Add (thẻ xem trước, bấm Xác nhận mới ghi). Gatekeeper chỉ cảnh báo, không từ chối ghi sổ.
import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Camera, Check, ChevronDown, ChevronRight, Delete, ImagePlus, Mic, MicOff, Pencil, Search, Sparkles, Trash2, TriangleAlert, Wallet as WalletIcon, WifiOff, X } from 'lucide-react';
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
import { Money, Seg, Sheet } from './kit';
import { CatIcon } from './icons';
import { dateLong } from './period';

const JAR_NAME: Record<JarId, string> = { jar_fixed: 'Cố định', jar_guilt: 'Hưởng thụ' };
const TYPES: Array<[TxType, string]> = [['EXPENSE', 'Chi'], ['INCOME', 'Thu'], ['TRANSFER', 'Chuyển'], ['ADVANCE', 'Ứng']];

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
  const { core, settings } = useApp();
  const { toast } = useUi();
  const [mode, setMode] = useState<'MANUAL' | 'AI'>('MANUAL');
  const [carry, setCarry] = useState('');
  return (
    <Sheet title={editing ? 'Sửa giao dịch' : 'Thêm giao dịch'} onClose={onClose}>
      {!editing && <div className="mb-3"><Seg label="Cách nhập" value={mode} onChange={setMode} options={[['MANUAL', 'Nhập tay'], ['AI', 'AI Quick-Add']]} /></div>}
      {mode === 'MANUAL' || editing
        ? <Manual key={carry} editing={editing} initialNote={carry} onClose={onClose} />
        : <QuickAdd onClose={onClose} onManual={(t) => { setCarry(t); setMode('MANUAL'); }} />}
      {core.data.wallets.length === 0 && <p className="err-text">Chưa có ví nào. Thêm ví ở Thiết lập trước khi ghi.</p>}
      <span className="sr" aria-live="polite">{settings.theme}{toast.length}</span>
    </Sheet>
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

function Manual({ editing, initialNote, onClose }: { editing?: Transaction; initialNote: string; onClose: () => void }) {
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
  const appendKey = (k: string) => { setAmountText((t) => (k === '⌫' ? t.slice(0, -1) : t + k)); setErrors([]); };

  const autoJar = type === 'EXPENSE' && !isBiz && !travel && category ? resolveJarForCategory(category, amount || 1, d.config) ?? inferJar(d, category) : undefined;
  const jarId: JarId | undefined = type === 'EXPENSE' && !isBiz && !travel ? jarOverride ?? autoJar : undefined;

  const build = (): Transaction => ({
    id: editing?.id ?? newId('t'), date, type, amount, category: category || (type === 'TRANSFER' ? 'Chuyển ví nội bộ' : type === 'ADVANCE' ? 'Cho mượn' : 'Khác'),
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
  const canSave = amount > 0 && !!walletId && (type !== 'TRANSFER' || !!toWalletId);
  const catIcon = category ? <CatIcon category={category} type={type} /> : <CatIcon category="" type={type} />;
  return (
    <div className="flex flex-col gap-3">
      <Seg label="Loại giao dịch" value={type} onChange={(t) => { setType(t); setCategory(''); setJarOverride(undefined); setErrors([]); }} options={TYPES} />
      <section className="mlc hairline" style={{ padding: '2px 14px' }} aria-label="Chi tiết giao dịch">
        <FormRow icon={<WalletIcon size={20} strokeWidth={1.75} />} label={type === 'TRANSFER' ? 'Từ ví' : 'Ví'} value={wallet?.name} placeholder="Chọn ví" onClick={() => setWalletSheet('from')} />
        {type === 'TRANSFER' && <FormRow icon={<WalletIcon size={20} strokeWidth={1.75} />} label="Đến ví" value={wallets.find((w) => w.id === toWalletId)?.name} placeholder="Chọn ví đích" onClick={() => setWalletSheet('to')} />}
        <div className="row" style={{ minHeight: 76 }}>
          <span className="t-small c-sec" style={{ fontWeight: 700, width: 40, flex: 'none', textAlign: 'center' }}>VND</span>
          <div className="flex-1 min-w-0">
            <label htmlFor="amt" className="t-cap c-muted">Số tiền</label>
            <input id="amt" className={`kbd ${parsed && parsed.kind !== 'OK' ? 'err' : ''}`} style={{ width: '100%', border: 0, background: 'transparent', outline: 'none', fontSize: 30, fontWeight: 700, padding: 0, display: 'block' }} inputMode="decimal" autoFocus autoComplete="off" placeholder="0" value={amountText} onChange={(e) => { setAmountText(e.target.value); setErrors([]); }} />
          </div>
        </div>
        {(type === 'EXPENSE' || type === 'INCOME') && <FormRow icon={catIcon} label="Nhóm" value={category} placeholder="Chọn nhóm" onClick={() => setCatSheet(true)} />}
        <div className="row" style={{ minHeight: 56 }}>
          <div className="ico"><Pencil size={20} strokeWidth={1.75} aria-hidden="true" /></div>
          <div className="flex-1 min-w-0"><label htmlFor="nt" className="t-cap c-muted">Ghi chú</label><input id="nt" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Tùy chọn" style={{ width: '100%', border: 0, background: 'transparent', outline: 'none', fontWeight: 600, padding: 0, display: 'block' }} /></div>
        </div>
        <label className="row" style={{ minHeight: 56, position: 'relative' }}>
          <div className="ico"><CalendarDays size={20} strokeWidth={1.75} aria-hidden="true" /></div>
          <div className="flex-1 min-w-0"><div className="t-cap c-muted">Ngày</div><div style={{ fontWeight: 600 }}>{dateLong(date)}</div></div>
          <ChevronRight size={18} strokeWidth={1.75} className="c-muted" aria-hidden="true" />
          <input id="dt" type="date" aria-label="Ngày" max={today} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0 }} />
        </label>
      </section>
      <div className="t-cap" style={{ minHeight: 16, marginTop: -4, padding: '0 6px' }}>
        {parsed?.kind === 'OK' && <span className="c-sec">= {formatVnd(parsed.amount)}{'needsConfirm' in parsed && parsed.needsConfirm ? ' · kiểm tra: củ = triệu, lít = trăm nghìn' : ''}</span>}
        {parsed && parsed.kind !== 'OK' && 'reason' in parsed && <span className="err-text">{parsed.reason}</span>}
      </div>
      <div className="scroll-x" role="group" aria-label="Phím máy tính" style={{ gap: 8 }}>
        {['000', '+', '-', '×', '÷', '⌫'].map((k) => <button key={k} type="button" className="chip" aria-label={k === '⌫' ? 'Xóa ký tự cuối' : k === '-' ? 'Trừ' : k === '+' ? 'Cộng' : k === '×' ? 'Nhân' : k === '÷' ? 'Chia' : 'Thêm 000'} onClick={() => appendKey(k)}>{k === '⌫' ? <Delete size={16} strokeWidth={1.75} /> : k}</button>)}
        {freq.map((f) => <button key={f} type="button" className="chip" aria-label={`Số tiền hay dùng ${formatVnd(f)}`} onClick={() => { setAmountText(String(f)); setErrors([]); }}>{formatVnd(f)}</button>)}
      </div>
      {(type === 'EXPENSE' || type === 'INCOME') && cats.length > 0 && (
        <div className="scroll-x" role="group" aria-label="Danh mục hay dùng">
          {cats.slice(0, 6).map((c) => <button key={c.name} className="chip" aria-pressed={category === c.name} onClick={() => { setCategory(c.name); setJarOverride(undefined); }}><CatIcon category={c.name} type={type} size={16} />{c.label}</button>)}
          {category && !cats.slice(0, 6).some((c) => c.name === category) && <button className="chip" aria-pressed="true"><CatIcon category={category} type={type} size={16} />{category}</button>}
        </div>
      )}
      {catSheet && <CategorySheet list={allCats} type={type} value={category} onPick={(c) => { setCategory(c); setJarOverride(undefined); setCatSheet(false); }} onClose={() => setCatSheet(false)} />}
      {walletSheet && <WalletSheet title={walletSheet === 'from' ? (type === 'TRANSFER' ? 'Từ ví' : 'Chọn ví') : 'Đến ví'} wallets={walletSheet === 'from' ? wallets : wallets.filter((w) => w.id !== walletId)} value={walletSheet === 'from' ? walletId : toWalletId} onPick={(id) => (walletSheet === 'from' ? setWalletId(id) : setToWalletId(id))} onClose={() => setWalletSheet(null)} />}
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
          <div className="field"><label htmlFor="wh">Với</label><input id="wh" className="input" autoComplete="off" maxLength={MAX_WITH_LEN} placeholder="Chi cùng ai (tùy chọn)" value={withWho} onChange={(e) => setWithWho(e.target.value)} /></div>
          <div className="field"><div className="scroll-x"><button type="button" className="chip" aria-pressed={excl} onClick={() => setExcl(!excl)}>Không tính vào báo cáo</button></div>
            {excl && <div className="t-cap c-sec">Số dư ví, hũ và quỹ vẫn tính khoản này. Chỉ báo cáo Thu/Chi, biểu đồ và so sánh bỏ qua.</div>}</div>
        </div>
      )}
      {errors.length > 0 && <div role="alert" className="err-text">{errors.map((e) => <div key={e}>{e}</div>)}</div>}
      {gk && <div id="gk-note"><GatekeeperNote gk={gk} amount={amount} /></div>}
      <div style={{ position: 'sticky', bottom: -8, margin: '0 -4px', padding: '10px 4px 4px', background: 'linear-gradient(to bottom, transparent, var(--glass-solid) 28%)', zIndex: 2 }}>
        {gk ? (
          <div className="flex gap-3"><button className="btn flex-1" onClick={() => save(true)}>Vẫn ghi</button><button className="btn btn-glass flex-1" onClick={() => setGk(null)}>Sửa</button></div>
        ) : (
          <div className="flex gap-3">
            {editing && <button className="btn btn-glass btn-icon" aria-label="Xóa giao dịch" onClick={del}><Trash2 size={20} strokeWidth={1.75} /></button>}
            <button className="btn flex-1" disabled={!canSave} onClick={() => save()}>Lưu</button>
          </div>
        )}
      </div>
    </div>
  );
}

function QuickAdd({ onClose, onManual }: { onClose: () => void; onManual: (text: string) => void }) {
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

  const analyze = async () => {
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

  return (
    <div className="flex flex-col gap-4">
      <div className="field">
        <label htmlFor="qa">Gõ tự nhiên, tối đa 5 giao dịch</label>
        <textarea id="qa" className="input" maxLength={300} placeholder="sáng cafe 55k, mua dụng cụ 800k, trích 5tr sang quỹ du lịch" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="flex items-center gap-2">
          {speech.supported && <button className="btn btn-glass btn-sm" type="button" aria-pressed={speech.listening} onClick={speech.listening ? speech.stop : speech.start}>{speech.listening ? <MicOff size={16} strokeWidth={1.75} /> : <Mic size={16} strokeWidth={1.75} />}{speech.listening ? 'Dừng nghe' : 'Nói'}</button>}
          <div className="t-cap c-muted flex-1 truncate" role="status" aria-live="polite">{speech.listening ? (speech.interim || 'Đang nghe, hãy nói…') : ''}</div>
          <div className="t-cap c-muted">{text.length}/300</div>
        </div>
        {speech.error && <div className="err-text" role="alert">{speech.error}</div>}
        <div className="flex items-center gap-2">
          <button className="btn btn-glass btn-sm" type="button" disabled={imgBusy} onClick={() => cam.current?.click()}><Camera size={16} strokeWidth={1.75} />Chụp ảnh</button>
          <button className="btn btn-glass btn-sm" type="button" disabled={imgBusy} onClick={() => pick.current?.click()}><ImagePlus size={16} strokeWidth={1.75} />Tải ảnh lên</button>
          {imgBusy && <span className="t-cap c-muted" role="status">Đang thu nhỏ ảnh…</span>}
          <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
          <input ref={pick} type="file" accept="image/*" hidden onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
        {img && (
          <div className="card-sm glass-1 flex items-start gap-3 fade-in">
            <img src={img.previewUrl} alt="Ảnh sẽ gửi cho AI đọc" style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 12, flex: 'none' }} />
            <div className="flex-1 min-w-0 t-cap c-sec">Hóa đơn, biên lai hoặc ảnh chuyển khoản. Ảnh được thu nhỏ trên máy rồi gửi sang AI để đọc, không lưu ở đâu. Hãy che số thẻ, số tài khoản và tên người trước khi chụp. Bạn xem lại kết quả rồi mới ghi sổ.</div>
            <button className="btn btn-glass btn-icon" type="button" aria-label="Bỏ ảnh" onClick={dropImg}><X size={18} strokeWidth={1.75} /></button>
          </div>)}
        {speech.supported && <div className="t-cap c-muted">Trình duyệt gửi âm thanh cho nhà cung cấp (Google hoặc Apple) để đổi thành chữ. App chỉ nhận chữ, không lưu âm thanh.</div>}
      </div>
      {!ready && (
        <div className="card-sm glass-1 flex items-center gap-3"><WifiOff size={18} strokeWidth={1.75} /><div className="t-small flex-1">{!isConfigured(settings) ? 'Chưa nhập Web App URL và APP_SECRET ở Cài đặt.' : 'Đang offline: Quick-Add tắt.'}</div></div>
      )}
      {err && <div className="err-text" role="alert">{err}</div>}
      <div className="flex gap-3">
        <button className="btn btn-glass" onClick={() => onManual(text)} disabled={!text.trim()}>Nhập tay nội dung này</button>
        <button className="btn flex-1" disabled={!ready || busy || imgBusy || (!text.trim() && !img)} onClick={() => void analyze()}><Sparkles size={18} strokeWidth={1.75} />{busy ? 'Đang phân tích…' : 'Phân tích'}</button>
      </div>
      {result?.empty && <div className="t-small c-sec">Không tìm thấy giao dịch trong nội dung này.</div>}
      {result?.extraNote && <div className="t-small c-warning">{result.extraNote}</div>}
      {result?.drafts.map((dr) => (
        <DraftCard key={dr.index} draft={dr} onAnswer={(a) => setAnswers((x) => ({ ...x, [dr.index]: a }))} onPatch={(p) => setPatches((x) => ({ ...x, [dr.index]: { ...x[dr.index], ...p } }))} />
      ))}
      {result && !result.empty && <button className="btn" disabled={nReady === 0} onClick={confirm}>Xác nhận {nReady} giao dịch</button>}
    </div>
  );
}

function DraftCard({ draft, onAnswer, onPatch }: { draft: Draft; onAnswer: (a: Answer) => void; onPatch: (p: Partial<Transaction>) => void }) {
  const { core } = useApp();
  const w = (id?: string) => core.data.wallets.find((x) => x.id === id)?.name ?? '';
  const main = draft.txs[draft.txs.length - 1];
  const amount = main?.amount ?? draft.fundMove?.amount ?? 0;
  const needsJar = draft.status === 'NEEDS_INPUT' && main?.type === 'EXPENSE' && !main.jarId && !main.fundId && draft.issues.some((i) => i.code === 'V4');
  const title = draft.fundMove ? `${draft.fundMove.direction === 'IN' ? 'Góp' : 'Rút'} ${FUND_NAMES[draft.fundMove.fundId].toLowerCase()}` : main ? main.category : draft.raw.category;
  return (
    <div className={`card-sm glass-1 flex flex-col gap-2 fade-in`} style={draft.status === 'BLOCKED' ? { borderColor: 'var(--error-bar)' } : undefined}>
      <div className="flex items-center gap-3">
        <div className="ico"><CatIcon category={title} type={main?.type} /></div>
        <div className="flex-1 min-w-0">
          <div style={{ fontWeight: 600 }}>{title}</div>
          <div className="t-cap c-muted">{draft.fundMove ? `${w(draft.fundMove.walletId)} · không đổi số dư ví` : main ? `${main.type === 'TRANSFER' ? 'Chuyển' : main.type === 'INCOME' ? 'Thu' : main.type === 'ADVANCE' ? 'Ứng' : 'Chi'} · ${w(main.walletId)}${main.toWalletId ? ` → ${w(main.toWalletId)}` : ''}${main.jarId ? ` · Hũ ${JAR_NAME[main.jarId]}` : ''}${main.fundId ? ' · Quỹ du lịch' : ''} · ${main.date}` : draft.raw.amountText}</div>
        </div>
        {amount > 0 && <Money amount={amount} sign={main?.type === 'INCOME' ? 'income' : main?.type === 'EXPENSE' ? 'expense' : 'none'} />}
      </div>
      {draft.txs.length === 2 && <div className="t-cap c-sec">Cặp ghi sổ: chuyển {w(draft.txs[0]!.walletId)} → {w(draft.txs[0]!.toWalletId)} rồi chi tại ví kinh doanh.</div>}
      {draft.chips.map((c) => <span key={c} className="chip-status chip-warn" style={{ borderRadius: 999, alignSelf: 'flex-start' }}>{c}</span>)}
      {draft.status !== 'READY' && draft.issues.filter((i) => !(needsJar && i.code === 'V4')).map((i) => <div key={i.code + i.message} className="err-text">{i.message}</div>)}
      {draft.question && (
        <div className="flex flex-col gap-2"><div className="t-small" style={{ fontWeight: 600 }}>{draft.question.text}</div>
          <div className="flex flex-wrap gap-2">{draft.question.options.map((o) => <button key={o.label} className="chip" onClick={() => onAnswer(o.answer)}>{o.label}</button>)}</div></div>
      )}
      {needsJar && <div className="flex gap-2">{(['jar_fixed', 'jar_guilt'] as JarId[]).map((j) => <button key={j} className="chip" onClick={() => onPatch({ jarId: j })}>Hũ {JAR_NAME[j]}</button>)}</div>}
      {draft.gatekeeper && draft.status === 'READY' && <GatekeeperNote gk={draft.gatekeeper} amount={amount} />}
    </div>
  );
}
