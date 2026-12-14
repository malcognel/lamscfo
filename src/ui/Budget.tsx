// Tab Ngân sách kiểu Money Lover: hạn mức theo nhóm chi, thanh đã chi/còn lại, mốc "hôm nay".
// Cảnh báo (vàng/đỏ) do utils/budget.ts tính, dùng Burn Pace và luật hũ của CFO ở lớp dưới.
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronDown, PiggyBank, Plus } from 'lucide-react';
import { pickerCategories } from '../app/categories';
import { saveConfig } from '../app/mutations';
import { avgSpentPrev, buildBudget, type BudgetLevel } from '../utils/budget';
import { getPeriod } from '../utils/dateUtils';
import { formatVnd, formatVndShort, parseVndAmount } from '../utils/moneyParser';
import { runner, store, useApp, useUi } from './ctx';
import { CategorySheet } from './EntrySheet';
import { CatIcon } from './icons';
import { Empty, Money, Sheet } from './kit';
import { shift } from './period';

const COLOR: Record<BudgetLevel, string> = { OK: 'var(--success-bar)', WARN: '#C9A24D', OVER: 'var(--error-bar)' };

function Bar({ pct, dayPct, level }: { pct: number; dayPct: number; level: BudgetLevel }) {
  return (
    <div className="bar" style={{ marginTop: 8 }} role="img" aria-label={`Đã chi ${pct}%, thời gian đã qua ${dayPct}%`}>
      <i style={{ width: `${Math.min(100, pct)}%`, background: COLOR[level] }} />
      <b style={{ left: `calc(${Math.min(100, dayPct)}% - 1px)` }} />
    </div>
  );
}

function BudgetSheet({ initial, onClose }: { initial?: { category: string; limit: number }; onClose: () => void }) {
  const { core } = useApp();
  const { toast } = useUi();
  const d = core.data;
  const today = store.today();
  const edit = !!initial && initial.limit > 0; // limit 0 = đặt mới cho nhóm đã chọn sẵn
  const [category, setCategory] = useState(initial?.category ?? '');
  const [text, setText] = useState(edit ? String(initial!.limit) : '');
  const [pickCat, setPickCat] = useState(false);
  const [err, setErr] = useState('');
  const list = useMemo(() => pickerCategories(d, 'EXPENSE', [], category).filter((c) => !((d.config.categoryBudgets?.[c.name] ?? 0) > 0) || c.name === initial?.category), [d, category, initial]);
  const parsed = text.trim() === '' ? null : parseVndAmount(text);
  const avg = useMemo(() => (category ? avgSpentPrev(d, category, today) : 0), [d, category, today]);

  const commit = (next: Record<string, number>) => {
    store.commit(saveConfig(store.getState().core, { categoryBudgets: next }, store.nowIso()));
    runner.requestSoon();
  };
  const save = () => {
    if (!category) { setErr('Chọn nhóm chi trước.'); return; }
    if (!parsed || parsed.kind !== 'OK') { setErr(parsed && 'reason' in parsed ? parsed.reason : 'Nhập hạn mức mỗi tháng.'); return; }
    if (parsed.amount <= 0) { setErr('Hạn mức phải lớn hơn 0.'); return; }
    commit({ ...(d.config.categoryBudgets ?? {}), [category]: parsed.amount });
    toast('Đã lưu ngân sách'); onClose();
  };
  const remove = () => {
    if (!edit) return;
    const next = { ...(d.config.categoryBudgets ?? {}) }; delete next[initial!.category];
    commit(next); toast('Đã xóa ngân sách'); onClose();
  };

  return (
    <>
      <Sheet title={edit ? 'Sửa ngân sách' : 'Thêm ngân sách'} onClose={onClose}>
        <div className="flex flex-col gap-3">
          <button type="button" className="row" style={{ minHeight: 56 }} disabled={edit} onClick={() => setPickCat(true)} aria-label={`Nhóm: ${category || 'chưa chọn'}`}>
            <div className="ico">{category ? <CatIcon category={category} type="EXPENSE" /> : <PiggyBank size={20} strokeWidth={1.75} aria-hidden="true" />}</div>
            <div className="flex-1 min-w-0 text-left"><div className="t-cap c-muted">Nhóm</div><div style={{ fontWeight: 600, color: category ? undefined : 'var(--text-muted)' }}>{category || 'Chọn nhóm chi'}</div></div>
            {!edit && <ChevronDown size={18} strokeWidth={1.75} className="c-muted" aria-hidden="true" />}
          </button>
          <div className="field">
            <label htmlFor="bl" className="t-cap c-muted">Hạn mức mỗi tháng</label>
            <input id="bl" className="input kbd" inputMode="decimal" autoComplete="off" placeholder="Ví dụ 3tr" value={text} onChange={(e) => { setText(e.target.value); setErr(''); }} />
            {parsed?.kind === 'OK' && <div className="t-cap c-sec mt-1">= {formatVnd(parsed.amount)}{parsed.needsConfirm ? ' (kiểm tra lại đơn vị)' : ''}</div>}
          </div>
          {avg > 0 && (
            <div className="flex items-center justify-between t-small">
              <span className="c-sec">Trung bình 3 kỳ trước: {formatVndShort(avg)}</span>
              <button type="button" className="chip" onClick={() => { setText(String(Math.round(avg / 1000) * 1000 || avg)); setErr(''); }}>Dùng số này</button>
            </div>
          )}
          <p className="t-cap c-muted m-0">Hạn mức lặp lại mỗi kỳ. Cảnh báo vàng khi chi nhanh hơn thời gian, đỏ khi vượt.</p>
          {err && <p className="t-small m-0" role="alert" style={{ color: 'var(--error-text, var(--error-bar))' }}>{err}</p>}
          <div className="flex gap-2">
            {edit && <button type="button" className="btn btn-glass" onClick={remove}>Xóa</button>}
            <button type="button" className="btn flex-1" onClick={save}>Lưu</button>
          </div>
        </div>
      </Sheet>
      {pickCat && <CategorySheet list={list} type="EXPENSE" value={category} onPick={(c) => { setCategory(c); setPickCat(false); setErr(''); }} onClose={() => setPickCat(false)} />}
    </>
  );
}

export function Budget() {
  const { core } = useApp();
  const d = core.data;
  const today = store.today();
  const startDay = d.config.monthStartDay;
  const [anchor, setAnchor] = useState(today);
  const [sheet, setSheet] = useState<null | { category: string; limit: number } | 'new'>(null);
  const p = getPeriod(anchor, startDay);
  const cur = getPeriod(today, startDay);
  const b = useMemo(() => buildBudget(d, p, today), [d, p.start, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const isCur = p.key === cur.key;
  const label = isCur ? 'Tháng này' : p.key === getPeriod(shift('MONTH', today, -1, startDay), startDay).key ? 'Tháng trước' : `Kỳ ${p.key.slice(5)}/${p.key.slice(0, 4)}`;
  const over = b.remaining < 0;
  const overall: BudgetLevel = over ? 'OVER' : b.rows.some((r) => r.level !== 'OK') ? 'WARN' : 'OK';
  const hasBudget = b.rows.length > 0;

  return (
    <div className="flex flex-col gap-3 fade-in">
      <div className="flex items-center gap-2">
        <h1 className="t-h2 m-0 flex-1">Ngân sách</h1>
        <button className="ibtn" aria-label="Thêm ngân sách" onClick={() => setSheet('new')}><Plus size={20} strokeWidth={1.75} /></button>
      </div>

      <div className="flex items-center justify-between gap-2">
        <button className="ibtn" aria-label="Kỳ trước" onClick={() => setAnchor(shift('MONTH', anchor, -1, startDay))}><ChevronLeft size={20} strokeWidth={1.75} /></button>
        <span className="t-h3">{label}</span>
        <button className="ibtn" aria-label="Kỳ sau" disabled={isCur || p.start > cur.start} onClick={() => setAnchor(shift('MONTH', anchor, 1, startDay))}><ChevronRight size={20} strokeWidth={1.75} /></button>
      </div>

      {!hasBudget ? (
        <section className="mlc pd">
          <Empty icon={<PiggyBank size={24} strokeWidth={1.75} />} title="Chưa có ngân sách" hint="Đặt hạn mức tháng cho từng nhóm chi để theo dõi còn lại bao nhiêu."
            action={<button className="btn mt-2" onClick={() => setSheet('new')}><Plus size={18} strokeWidth={1.75} />Thêm ngân sách</button>} />
        </section>
      ) : (
        <section className="mlc pd" aria-label="Tổng ngân sách">
          <div className="t-small c-sec">{over ? 'Đã vượt' : 'Còn lại'}</div>
          <div className="money" style={{ fontSize: 28, lineHeight: '34px', fontWeight: 700, color: over ? 'var(--error-text, var(--error-bar))' : undefined }}><Money amount={Math.abs(b.remaining)} /></div>
          <Bar pct={b.totalLimit > 0 ? Math.round((b.totalSpent * 100) / b.totalLimit) : 0} dayPct={b.pctDay} level={overall} />
          <div className="grid grid-cols-2 gap-2 t-small" style={{ marginTop: 12 }}>
            <div><div className="t-cap c-muted">Tổng ngân sách</div><Money amount={b.totalLimit} /></div>
            <div className="text-right"><div className="t-cap c-muted">Tổng đã chi</div><Money amount={b.totalSpent} /></div>
          </div>
          {isCur && b.daysLeft > 0 && (
            <div className="t-small c-sec" style={{ borderTop: '1px solid var(--hairline)', marginTop: 12, paddingTop: 10 }}>
              Còn {b.daysLeft} ngày{b.perDay > 0 ? <> · nên chi tối đa <Money amount={b.perDay} short />/ngày</> : ''}
            </div>
          )}
        </section>
      )}

      {hasBudget && (
        <section className="mlc" style={{ padding: 0 }} aria-label="Ngân sách theo nhóm">
          {b.rows.map((r, i) => (
            <button key={r.category} className="w-full text-left bg-transparent border-0" style={{ padding: '12px 16px', borderTop: i ? '1px solid var(--hairline)' : 0 }} onClick={() => setSheet({ category: r.category, limit: r.limit })} aria-label={`${r.category}, hạn mức ${formatVndShort(r.limit)}, ${r.remaining < 0 ? 'vượt' : 'còn'} ${formatVndShort(Math.abs(r.remaining))}. Sửa`}>
              <div className="flex items-center gap-3">
                <div className="ico"><CatIcon category={r.category} type="EXPENSE" /></div>
                <div className="flex-1 min-w-0">
                  <div className="truncate" style={{ fontWeight: 600 }}>{r.category}</div>
                  <div className="t-small" style={{ color: r.level === 'OVER' ? 'var(--error-text, var(--error-bar))' : 'var(--text-secondary)' }}>{r.remaining < 0 ? 'Vượt ' : 'Còn lại '}<Money amount={Math.abs(r.remaining)} short /></div>
                </div>
                <div className="text-right"><Money amount={r.limit} short /><div className="t-cap c-muted">{r.pct}%</div></div>
              </div>
              <Bar pct={r.pct} dayPct={b.pctDay} level={r.level} />
            </button>
          ))}
        </section>
      )}

      {b.unbudgeted.length > 0 && (
        <section className="mlc" style={{ padding: 0 }} aria-label="Nhóm chưa có ngân sách">
          <div className="t-small c-sec" style={{ padding: '12px 16px 4px' }}>Chưa đặt ngân sách</div>
          {b.unbudgeted.map((u) => (
            <div key={u.name} className="flex items-center gap-3" style={{ minHeight: 56, padding: '8px 16px' }}>
              <div className="ico"><CatIcon category={u.name} type="EXPENSE" /></div>
              <div className="flex-1 min-w-0"><div className="truncate" style={{ fontWeight: 600 }}>{u.name}</div><div className="t-cap c-muted">Đã chi <Money amount={u.amount} short /></div></div>
              <button className="chip" onClick={() => setSheet({ category: u.name, limit: 0 })}>Đặt</button>
            </div>
          ))}
        </section>
      )}

      {sheet && <BudgetSheet key={sheet === 'new' ? 'new' : sheet.category} initial={sheet === 'new' ? undefined : sheet} onClose={() => setSheet(null)} />}
    </div>
  );
}
