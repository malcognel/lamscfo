// Giao dịch định kỳ & Hóa đơn (kiểu Money Lover, giữ luật sổ CFO). Định kỳ tự sinh giao dịch khi đến hạn; hóa đơn nhắc và chỉ ghi khi bấm "Đã trả".
import { useMemo, useState } from 'react';
import { BellRing, CalendarClock, Pause, Play, Plus, Receipt, Trash2, TriangleAlert } from 'lucide-react';
import type { JarId, RecurFreq, RecurringRule, TxType } from '../types/finance';
import { newId } from '../app/model';
import { pickerCategories } from '../app/categories';
import { billAlerts, billItems, deleteRule, generateDue, missingDates, payBill, restoreRule, saveRule, setRuleActive } from '../app/recurring';
import type { BillItem } from '../app/recurring';
import { evalAmountExpr } from '../utils/amountExpr';
import { describeSchedule, MAX_INTERVAL, nextOccurrence } from '../utils/recurrence';
import { addDays } from '../utils/dateUtils';
import { formatVnd, parseVndAmount } from '../utils/moneyParser';
import { runner, store, useApp, useUi } from './ctx';
import { Banner, Empty, Money, Seg, Sheet } from './kit';
import { CatIcon } from './icons';
import { dmy, dow } from './period';

const FREQ_OPTIONS: Array<[RecurFreq, string]> = [['DAY', 'Ngày'], ['WEEK', 'Tuần'], ['MONTH', 'Tháng'], ['YEAR', 'Năm']];
const RULE_TYPES: Array<[TxType, string]> = [['EXPENSE', 'Chi'], ['INCOME', 'Thu'], ['TRANSFER', 'Chuyển']];
const JAR_NAME: Record<JarId, string> = { jar_fixed: 'Cố định', jar_guilt: 'Hưởng thụ' };
const REMIND = [0, 1, 3, 7, 14];
const fullDate = (d: string) => `${dow(d)}, ${dmy(d)}/${d.slice(0, 4)}`;

const isExprText = (t: string) => /[+×÷*/]|(^|[^\s])\s*-\s*\S|\d\s*x\s*\d/i.test(t.trim().replace(/^-/, ''));
const parseAmount = (t: string): number => {
  if (!t.trim()) return 0;
  const p = isExprText(t) ? evalAmountExpr(t) : parseVndAmount(t);
  return p.kind === 'OK' ? p.amount : 0;
};

/** Mở app / quay lại tab / lưu quy tắc: sinh giao dịch đến hạn. Trả số giao dịch mới và id (để Hoàn tác). */
export function runRecurring(): { created: string[]; capped: boolean } {
  const r = generateDue(store.getState().core, store.today(), store.nowIso());
  if (r.created.length) { store.commit(r.core); runner.requestSoon(); }
  return { created: r.created, capped: r.capped };
}

export function useBillAlerts(): { items: BillItem[]; overdue: number; due: number; soon: number } {
  const { core } = useApp();
  const today = store.today();
  return useMemo(() => { const items = billItems(core.data, today); return { items, ...billAlerts(items) }; }, [core.data, today]);
}

function RuleSheet({ editing, initialKind, onClose }: { editing?: RecurringRule; initialKind: 'RULE' | 'BILL'; onClose: () => void }) {
  const { core, settings } = useApp();
  const { toast } = useUi();
  const d = core.data;
  const today = store.today();
  const wallets = d.wallets.filter((w) => !w.isDeleted && !w.isArchived);
  const [kind, setKind] = useState<'RULE' | 'BILL'>(editing?.kind ?? initialKind);
  const [type, setType] = useState<TxType>(editing?.type ?? 'EXPENSE');
  const [amountText, setAmountText] = useState(editing ? String(editing.amount) : '');
  const [category, setCategory] = useState(editing?.category ?? '');
  const [walletId, setWalletId] = useState(editing?.walletId ?? wallets.find((w) => w.id === d.config.defaultWalletId)?.id ?? wallets.find((w) => w.includeInNetWorth)?.id ?? wallets[0]?.id ?? '');
  const [toWalletId, setToWalletId] = useState(editing?.toWalletId ?? '');
  const [jar, setJar] = useState<JarId | ''>(editing?.jarId ?? '');
  const [interval, setIntervalText] = useState(String(editing?.interval ?? 1));
  const [freq, setFreq] = useState<RecurFreq>(editing?.freq ?? 'MONTH');
  const [startDate, setStartDate] = useState(editing?.startDate ?? today);
  const [hasEnd, setHasEnd] = useState(!!editing?.endDate);
  const [endDate, setEndDate] = useState(editing?.endDate ?? '');
  const [remind, setRemind] = useState(editing?.remindDays ?? 3);
  const [note, setNote] = useState(editing?.note ?? '');
  const [errors, setErrors] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);

  const t: TxType = kind === 'BILL' ? 'EXPENSE' : type;
  const amount = parseAmount(amountText);
  const n = Math.round(Number(interval));
  const cats = useMemo(() => (t === 'INCOME' || t === 'EXPENSE' ? pickerCategories(d, t, settings.recentCategories, category) : []), [d, t, settings.recentCategories, category]);
  const shownCats = showAll ? cats : cats.slice(0, 8);

  const draft = (): RecurringRule => ({
    id: editing?.id ?? newId('rule'), kind, type: t, amount, category: t === 'TRANSFER' ? 'Chuyển ví nội bộ' : category, walletId,
    toWalletId: t === 'TRANSFER' ? toWalletId || undefined : undefined, jarId: t === 'EXPENSE' && jar ? jar : undefined,
    note, freq, interval: n, startDate, endDate: hasEnd && endDate ? endDate : undefined,
    dayOfMonth: 1, startMonth: startDate.slice(0, 7), active: editing?.active ?? true, remindDays: kind === 'BILL' ? remind : 0,
    updatedAt: store.nowIso(), isDeleted: false,
  });
  const dr = draft();
  const validShape = amount > 0 && !!walletId && n >= 1 && n <= MAX_INTERVAL && /^\d{4}-\d{2}-\d{2}$/.test(startDate) && (t === 'TRANSFER' ? !!toWalletId : !!category);
  const next = validShape ? nextOccurrence(dr, kind === 'RULE' ? addDays(today, 1) : today) : undefined;
  const missing = useMemo(() => (validShape && kind === 'RULE' ? missingDates(dr, d, today) : []), [validShape, kind, dr.freq, dr.interval, dr.startDate, dr.endDate, d, today]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => {
    const r = saveRule(store.getState().core, draft(), today, store.nowIso());
    if (!r.ok) { setErrors(r.errors); return; }
    store.commit(r.core);
    if (category && !settings.recentCategories.slice(0, 1).includes(category)) store.updateSettings({ recentCategories: [category, ...settings.recentCategories.filter((c) => c !== category)].slice(0, 8) });
    const g = kind === 'RULE' ? runRecurring() : { created: [] as string[], capped: false };
    runner.requestSoon();
    toast(g.created.length ? `Đã lưu và tạo ${g.created.length} giao dịch đến hạn` : editing ? 'Đã cập nhật' : kind === 'BILL' ? 'Đã thêm hóa đơn' : 'Đã thêm giao dịch định kỳ');
    onClose();
  };
  const del = () => {
    if (!editing) return;
    store.update((c) => deleteRule(c, editing.id, store.nowIso())); runner.requestSoon();
    toast('Đã xóa. Giao dịch đã ghi vẫn giữ nguyên.', () => { store.update((c) => restoreRule(c, editing.id, store.nowIso())); runner.requestSoon(); });
    onClose();
  };

  return (
    <Sheet title={editing ? (kind === 'BILL' ? 'Sửa hóa đơn' : 'Sửa giao dịch định kỳ') : kind === 'BILL' ? 'Thêm hóa đơn' : 'Thêm giao dịch định kỳ'} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {!editing && <Seg label="Loại quy tắc" value={kind} onChange={(k) => { setKind(k); setErrors([]); }} options={[['RULE', 'Định kỳ'], ['BILL', 'Hóa đơn']]} />}
        {kind === 'RULE' && <Seg label="Loại giao dịch" value={type} onChange={(v) => { setType(v); setCategory(''); setJar(''); setErrors([]); }} options={RULE_TYPES} />}
        <div className="field">
          <label htmlFor="rc-amt">{kind === 'BILL' ? 'Số tiền dự kiến' : 'Số tiền'}</label>
          <input id="rc-amt" className="input kbd" style={{ height: 60 }} inputMode="decimal" autoComplete="off" placeholder="55k, 2tr5, 1.200.000" value={amountText} onChange={(e) => { setAmountText(e.target.value); setErrors([]); }} />
          <div className="t-cap" style={{ minHeight: 16 }}>{amount > 0 && <span className="c-sec">= {formatVnd(amount)}{kind === 'BILL' ? ' · số thật nhập lúc trả' : ''}</span>}</div>
        </div>
        {t !== 'TRANSFER' && (
          <div className="field"><span className="lbl">Nhóm</span>
            <div className="scroll-x" role="group" aria-label="Nhóm">
              {shownCats.map((c) => <button key={c.name} className="chip" aria-pressed={category === c.name} onClick={() => setCategory(c.name)}><CatIcon category={c.name} type={t} size={16} />{c.label}</button>)}
              {category && !shownCats.some((c) => c.name === category) && <button className="chip" aria-pressed="true"><CatIcon category={category} type={t} size={16} />{category}</button>}
              {!showAll && cats.length > 8 && <button className="chip" onClick={() => setShowAll(true)}>Tất cả nhóm</button>}
            </div>
          </div>
        )}
        <div className="field"><span className="lbl">{t === 'TRANSFER' ? 'Từ ví' : 'Ví'}</span>
          <div className="scroll-x" role="group" aria-label="Ví">{wallets.map((w) => <button key={w.id} className="chip" aria-pressed={walletId === w.id} onClick={() => setWalletId(w.id)}>{w.name}</button>)}</div>
        </div>
        {t === 'TRANSFER' && (
          <div className="field"><span className="lbl">Đến ví</span>
            <div className="scroll-x" role="group" aria-label="Ví đích">{wallets.filter((w) => w.id !== walletId).map((w) => <button key={w.id} className="chip" aria-pressed={toWalletId === w.id} onClick={() => setToWalletId(w.id)}>{w.name}</button>)}</div>
          </div>
        )}
        {t === 'EXPENSE' && wallets.find((w) => w.id === walletId)?.includeInNetWorth && (
          <div className="field"><span className="lbl">Hũ chi</span>
            <div className="scroll-x" role="group" aria-label="Hũ chi">
              <button className="chip" aria-pressed={jar === ''} onClick={() => setJar('')}>Tự chọn theo nhóm</button>
              {(['jar_fixed', 'jar_guilt'] as JarId[]).map((j) => <button key={j} className="chip" aria-pressed={jar === j} onClick={() => setJar(j)}>Hũ {JAR_NAME[j]}</button>)}
            </div>
          </div>
        )}
        <div className="field">
          <span className="lbl">Lặp lại</span>
          <div className="flex items-center gap-3">
            <span className="t-small c-sec">Mỗi</span>
            <input id="rc-int" aria-label="Số chu kỳ" className="input kbd" style={{ width: 84, height: 48 }} inputMode="numeric" value={interval} onChange={(e) => setIntervalText(e.target.value.replace(/\D/g, '').slice(0, 3))} />
            <div className="flex-1"><Seg label="Kiểu lặp" value={freq} onChange={setFreq} options={FREQ_OPTIONS} /></div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="field"><label htmlFor="rc-start">{kind === 'BILL' ? 'Hạn đầu tiên' : 'Bắt đầu từ'}</label><input id="rc-start" type="date" className="input" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></div>
          <div className="field"><label htmlFor="rc-note">Ghi chú</label><input id="rc-note" className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Tùy chọn" /></div>
        </div>
        <div className="field">
          <div className="scroll-x"><button className="chip" aria-pressed={hasEnd} onClick={() => { setHasEnd(!hasEnd); if (hasEnd) setEndDate(''); }}>Có ngày kết thúc</button></div>
          {hasEnd && <input aria-label="Ngày kết thúc" type="date" className="input" min={startDate} value={endDate} onChange={(e) => setEndDate(e.target.value)} />}
        </div>
        {kind === 'BILL' && (
          <div className="field"><span className="lbl">Nhắc trước</span>
            <div className="scroll-x" role="group" aria-label="Nhắc trước">{REMIND.map((r) => <button key={r} className="chip" aria-pressed={remind === r} onClick={() => setRemind(r)}>{r === 0 ? 'Đúng hạn' : `${r} ngày`}</button>)}</div>
          </div>
        )}
        {validShape && (
          <div className="card-sm glass-1 t-small flex flex-col gap-1" aria-live="polite">
            <div><b>{describeSchedule(dr)}</b>{next ? <> · kỳ kế tiếp <b>{fullDate(next)}</b></> : ' · đã hết hạn'}</div>
            {kind === 'RULE' && missing.length > 0 && (
              <div className="c-warn flex gap-2 items-start"><TriangleAlert size={16} strokeWidth={1.75} style={{ marginTop: 2, flex: 'none' }} />
                <span>Bắt đầu trong quá khứ: khi lưu sẽ tạo bù <b>{missing.length}</b> giao dịch ({dmy(missing[0]!)}/{missing[0]!.slice(0, 4)} đến {dmy(missing[missing.length - 1]!)}/{missing[missing.length - 1]!.slice(0, 4)}). Muốn bỏ qua các kỳ đó, đặt ngày bắt đầu vào kỳ sắp tới.</span></div>
            )}
          </div>
        )}
        {errors.length > 0 && <div role="alert" className="err-text">{errors.map((e) => <div key={e}>{e}</div>)}</div>}
        <div className="flex gap-3">
          {editing && <button className="btn btn-glass btn-icon" aria-label="Xóa quy tắc" onClick={del}><Trash2 size={20} strokeWidth={1.75} /></button>}
          <button className="btn flex-1" disabled={!validShape} onClick={save}>Lưu</button>
        </div>
      </div>
    </Sheet>
  );
}

function PaySheet({ item, onClose }: { item: BillItem; onClose: () => void }) {
  const { toast } = useUi();
  const today = store.today();
  const [amountText, setAmountText] = useState(String(item.rule.amount));
  const [paidOn, setPaidOn] = useState(today);
  const [errors, setErrors] = useState<string[]>([]);
  const amount = parseAmount(amountText);
  const pay = () => {
    const r = payBill(store.getState().core, item.rule.id, item.dueDate, amount, paidOn, today, store.nowIso());
    if (!r.ok) { setErrors(r.issues.filter((i) => i.severity === 'ERROR').map((i) => i.message)); return; }
    store.commit(r.core); runner.requestSoon(); toast('Đã ghi khoản chi và đánh dấu đã trả'); onClose();
  };
  return (
    <Sheet title="Đã trả hóa đơn" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="t-small c-sec">{item.rule.category}{item.rule.note ? ` · ${item.rule.note}` : ''} · hạn {fullDate(item.dueDate)}</div>
        <div className="field">
          <label htmlFor="pay-amt">Số tiền thực trả</label>
          <input id="pay-amt" className="input kbd" style={{ height: 60 }} inputMode="decimal" autoFocus autoComplete="off" value={amountText} onChange={(e) => { setAmountText(e.target.value); setErrors([]); }} />
          <div className="t-cap c-sec" style={{ minHeight: 16 }}>{amount > 0 ? `= ${formatVnd(amount)}` : ''}</div>
        </div>
        <div className="field"><label htmlFor="pay-dt">Ngày trả</label><input id="pay-dt" type="date" className="input" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></div>
        {errors.length > 0 && <div role="alert" className="err-text">{errors.map((e) => <div key={e}>{e}</div>)}</div>}
        <button className="btn" disabled={amount <= 0 || !paidOn || paidOn > today} onClick={pay}>Ghi khoản chi</button>
      </div>
    </Sheet>
  );
}

const STATUS_CHIP: Record<BillItem['status'], [string, string]> = {
  OVERDUE: ['chip-red', 'Quá hạn'], DUE: ['chip-warn', 'Hôm nay'], SOON: ['chip-warn', 'Sắp đến hạn'], LATER: ['chip-neutral', 'Chưa đến'], PAID: ['chip-ok', 'Đã trả'],
};
const dueText = (i: BillItem): string => (i.status === 'PAID' ? 'Đã trả' : i.daysTo < 0 ? `trễ ${-i.daysTo} ngày` : i.daysTo === 0 ? 'hôm nay' : `còn ${i.daysTo} ngày`);

export function Recurring({ initialTab = 'RULE' }: { initialTab?: 'RULE' | 'BILL' }) {
  const { core } = useApp();
  const { toast } = useUi();
  const today = store.today();
  const [tab, setTab] = useState<'RULE' | 'BILL'>(initialTab);
  const [sheet, setSheet] = useState<{ editing?: RecurringRule } | null>(null);
  const [pay, setPay] = useState<BillItem | null>(null);
  const { items } = useBillAlerts();
  const rules = core.data.recurring.filter((r) => !r.isDeleted && r.kind === tab).sort((a, b) => (a.category < b.category ? -1 : 1));
  const problems = useMemo(() => generateDue(core, today, store.nowIso()).problems, [core, today]);
  const wallet = (id: string) => core.data.wallets.find((w) => w.id === id)?.name ?? '?';
  const toggle = (r: RecurringRule) => {
    store.update((c) => setRuleActive(c, r.id, !r.active, store.nowIso()));
    if (!r.active && r.kind === 'RULE') { const g = runRecurring(); if (g.created.length) toast(`Đã tạo bù ${g.created.length} giao dịch đến hạn`); }
    runner.requestSoon();
  };
  const bills = items.filter((i) => i.status !== 'PAID' || i.daysTo >= -7);
  const row = (r: RecurringRule) => {
    const nx = nextOccurrence(r, r.kind === 'RULE' ? addDays(today, 1) : today); // định kỳ đến hạn hôm nay đã được tự ghi
    return (
      <div key={r.id} className="row" style={{ opacity: r.active ? 1 : 0.55 }}>
        <button className="flex items-center gap-3 flex-1 min-w-0 text-left" style={{ background: 'none', border: 0, padding: 0, color: 'inherit' }} onClick={() => setSheet({ editing: r })} aria-label={`Sửa ${r.category}`}>
          <div className="ico"><CatIcon category={r.category} type={r.type} /></div>
          <div className="flex-1 min-w-0">
            <div className="truncate" style={{ fontWeight: 600 }}>{r.type === 'TRANSFER' ? `Chuyển ví${r.note ? ` · ${r.note}` : ` → ${wallet(r.toWalletId ?? '')}`}` : `${r.category}${r.note ? ` · ${r.note}` : ''}`}</div>
            <div className="t-cap c-muted truncate">{describeSchedule(r)} · {r.active ? (nx ? `kế tiếp ${dmy(nx)}` : 'đã hết hạn') : 'tạm dừng'}</div>
          </div>
          <Money amount={r.amount} sign={r.type === 'INCOME' ? 'income' : r.type === 'EXPENSE' ? 'expense' : 'none'} short />
        </button>
        <button className="btn btn-glass btn-icon" aria-label={r.active ? 'Tạm dừng' : 'Bật lại'} onClick={() => toggle(r)}>{r.active ? <Pause size={18} strokeWidth={1.75} /> : <Play size={18} strokeWidth={1.75} />}</button>
      </div>
    );
  };
  return (
    <div className="flex flex-col gap-3">
      <h1 className="t-h2 m-0 px-2">Định kỳ & Hóa đơn</h1>
      <Seg label="Chọn mục" value={tab} onChange={setTab} options={[['RULE', 'Giao dịch định kỳ'], ['BILL', 'Hóa đơn']]} />
      {problems.map((p) => <Banner key={p.ruleId} tone="red" title={`${p.ruleLabel}: ${p.count} kỳ chưa tạo được`} text={`${p.message}. Sửa quy tắc hoặc ví rồi mở lại.`} />)}
      {tab === 'RULE' && <p className="t-small c-sec px-2 m-0">Tự ghi giao dịch khi đến hạn, mở app là bù các kỳ đã lỡ. Xóa một giao dịch đã sinh thì app không tạo lại.</p>}
      {tab === 'BILL' && (
        <section className="flex flex-col gap-2">
          <h2 className="t-h3 m-0 px-2">Sắp tới</h2>
          {bills.length === 0 ? <Empty icon={<Receipt size={24} strokeWidth={1.75} />} title="Chưa có hóa đơn" hint="Thêm tiền điện, nước, internet, thuê nhà… để app nhắc trước hạn." /> : (
            <div className="card glass-1 hairline" style={{ padding: '4px 12px' }}>
              {bills.map((i) => {
                const [cls, label] = STATUS_CHIP[i.status];
                return (
                  <div key={`${i.rule.id}_${i.dueDate}`} className="row">
                    <div className="ico"><CatIcon category={i.rule.category} type="EXPENSE" /></div>
                    <div className="flex-1 min-w-0">
                      <div className="truncate" style={{ fontWeight: 600 }}>{i.rule.category}{i.rule.note ? ` · ${i.rule.note}` : ''}</div>
                      <div className="t-cap c-muted">{fullDate(i.dueDate)} · {dueText(i)}</div>
                      <span className={`chip-status ${cls}`} style={{ borderRadius: 999 }}>{label}</span>
                    </div>
                    <div className="flex flex-col items-end gap-1"><Money amount={i.rule.amount} sign="expense" />
                      {(i.status === 'OVERDUE' || i.status === 'DUE' || i.status === 'SOON') && <button className="btn btn-sm" onClick={() => setPay(i)}>Đã trả</button>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
      <section className="flex flex-col gap-2">
        <h2 className="t-h3 m-0 px-2">{tab === 'RULE' ? 'Quy tắc' : 'Tất cả hóa đơn'}</h2>
        {rules.length === 0 ? (tab === 'RULE' ? <Empty icon={<CalendarClock size={24} strokeWidth={1.75} />} title="Chưa có giao dịch định kỳ" hint="Lương, tiền nhà, gym, gửi gia đình… đặt một lần, app tự ghi mỗi kỳ." /> : null) : <div className="card glass-1 hairline" style={{ padding: '4px 12px' }}>{rules.map(row)}</div>}
      </section>
      <button className="btn" onClick={() => setSheet({})}><Plus size={18} strokeWidth={2} />{tab === 'RULE' ? 'Thêm giao dịch định kỳ' : 'Thêm hóa đơn'}</button>
      {sheet && <RuleSheet key={sheet.editing?.id ?? 'new'} editing={sheet.editing} initialKind={tab} onClose={() => setSheet(null)} />}
      {pay && <PaySheet item={pay} onClose={() => setPay(null)} />}
    </div>
  );
}

/** Banner nhắc ở Tổng quan. */
export function BillBanner({ open }: { open: () => void }) {
  const { overdue, due, soon } = useBillAlerts();
  if (overdue + due + soon === 0) return null;
  const parts = [overdue ? `${overdue} quá hạn` : '', due ? `${due} đến hạn hôm nay` : '', soon ? `${soon} sắp đến hạn` : ''].filter(Boolean).join(' · ');
  return <Banner tone={overdue ? 'red' : 'warn'} title={`Hóa đơn: ${parts}`} text="Mở để xem và ghi khi đã trả." action={<button className="btn btn-sm" onClick={open}><BellRing size={16} strokeWidth={1.75} />Xem</button>} />;
}
