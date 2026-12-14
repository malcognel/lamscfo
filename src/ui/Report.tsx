// Màn báo cáo kiểu Money Lover: Ròng | Chi | Thu, theo tháng/quý/năm, có tổng, trung bình ngày, so với 3 kỳ trước, donut theo nhóm và cột theo tuần/tháng.
// Số do getRangeReport/report.ts/topCategories.ts tính (số nguyên). UI chỉ hiển thị.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, GitCompareArrows } from 'lucide-react';
import { listPeriods } from '../utils/compare';
import { getRangeReport } from '../utils/accountingEngine';
import { daysBetween, getPeriod } from '../utils/dateUtils';
import { elapsedDays, sliceTotals, splitRange, type SliceTotals } from '../utils/report';
import { topExpenseCategories } from '../utils/topCategories';
import { formatVndShort } from '../utils/moneyParser';
import { store, useApp } from './ctx';
import { CatIcon } from './icons';
import { Money } from './kit';
import { PALETTE, rangeOf, shift, type Scope } from './period';

type Kind = 'NET' | 'EXPENSE' | 'INCOME';
type RScope = 'MONTH' | 'QUARTER' | 'YEAR';
const TITLE: Record<Kind, string> = { NET: 'Chi tiết thu nhập ròng', EXPENSE: 'Chi tiết khoản chi', INCOME: 'Chi tiết khoản thu' };
const pctText = (n: number) => `${n > 0 ? '+' : ''}${n}%`;

/** Cột có âm/dương quanh trục 0, nhãn bên dưới. Không dùng Recharts để nhẹ máy cũ. */
function Bars({ rows, tone, label }: { rows: Array<{ label: string; value: number }>; tone: 'net' | 'expense' | 'income'; label: string }) {
  const W = 340; const H = 150; const pad = 22; const top = 8;
  const max = Math.max(1, ...rows.map((r) => Math.max(0, r.value)));
  const min = Math.min(0, ...rows.map((r) => r.value));
  const span = max - min || 1;
  const plotH = H - pad - top;
  const y0 = top + (max / span) * plotH;
  const bw = Math.min(34, (W / Math.max(1, rows.length)) * 0.55);
  const color = (v: number) => (tone === 'net' ? (v >= 0 ? 'var(--success-bar)' : 'var(--error-bar)') : tone === 'income' ? 'var(--success-bar)' : 'var(--accent)');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label} style={{ display: 'block' }}>
      <line x1="0" x2={W} y1={y0} y2={y0} stroke="var(--hairline)" />
      {rows.map((r, i) => {
        const cx = (W / rows.length) * (i + 0.5);
        const h = (Math.abs(r.value) / span) * plotH;
        const y = r.value >= 0 ? y0 - h : y0;
        return (
          <g key={r.label + i}>
            <rect x={cx - bw / 2} y={y} width={bw} height={Math.max(r.value === 0 ? 0 : 2, h)} rx="4" fill={color(r.value)} />
            <text x={cx} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--text-muted)">{r.label}</text>
          </g>
        );
      })}
    </svg>
  );
}

function Donut({ items, total }: { items: Array<{ name: string; amount: number }>; total: number }) {
  const R = 52; const C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <svg viewBox="0 0 140 140" width="150" height="150" role="img" aria-label="Biểu đồ tròn theo nhóm" style={{ display: 'block', margin: '0 auto' }}>
      <circle cx="70" cy="70" r={R} fill="none" stroke="var(--track)" strokeWidth="18" />
      {items.map((it, i) => {
        const len = total > 0 ? (it.amount / total) * C : 0;
        const el = <circle key={it.name} cx="70" cy="70" r={R} fill="none" stroke={PALETTE[i % PALETTE.length]} strokeWidth="18" strokeDasharray={`${Math.max(0, len - 1.5)} ${C}`} strokeDashoffset={-acc} transform="rotate(-90 70 70)" />;
        acc += len;
        return el;
      })}
    </svg>
  );
}

export function Report({ onBack, onCompare }: { onBack: () => void; onCompare: () => void }) {
  const { core } = useApp();
  const d = core.data;
  const today = store.today();
  const startDay = d.config.monthStartDay;
  const [kind, setKind] = useState<Kind>('EXPENSE');
  const [scope, setScope] = useState<RScope>('MONTH');
  const [anchor, setAnchor] = useState(today);
  const [view, setView] = useState<'DETAIL' | 'TREND'>('DETAIL');

  const r = rangeOf(scope as Scope, anchor, startDay);
  const atEnd = r.to > today;
  const strip = useMemo(() => listPeriods(d, today, 12), [d, today]);
  const curKey = getPeriod(today, startDay).key;
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => { stripRef.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }, [scope, r.from]);

  const rep = useMemo(() => getRangeReport(d, r.from, r.to), [d, r.from, r.to]);
  const total = kind === 'NET' ? rep.income - rep.netExpense : kind === 'EXPENSE' ? rep.netExpense : rep.income;
  const days = elapsedDays(r.from, r.to, today);
  const slices = useMemo(() => sliceTotals(d, splitRange(scope, r.from, r.to)), [d, scope, r.from, r.to]);
  const pick = (s: SliceTotals) => (kind === 'NET' ? s.net : kind === 'EXPENSE' ? s.expense : s.income);

  // so với trung bình tối đa 3 kỳ trước (chỉ lấy kỳ kết thúc sau giao dịch đầu tiên)
  const cmp = useMemo(() => {
    const first = d.transactions.filter((t) => !t.isDeleted).map((t) => t.date).sort()[0];
    if (!first) return null;
    const vals: number[] = [];
    let a = anchor;
    for (let i = 0; i < 3; i++) {
      a = shift(scope as Scope, a, -1, startDay);
      const pr = rangeOf(scope as Scope, a, startDay);
      if (pr.to <= first) break;
      const x = getRangeReport(d, pr.from, pr.to);
      vals.push(kind === 'NET' ? x.income - x.netExpense : kind === 'EXPENSE' ? x.netExpense : x.income);
    }
    if (vals.length === 0) return null;
    // kỳ đang chạy dở: quy đổi trung bình theo số ngày đã qua để so cùng số ngày
    const full = daysBetween(r.from, r.to);
    const part = atEnd ? Math.min(1, days / Math.max(1, full)) : 1;
    const avg = Math.round((vals.reduce((s, v) => s + v, 0) / vals.length) * part);
    return { avg, n: vals.length, pct: avg === 0 ? null : Math.round(((total - avg) / Math.abs(avg)) * 100) };
  }, [d, scope, anchor, startDay, kind, total, atEnd, days, r.from, r.to]);

  const cats = useMemo(() => (kind === 'NET' ? null : topExpenseCategories(d, r.from, r.to, 8, kind)), [d, kind, r.from, r.to]);
  const restAmt = cats ? cats.total - cats.items.reduce((s, i) => s + i.amount, 0) : 0;
  const monthLabel = (key: string, i: number, n: number) => (key === curKey ? 'Tháng này' : i === n - 2 && strip[n - 1]?.key === curKey ? 'Tháng trước' : `${key.slice(5)}/${key.slice(2, 4)}`);
  const goScope = (s: RScope) => { setScope(s); setAnchor(today); };
  const sliceName = scope === 'MONTH' ? 'tuần' : 'tháng';
  const noData = rep.income === 0 && rep.netExpense === 0;

  return (
    <div className="flex flex-col gap-3 fade-in">
      <div className="flex items-center gap-2">
        <button className="ibtn" aria-label="Quay lại" onClick={onBack}><ArrowLeft size={20} strokeWidth={1.75} /></button>
        <h1 className="t-h3 m-0 flex-1 text-center">{TITLE[kind]}</h1>
        <button className="ibtn" aria-label="So sánh các tháng" onClick={onCompare}><GitCompareArrows size={20} strokeWidth={1.75} /></button>
      </div>

      <div className="utabs" style={{ gridTemplateColumns: '1fr 1fr 1fr' }} role="tablist" aria-label="Loại báo cáo">
        {([['NET', 'Ròng'], ['EXPENSE', 'Chi'], ['INCOME', 'Thu']] as Array<[Kind, string]>).map(([k, l]) => <button key={k} role="tab" aria-selected={kind === k} onClick={() => setKind(k)}>{l}</button>)}
      </div>

      <div className="seg-sm" role="tablist" aria-label="Khoảng thời gian">
        {([['MONTH', 'Tháng'], ['QUARTER', 'Quý'], ['YEAR', 'Năm']] as Array<[RScope, string]>).map(([k, l]) => <button key={k} role="tab" aria-selected={scope === k} onClick={() => goScope(k)}>{l}</button>)}
      </div>

      {scope === 'MONTH' && strip.length > 0 ? (
        <div className="ptabs" ref={stripRef} role="group" aria-label="Chọn kỳ">
          {strip.map((p, i) => <button key={p.key} aria-pressed={r.from === p.start} onClick={() => setAnchor(p.start)}>{monthLabel(p.key, i, strip.length)}</button>)}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <button className="ibtn" aria-label="Kỳ trước" onClick={() => setAnchor(shift(scope as Scope, anchor, -1, startDay))}><ChevronLeft size={20} strokeWidth={1.75} /></button>
          <span className="t-h3">{r.label}</span>
          <button className="ibtn" aria-label="Kỳ sau" disabled={atEnd} onClick={() => setAnchor(shift(scope as Scope, anchor, 1, startDay))}><ChevronRight size={20} strokeWidth={1.75} /></button>
        </div>
      )}

      <section className="mlc pd" aria-label="Tổng cộng">
        <div className="flex items-end justify-between gap-3">
          <div>
            <div className="t-small c-sec">Tổng cộng</div>
            <div className="money" style={{ fontSize: 28, lineHeight: '34px', fontWeight: 700 }}><Money amount={total} sign={kind === 'NET' ? undefined : kind === 'INCOME' ? 'income' : 'expense'} /></div>
          </div>
          {kind !== 'NET' && <div className="text-right"><div className="t-small c-sec">Trung bình hàng ngày</div><div className="t-money-md"><Money amount={Math.round(total / days)} /></div></div>}
        </div>
        {cmp && (
          <div className="flex items-center justify-between t-small" style={{ borderTop: '1px solid var(--hairline)', marginTop: 12, paddingTop: 10 }}>
            <span className="c-sec">So với trung bình {cmp.n} kỳ trước{atEnd ? ', cùng số ngày' : ''} ({formatVndShort(cmp.avg)})</span>
            <span style={{ fontWeight: 700 }}>{cmp.pct === null ? '–' : pctText(cmp.pct)}</span>
          </div>
        )}
      </section>

      {noData ? <section className="mlc pd t-small c-sec text-center">Chưa có giao dịch trong kỳ này.</section> : kind === 'NET' ? (
        <>
          <section className="mlc pd" aria-label={`Thu nhập ròng theo ${sliceName}`}>
            <Bars rows={slices.map((s) => ({ label: s.label, value: s.net }))} tone="net" label={`Cột thu nhập ròng theo ${sliceName}`} />
          </section>
          <section className="mlc" style={{ padding: 0 }}>
            {slices.map((s, i) => (
              <div key={s.label + i} className="flex items-center justify-between gap-3" style={{ minHeight: 56, padding: '8px 16px', borderTop: i ? '1px solid var(--hairline)' : 0 }}>
                <div><div style={{ fontWeight: 600 }}>{s.label}</div><div className="t-cap c-muted">Thu <Money amount={s.income} short /> · Chi <Money amount={s.expense} short /></div></div>
                <Money amount={s.net} />
              </div>
            ))}
          </section>
        </>
      ) : (
        <>
          <div className="seg-sm" role="tablist" aria-label="Kiểu xem">
            <button role="tab" aria-selected={view === 'DETAIL'} onClick={() => setView('DETAIL')}>Chi tiết</button>
            <button role="tab" aria-selected={view === 'TREND'} onClick={() => setView('TREND')}>Xu hướng</button>
          </div>
          {view === 'DETAIL' && cats ? (
            <>
              <section className="mlc pd"><Donut items={cats.items} total={cats.total} /></section>
              <section className="mlc" style={{ padding: 0 }} aria-label="Theo nhóm">
                {cats.items.map((c, i) => (
                  <div key={c.name} className="flex items-center gap-3" style={{ minHeight: 56, padding: '8px 16px', borderTop: i ? '1px solid var(--hairline)' : 0 }}>
                    <div className="ico" style={{ outline: `2px solid ${PALETTE[i % PALETTE.length]}`, outlineOffset: -2 }}><CatIcon category={c.name} type={kind === 'INCOME' ? 'INCOME' : 'EXPENSE'} /></div>
                    <div className="flex-1" style={{ minWidth: 0, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</div>
                    <div className="text-right"><Money amount={c.amount} /><div className="t-cap c-muted">{c.pct}%</div></div>
                  </div>
                ))}
                {restAmt > 0 && <div className="flex items-center justify-between t-small c-sec" style={{ minHeight: 44, padding: '8px 16px', borderTop: '1px solid var(--hairline)' }}><span>Các nhóm còn lại</span><Money amount={restAmt} /></div>}
              </section>
            </>
          ) : (
            <>
              <section className="mlc pd" aria-label={`Xu hướng theo ${sliceName}`}>
                <Bars rows={slices.map((s) => ({ label: s.label, value: pick(s) }))} tone={kind === 'INCOME' ? 'income' : 'expense'} label={`Cột theo ${sliceName}`} />
              </section>
              <section className="mlc" style={{ padding: 0 }}>
                {slices.map((s, i) => (
                  <div key={s.label + i} className="flex items-center justify-between" style={{ minHeight: 48, padding: '8px 16px', borderTop: i ? '1px solid var(--hairline)' : 0 }}>
                    <span style={{ fontWeight: 600 }}>{scope === 'MONTH' ? `${s.label} · ${s.from.slice(8)}/${s.from.slice(5, 7)}` : s.label}</span><Money amount={pick(s)} />
                  </div>
                ))}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}
