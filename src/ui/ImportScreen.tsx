// Import CSV Money Lover (K6 G): chọn tệp → ánh xạ ví/danh mục → xem trước (READY/BLOCKED, khu cách ly) → nhập → hoàn tác theo lô.
import { useMemo, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { JarId } from '../types/finance';
import { addImported, replaceTransactions } from '../app/mutations';
import { buildImportPlan, decodeCsvBytes, inspectCsv, undoImportBatch } from '../utils/csvImporter';
import type { Blocker, CategoryRule, DateOrder, ImportOptions, ImportPlan, Inspection, RowDecision } from '../utils/csvImporter';
import { getReceivables } from '../utils/accountingEngine';
import { mergeCsvTexts } from '../utils/csvMerge';
import { formatVnd } from '../utils/moneyParser';
import { isConfigured } from '../app/api';
import { runner, store, useApp, useUi } from './ctx';

type Preset = 'FIXED' | 'GUILT' | 'FOOD' | 'TRAVEL' | 'INCOME' | 'OUT' | 'IN' | 'ADVANCE' | 'SETTLE' | 'REFUND' | 'SAVE_IN' | 'SAVE_OUT' | 'ADJUST' | 'SKIP';
const PRESETS: Array<[Preset, string]> = [
  ['FIXED', 'Chi → Hũ cố định'], ['GUILT', 'Chi → Hũ hưởng thụ'], ['FOOD', 'Chi → Ăn uống (tách theo ngưỡng)'], ['TRAVEL', 'Chi → Quỹ du lịch'],
  ['INCOME', 'Thu nhập'], ['OUT', 'Chuyển ví (ra)'], ['IN', 'Chuyển ví (vào)'], ['SAVE_IN', 'Gửi tiết kiệm'], ['SAVE_OUT', 'Rút tiết kiệm'],
  ['ADVANCE', 'Cho ứng / chi hộ'], ['SETTLE', 'Hoàn ứng'], ['REFUND', 'Hoàn tiền'], ['ADJUST', 'Chỉ chỉnh số dư ví (không tính thu/chi)'], ['SKIP', 'Bỏ qua'],
];
const BLOCKER_TEXT = (b: Blocker): string => {
  switch (b.code) {
    case 'MISSING_COLUMNS': return `Thiếu cột: ${b.columns.join(', ')}`;
    case 'TOO_MANY_ROWS': return `Quá nhiều dòng (${b.rows}). Chia nhỏ tệp.`;
    case 'NEEDS_SIGN_CONVENTION': return 'Chọn quy ước dấu số tiền.';
    case 'NEEDS_DATE_ORDER': return 'Chọn thứ tự ngày (ngày/tháng hay tháng/ngày).';
    case 'UNMAPPED_WALLETS': return `Chưa ánh xạ ví: ${b.names.join(', ')}`;
    case 'UNMAPPED_CATEGORIES': return `Chưa gán danh mục: ${b.names.map((n) => `${n.name} (${n.count})`).join(', ')}`;
  }
};

export function ImportScreen({ onBack }: { onBack: () => void }) {
  const { core } = useApp();
  const { toast } = useUi();
  const d = core.data;
  const [text, setText] = useState('');
  const [insp, setInsp] = useState<Inspection | null>(null);
  const [warn, setWarn] = useState<string[]>([]);
  const [sign, setSign] = useState<'NEGATIVE_IS_EXPENSE' | 'ALWAYS_POSITIVE' | ''>('');
  const [order, setOrder] = useState<DateOrder | ''>('');
  const [wmap, setWmap] = useState<Record<string, string>>({});
  const [presets, setPresets] = useState<Record<string, Preset>>({});
  const [decisions, setDecisions] = useState<Record<string, RowDecision>>({});
  const [result, setResult] = useState<ReturnType<typeof buildImportPlan> | null>(null);
  const [err, setErr] = useState('');
  const [files, setFiles] = useState('');
  const wallets = d.wallets.filter((w) => !w.isDeleted);

  const guess = (name: string): Preset | undefined => {
    const j = d.config.categoryJarMap[name]; if (j) return j === 'jar_fixed' ? 'FIXED' : 'GUILT';
    if (d.config.categoryJarRules[name]) return 'FOOD';
    if (/lương|thu nhập|bán hàng/i.test(name)) return 'INCOME';
    return undefined;
  };
  const onFile = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setErr(''); setResult(null);
    const decoded = [];
    for (const f of [...list].sort((a, b) => (a.name < b.name ? -1 : 1))) decoded.push({ name: f.name, ...decodeCsvBytes(new Uint8Array(await f.arrayBuffer())) });
    const merged = mergeCsvTexts(decoded);
    if (!merged.ok) { setErr(merged.error); setInsp(null); return; }
    setFiles(`${merged.files} file, ${merged.rows} dòng`);
    const dec = { text: merged.text, warnings: decoded.flatMap((x) => x.warnings.map((w) => `${x.name}: ${w}`)) };
    const i = inspectCsv(dec.text);
    setText(dec.text); setInsp(i); setWarn(dec.warnings);
    const g: Record<string, Preset> = {};
    for (const c of i.categories) { const p = guess(c.name); if (p) g[c.name] = p; }
    setPresets(g);
    const wm: Record<string, string> = {};
    for (const w of i.wallets) { const m = wallets.find((x) => x.name.toLowerCase() === w.name.toLowerCase()); if (m) wm[w.name] = m.id; }
    setWmap(wm);
    setSign(''); setOrder(i.dateOrder === 'dmy' || i.dateOrder === 'mdy' ? i.dateOrder : '');
  };

  const rules = useMemo((): Record<string, CategoryRule> => {
    const out: Record<string, CategoryRule> = {};
    const savings = wallets.find((w) => w.type === 'SAVINGS')?.id ?? '';
    const advCat = Object.entries(presets).find(([, p]) => p === 'ADVANCE')?.[0] ?? '';
    for (const [name, p] of Object.entries(presets)) {
      out[name] = p === 'FIXED' ? { kind: 'EXPENSE', jar: 'jar_fixed' as JarId } : p === 'GUILT' ? { kind: 'EXPENSE', jar: 'jar_guilt' as JarId }
        : p === 'FOOD' ? { kind: 'EXPENSE', jar: d.config.categoryJarRules['Ăn uống'] ?? { threshold: 100_000, below: 'jar_fixed', atOrAbove: 'jar_guilt' } }
        : p === 'TRAVEL' ? { kind: 'EXPENSE', fundId: 'fund_travel' } : p === 'INCOME' ? { kind: 'INCOME' } : p === 'OUT' ? { kind: 'TRANSFER_OUT' } : p === 'IN' ? { kind: 'TRANSFER_IN' }
        : p === 'SAVE_IN' ? { kind: 'SAVINGS_DEPOSIT', counterWalletId: savings } : p === 'SAVE_OUT' ? { kind: 'SAVINGS_WITHDRAW', counterWalletId: savings }
        : p === 'ADVANCE' ? { kind: 'ADVANCE' } : p === 'SETTLE' ? { kind: 'ADVANCE_SETTLE', settlesCategory: advCat } : p === 'REFUND' ? { kind: 'REFUND' } : p === 'ADJUST' ? { kind: 'ADJUST' } : { kind: 'SKIP' };
    }
    return out;
  }, [presets, wallets, d.config.categoryJarRules]);

  const preview = () => {
    setErr('');
    const opt: ImportOptions = {
      state: d, today: store.today(), nowIso: store.nowIso(), signConvention: sign || undefined, dateOrder: order || undefined, excludedAsAdjust: true,
      walletMap: wmap, categoryRules: rules, decisions, openAdvances: getReceivables(d, store.today()).items.map((r) => ({ id: r.id, date: r.date, category: r.category, remaining: r.remaining })),
    };
    try { setResult(buildImportPlan(text, opt)); } catch (e) { setErr(e instanceof Error ? e.message : 'Không xử lý được tệp.'); }
  };
  const doImport = (plan: ImportPlan) => {
    store.update((c) => addImported(c, plan.transactions, store.nowIso()));
    runner.requestSoon();
    toast(`Đã nhập ${plan.transactions.length} giao dịch`, () => { store.update((c) => replaceTransactions(c, undoImportBatch(c.data.transactions, plan.batchId, store.nowIso()))); runner.requestSoon(); });
    setResult(null); setInsp(null); setText('');
  };

  return (
    <div className="flex flex-col gap-3 fade-in">
      <div className="flex items-center gap-3"><button className="btn btn-glass btn-icon" aria-label="Quay lại" onClick={onBack}><ArrowLeft size={20} strokeWidth={1.75} /></button><h1 className="t-h2 m-0">Nhập CSV</h1></div>
      <section className="card glass-1 flex flex-col gap-3">
        <p className="t-small c-sec m-0">Chọn một hoặc nhiều tệp CSV (ví dụ cả 11 tháng cùng lúc). Tệp được xử lý ngay trên máy, không gửi đi đâu và không lưu vào mã nguồn. Nhập lại tệp cũ không bị trùng.</p>
        <input type="file" multiple accept=".csv,text/csv" aria-label="Chọn tệp CSV" onChange={(e) => void onFile(e.target.files)} />
        {files && <div className="t-cap c-sec">Đã gộp: {files}</div>}
        {err && <div className="err-text" role="alert">{err}</div>}
        {warn.map((w) => <div key={w} className="t-small c-warning">{w}</div>)}
      </section>
      {insp && (
        <>
          {insp.missingColumns.length > 0 && <div className="err-text" role="alert">Thiếu cột bắt buộc: {insp.missingColumns.join(', ')}</div>}
          <section className="card glass-1 flex flex-col gap-3">
            <h2 className="t-h3 m-0">{insp.rowCount} dòng</h2>
            <div className="field"><span className="lbl">Quy ước dấu số tiền (bắt buộc chọn)</span>
              <div className="scroll-x"><button className="chip" aria-pressed={sign === 'NEGATIVE_IS_EXPENSE'} onClick={() => setSign('NEGATIVE_IS_EXPENSE')}>Âm là chi, dương là thu</button><button className="chip" aria-pressed={sign === 'ALWAYS_POSITIVE'} onClick={() => setSign('ALWAYS_POSITIVE')}>Luôn dương (theo danh mục)</button></div></div>
            {(insp.dateOrder === 'AMBIGUOUS' || insp.dateOrder === 'MIXED') && (
              <div className="field"><span className="lbl">Thứ tự ngày ({insp.dateOrder === 'MIXED' ? 'tệp lẫn hai kiểu' : 'chưa phân biệt được'})</span>
                <div className="scroll-x"><button className="chip" aria-pressed={order === 'dmy'} onClick={() => setOrder('dmy')}>Ngày/Tháng</button><button className="chip" aria-pressed={order === 'mdy'} onClick={() => setOrder('mdy')}>Tháng/Ngày</button></div></div>)}
          </section>
          <section className="card glass-1 flex flex-col gap-3">
            <h2 className="t-h3 m-0">Ví</h2>
            {insp.wallets.map((w) => (
              <div key={w.name} className="field"><label htmlFor={`w_${w.name}`}>{w.name} ({w.count} dòng)</label>
                <select id={`w_${w.name}`} className="input" value={wmap[w.name] ?? ''} onChange={(e) => setWmap({ ...wmap, [w.name]: e.target.value })}><option value="">Chọn ví trong app…</option>{wallets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>))}
            {wallets.length === 0 && <div className="err-text">Chưa có ví trong app. Thêm ví ở Thiết lập trước.</div>}
          </section>
          <section className="card glass-1 flex flex-col gap-3">
            <h2 className="t-h3 m-0">Danh mục</h2>
            {insp.categories.map((c) => (
              <div key={c.name} className="field"><label htmlFor={`c_${c.name}`}>{c.name} ({c.count} dòng · {c.negative} âm / {c.positive} dương)</label>
                <select id={`c_${c.name}`} className="input" value={presets[c.name] ?? ''} onChange={(e) => setPresets({ ...presets, [c.name]: e.target.value as Preset })}><option value="">Chọn cách xử lý…</option>{PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>))}
          </section>
          <button className="btn" onClick={preview}>Xem trước</button>
        </>
      )}
      {result?.status === 'BLOCKED' && <section className="card glass-1" role="alert">{result.blockers.map((b) => <div key={b.code} className="err-text">{BLOCKER_TEXT(b)}</div>)}</section>}
      {result?.status === 'READY' && <Plan plan={result.plan} decisions={decisions} setDecisions={setDecisions} onRecheck={preview} onImport={() => doImport(result.plan)} />}
    </div>
  );
}

function Plan({ plan, decisions, setDecisions, onRecheck, onImport }: { plan: ImportPlan; decisions: Record<string, RowDecision>; setDecisions: (d: Record<string, RowDecision>) => void; onRecheck: () => void; onImport: () => void }) {
  const { core, settings } = useApp();
  const s = plan.stats;
  const wallets = core.data.wallets.filter((w) => !w.isDeleted);
  const biz = wallets.find((w) => w.type === 'BUSINESS');
  const adv = getReceivables(core.data, store.today()).items;
  const set = (id: string, a: RowDecision['action'] | '', extra?: string) => {
    const next = { ...decisions };
    if (!a) delete next[id];
    else if (a === 'SKIP' || a === 'INCOME' || a === 'ADJUST') next[id] = { action: a } as RowDecision;
    else if (a === 'EXPENSE') next[id] = { action: 'EXPENSE', jarId: (extra as JarId) || undefined };
    else if (a === 'INCOME_REFUND') next[id] = { action: 'INCOME_REFUND', jarId: (extra as JarId) || undefined };
    else if (a === 'BIZ_PAIR') next[id] = { action: 'BIZ_PAIR', bizWalletId: extra || biz?.id || '' };
    else if (a === 'TRANSFER') next[id] = { action: 'TRANSFER', counterWalletId: extra ?? '' };
    else if (a === 'SETTLE_ADVANCE') next[id] = { action: 'SETTLE_ADVANCE', settlesId: extra ?? '' };
    setDecisions(next);
  };
  return (
    <section className="card glass-1 flex flex-col gap-3">
      <h2 className="t-h3 m-0">Kết quả xem trước</h2>
      <div className="grid grid-cols-2 gap-2 t-small">
        <div>Sẽ nhập: <b>{s.imported}</b></div><div>Đã có (bỏ trùng): <b>{s.alreadyImported}</b></div>
        <div>Khu cách ly: <b>{s.quarantined}</b></div><div>Lỗi dòng: <b>{s.errors}</b></div>
        <div>Tổng thu: <b>{formatVnd(s.incomeTotal)}</b></div><div>Tổng chi: <b>{formatVnd(s.expenseTotal)}</b></div>
      </div>
      {plan.errors.slice(0, 5).map((e) => <div key={e.line} className="err-text t-small">Dòng {e.line}: {e.code}{e.detail ? ` (${e.detail})` : ''}</div>)}
      {plan.quarantine.length > 0 && (
        <div className="flex flex-col gap-3" style={{ borderTop: '1px solid var(--hairline)', paddingTop: 12 }}>
          <div style={{ fontWeight: 600 }}>Khu cách ly: cần bạn quyết định ({plan.quarantine.length})</div>
          {plan.quarantine.slice(0, 40).map((q) => {
            const cur = decisions[q.rowId];
            return (
              <div key={q.rowId} className="card-sm glass-1 flex flex-col gap-2">
                <div className="t-small"><b>{q.category}</b> · {q.date} · {formatVnd(Math.abs(q.signedAmount))}</div>
                <div className="t-cap c-sec">{q.reason}</div>
                <select className="input" aria-label="Quyết định" value={cur?.action ?? ''} onChange={(e) => set(q.rowId, e.target.value as RowDecision['action'] | '')}>
                  <option value="">Chưa quyết (giữ ở khu cách ly)</option>{q.suggestedActions.map((a) => <option key={a} value={a}>{a}</option>)}</select>
                {(cur?.action === 'EXPENSE' || cur?.action === 'INCOME_REFUND') && <select className="input" aria-label="Hũ" value={cur.jarId ?? ''} onChange={(e) => set(q.rowId, cur.action, e.target.value)}><option value="">Chọn hũ…</option><option value="jar_fixed">Hũ cố định</option><option value="jar_guilt">Hũ hưởng thụ</option></select>}
                {cur?.action === 'TRANSFER' && <select className="input" aria-label="Ví đối ứng" value={cur.counterWalletId} onChange={(e) => set(q.rowId, 'TRANSFER', e.target.value)}><option value="">Chọn ví đối ứng…</option>{wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>}
                {cur?.action === 'BIZ_PAIR' && <select className="input" aria-label="Ví kinh doanh" value={cur.bizWalletId} onChange={(e) => set(q.rowId, 'BIZ_PAIR', e.target.value)}>{wallets.filter((w) => w.type === 'BUSINESS').map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>}
                {cur?.action === 'SETTLE_ADVANCE' && <select className="input" aria-label="Khoản ứng" value={cur.settlesId} onChange={(e) => set(q.rowId, 'SETTLE_ADVANCE', e.target.value)}><option value="">Chọn khoản ứng…</option>{adv.map((a) => <option key={a.id} value={a.id}>{a.date} · {a.category} · còn {formatVnd(a.remaining)}</option>)}</select>}
              </div>);
          })}
          <button className="btn btn-glass" onClick={onRecheck}>Áp quyết định và xem trước lại</button>
        </div>)}
      <button className="btn" disabled={s.imported === 0} onClick={onImport}>Nhập {s.imported} giao dịch</button>
      <p className="t-cap c-muted m-0">Nhập xong có nút Hoàn tác (xóa mềm cả lô). Ghi chú CSV không được nhập theo mặc định.</p>
      <p className="t-cap c-muted m-0">{isConfigured(settings) ? 'Nhập xong app tự đẩy lên Google Sheets theo từng lô 100 dòng; theo dõi dòng trạng thái ở Tab Sổ.' : 'Chưa kết nối Google: dữ liệu nhập xong chỉ nằm trên máy này và sẽ tự đẩy lên khi bạn lưu kết nối ở Cài đặt.'}</p>
    </section>
  );
}
