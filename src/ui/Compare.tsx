// So sánh các tháng/kỳ: chi tiêu, thu nhập, dòng tiền ròng, hũ, danh mục. Số do compare.ts tính (số nguyên), UI chỉ hiển thị.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BarChart3 } from 'lucide-react';
import { Bar, BarChart, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { buildComparison } from '../utils/compare';
import { formatVndShort } from '../utils/moneyParser';
import { store, useApp } from './ctx';
import { Empty, Money, Seg } from './kit';


type Span = '6' | '12' | 'ALL';
const label = (key: string) => `T${key.slice(5)}/${key.slice(2, 4)}`;

export function Compare({ onBack }: { onBack: () => void }) {
  const { core } = useApp();
  const [span, setSpan] = useState<Span>('12');
  const today = store.today();
  const full = useMemo(() => buildComparison(core.data, today, { maxMonths: 60, topCategories: 10 }), [core.data, today]);
  const cmp = useMemo(() => {
    if (span === 'ALL') return full;
    const n = Number(span);
    return buildComparison(core.data, today, { maxMonths: n, topCategories: 10 });
  }, [core.data, today, span, full]);
  const { rows, stats, categories, aboveAvg } = cmp;
  const shown = rows.slice(-6); // ma trận danh mục: 6 kỳ gần nhất
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth; }, [cmp]);
  const maxCat = (c: { perMonth: number[] }) => Math.max(1, ...c.perMonth.slice(-6));

  return (
    <div className="flex flex-col gap-3 fade-in">
      <div className="flex items-center gap-3"><button className="btn btn-glass btn-icon" aria-label="Quay lại" onClick={onBack}><ArrowLeft size={20} strokeWidth={1.75} /></button><h1 className="t-h2 m-0">So sánh các tháng</h1></div>
      <Seg label="Số kỳ" value={span} onChange={setSpan} options={[['6', '6 kỳ'], ['12', '12 kỳ'], ['ALL', 'Tất cả']]} />
      {rows.length === 0 ? <div className="card glass-1"><Empty icon={<BarChart3 size={24} strokeWidth={1.75} />} title="Chưa có dữ liệu để so sánh" hint="Nhập CSV Money Lover ở Cài đặt hoặc ghi vài giao dịch trước." /></div> : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className="card-sm glass-1"><div className="t-meta c-muted">Chi trung bình/kỳ</div><div className="t-money-md mt-1"><Money amount={stats.avgExpense} /></div><div className="t-cap c-muted">trung vị <Money amount={stats.medianExpense} short /></div></div>
            <div className="card-sm glass-1"><div className="t-meta c-muted">Thu trung bình/kỳ</div><div className="t-money-md mt-1"><Money amount={stats.avgIncome} /></div></div>
            <div className="card-sm glass-1"><div className="t-meta c-muted">Dòng tiền ròng TB</div><div className="t-money-md mt-1"><Money amount={stats.avgNet} /></div><div className="t-cap c-muted">thu trừ chi, chưa tính chuyển tiết kiệm</div></div>
            <div className="card-sm glass-1"><div className="t-meta c-muted">Cao / thấp nhất</div><div className="t-small mt-1" style={{ fontWeight: 600 }}>{stats.maxExpenseKey ? label(stats.maxExpenseKey) : '–'} / {stats.minExpenseKey ? label(stats.minExpenseKey) : '–'}</div><div className="t-cap c-muted">{stats.months} kỳ đã khép</div></div>
          </div>

          <div className="card glass-1">
            <div className="t-h3 mb-2">Thu và chi theo kỳ</div>
            <div style={{ height: 180 }} role="img" aria-label="Biểu đồ cột thu và chi từng kỳ">
              <ResponsiveContainer>
                <BarChart data={rows.map((r) => ({ name: label(r.key), Thu: r.income, Chi: r.expense, key: r.key, partial: r.partial }))} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
                  <XAxis dataKey="name" tickLine={false} axisLine={false} interval="preserveStartEnd" tick={{ fill: 'var(--text-muted)', fontSize: 12 }} />
                  <Tooltip cursor={false} formatter={(v) => formatVndShort(Number(v))} contentStyle={{ borderRadius: 12, border: '1px solid var(--border)', background: 'var(--glass-solid)', color: 'var(--text-primary)' }} />
                  {stats.avgExpense > 0 && <ReferenceLine y={stats.avgExpense} stroke="var(--text-muted)" strokeDasharray="4 4" />}
                  <Bar dataKey="Thu" fill="var(--success-bar)" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="Chi" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                    {rows.map((r) => <Cell key={r.key} fill={aboveAvg.includes(r.key) ? 'var(--error-bar)' : 'var(--text-primary)'} fillOpacity={r.partial ? 0.35 : 0.7} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="t-cap c-sec mt-1">Vạch đứt = chi trung bình. Cột chi đỏ = cao hơn trung bình trên 15%. Cột mờ = kỳ đang chạy dở.</div>
          </div>

          <div className="card glass-1" style={{ padding: '12px 16px' }}>
            <div className="t-h3 mb-1">Từng kỳ</div>
            <div role="table" aria-label="Bảng thu chi từng kỳ">
              <div role="row" className="grid t-meta c-muted py-2" style={{ gridTemplateColumns: '1.1fr 1fr 1fr 1fr' }}><span role="columnheader">Kỳ</span><span role="columnheader" className="text-right">Thu</span><span role="columnheader" className="text-right">Chi</span><span role="columnheader" className="text-right">Ròng</span></div>
              <div className="hairline">{[...rows].reverse().map((r) => (
                <div role="row" key={r.key} className="grid items-center py-3 t-small" style={{ gridTemplateColumns: '1.1fr 1fr 1fr 1fr' }}>
                  <span role="cell" style={{ fontWeight: 600 }}>{label(r.key)}{r.partial && <span className="c-muted"> · dở</span>}{aboveAvg.includes(r.key) && <span className="chip-status chip-red ml-1" style={{ borderRadius: 999 }}>cao</span>}</span>
                  <span role="cell" className="text-right"><Money amount={r.income} short /></span>
                  <span role="cell" className="text-right"><Money amount={r.expense} short /></span>
                  <span role="cell" className="text-right"><Money amount={r.net} short sign={r.net > 0 ? 'income' : undefined} /></span>
                </div>))}</div>
            </div>
          </div>

          <div className="card glass-1" style={{ padding: '12px 16px' }}>
            <div className="t-h3 mb-1">Hũ chi và du lịch</div>
            <div className="grid t-meta c-muted py-2" style={{ gridTemplateColumns: '1.1fr 1fr 1fr 1fr' }}><span>Kỳ</span><span className="text-right">Cố định</span><span className="text-right">Hưởng thụ</span><span className="text-right">Du lịch</span></div>
            <div className="hairline">{[...rows].reverse().map((r) => (
              <div key={r.key} className="grid items-center py-3 t-small" style={{ gridTemplateColumns: '1.1fr 1fr 1fr 1fr' }}>
                <span style={{ fontWeight: 600 }}>{label(r.key)}</span>
                <span className="text-right"><Money amount={r.jarFixed} short /></span><span className="text-right"><Money amount={r.jarGuilt} short /></span><span className="text-right"><Money amount={r.travel} short /></span>
              </div>))}</div>
            <div className="t-cap c-sec mt-2">Hũ tính theo ánh xạ danh mục lúc nhập. Du lịch là chi gắn quỹ du lịch.</div>
          </div>

          {categories.length > 0 && (
            <div className="card glass-1" style={{ padding: '12px 16px' }}>
              <div className="t-h3 mb-1">Danh mục chi lớn nhất</div>
              <div className="t-cap c-sec mb-2">Đậm hơn = chi nhiều hơn so với chính danh mục đó. Hiện {shown.length} kỳ gần nhất.</div>
              <div ref={scroller} style={{ overflowX: 'auto' }}>
                <table className="t-small" style={{ borderCollapse: 'separate', borderSpacing: 0, width: '100%', minWidth: 80 + shown.length * 64 + 70 }}>
                  <thead><tr className="t-meta c-muted"><th scope="col" className="text-left py-2" style={{ position: "sticky", left: 0, background: "var(--glass-solid)" }}>Danh mục</th>{shown.map((r) => <th key={r.key} scope="col" className="text-right py-2">{r.key.slice(5)}</th>)}<th scope="col" className="text-right py-2">TB</th></tr></thead>
                  <tbody>{categories.map((c) => {
                    const mx = maxCat(c);
                    return (
                      <tr key={c.name}><th scope="row" className="text-left py-2 pr-2" style={{ fontWeight: 600, maxWidth: 110, position: "sticky", left: 0, background: "var(--glass-solid)" }}><span className="truncate" style={{ display: 'block', maxWidth: 110 }}>{c.name}</span></th>
                        {c.perMonth.slice(-6).map((v, i) => <td key={i} className="text-right py-2 px-1" style={{ background: v > 0 ? `color-mix(in srgb, var(--accent) ${Math.round((v / mx) * 38)}%, transparent)` : undefined, borderRadius: 8 }}><Money amount={v} short /></td>)}
                        <td className="text-right py-2 pl-2 c-sec"><Money amount={c.avg} short /></td></tr>);
                  })}</tbody>
                </table>
              </div>
            </div>)}
        </>)}
    </div>
  );
}
