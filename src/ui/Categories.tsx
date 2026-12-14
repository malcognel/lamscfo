// Quản lý nhóm (danh mục) kiểu Money Lover: nhóm mới, đổi tên/gộp, ẩn/hiện, nhóm cha, hũ mặc định. Giữ luật hũ của CFO.
import { useMemo, useState } from 'react';
import { EyeOff, Plus } from 'lucide-react';
import type { JarId } from '../types/finance';
import { canRename, inferJar, listCategories } from '../app/categories';
import type { CatType, CategoryInfo } from '../app/categories';
import { renameCategory, saveCategory, setCategoryJar } from '../app/mutations';
import { store, useApp, useUi } from './ctx';
import { runner } from './ctx';
import { Seg, Sheet } from './kit';
import { CatIcon } from './icons';

const JAR_LABEL: Record<JarId, string> = { jar_fixed: 'Cố định', jar_guilt: 'Hưởng thụ' };

function EditSheet({ info, type, all, onClose }: { info?: CategoryInfo; type: CatType; all: CategoryInfo[]; onClose: () => void }) {
  const { core } = useApp();
  const { toast } = useUi();
  const [name, setName] = useState(info?.name ?? '');
  const [parent, setParent] = useState(info?.parent ?? '');
  const [jar, setJar] = useState<JarId | ''>(info?.jar ?? '');
  const [err, setErr] = useState('');
  const inferred = info ? inferJar(core.data, info.name) : undefined;
  const renameCheck = info ? canRename(core.data.config, info.name) : { ok: true as const };
  const save = () => {
    let c = store.getState().core; const now = store.nowIso();
    const target = name.trim();
    if (info && target !== info.name) {
      const r = renameCategory(c, info.name, target, type, now);
      if (r.error) { setErr(r.error); return; }
      c = r.core;
    }
    const s = saveCategory(c, { name: target, type, parent: parent || undefined, hidden: info?.hidden }, now);
    if (s.error) { setErr(s.error); return; }
    c = s.core;
    if (type === 'EXPENSE' && !info?.amountRule) c = setCategoryJar(c, target, jar || undefined, now);
    store.commit(c); runner.requestSoon();
    toast(info ? 'Đã lưu nhóm' : 'Đã thêm nhóm'); onClose();
  };
  const toggleHidden = () => {
    if (!info) return;
    const s = saveCategory(store.getState().core, { name: info.name, type, parent: info.parent, hidden: !info.hidden }, store.nowIso());
    if (s.error) { setErr(s.error); return; }
    store.commit(s.core); runner.requestSoon(); toast(info.hidden ? 'Đã hiện nhóm' : 'Đã ẩn nhóm khỏi danh sách chọn'); onClose();
  };
  return (
    <Sheet title={info ? 'Sửa nhóm' : type === 'EXPENSE' ? 'Nhóm chi mới' : 'Nhóm thu mới'} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="field"><label htmlFor="cn" className="t-cap c-muted">Tên nhóm</label><input id="cn" className="input" value={name} maxLength={40} disabled={!renameCheck.ok} onChange={(e) => { setName(e.target.value); setErr(''); }} />
          {!renameCheck.ok && <div className="t-cap c-muted mt-1">{renameCheck.reason}</div>}</div>
        <div className="field"><label htmlFor="cp" className="t-cap c-muted">Nhóm cha (không bắt buộc)</label>
          <select id="cp" className="input" value={parent} onChange={(e) => setParent(e.target.value)}>
            <option value="">Không có</option>
            {all.filter((c) => c.name !== info?.name && !c.parent).map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
          </select></div>
        {type === 'EXPENSE' && (info?.amountRule
          ? <div className="t-small c-sec">Hũ: tự tách theo số tiền (dưới 100.000đ là Cố định, từ 100.000đ là Hưởng thụ).</div>
          : <div className="field"><label htmlFor="cj" className="t-cap c-muted">Hũ mặc định khi ghi chi</label>
            <select id="cj" className="input" value={jar} onChange={(e) => setJar(e.target.value as JarId | '')}>
              <option value="">Hỏi khi ghi{inferred ? ` (gợi ý theo sổ: ${JAR_LABEL[inferred]})` : ''}</option>
              <option value="jar_fixed">Cố định</option>
              <option value="jar_guilt">Hưởng thụ</option>
            </select></div>)}
        <p className="err-text m-0" role="alert">{err}</p>
        <button className="btn w-full" disabled={!name.trim()} onClick={save}>Lưu</button>
        {info && !info.system && <button className="btn btn-glass w-full" onClick={toggleHidden}><EyeOff size={18} strokeWidth={1.75} />{info.hidden ? 'Hiện lại nhóm' : 'Ẩn khỏi danh sách chọn'}</button>}
      </div>
    </Sheet>
  );
}

export function Categories() {
  const { core } = useApp();
  const [type, setType] = useState<CatType>('EXPENSE');
  const [edit, setEdit] = useState<CategoryInfo | 'new' | null>(null);
  const list = useMemo(() => listCategories(core.data, type).filter((c) => !c.system), [core.data, type]);
  const visible = list.filter((c) => !c.hidden);
  const hidden = list.filter((c) => c.hidden);
  const row = (c: CategoryInfo) => (
    <button key={c.name} className="row" style={{ minHeight: 56 }} onClick={() => setEdit(c)} aria-label={`Sửa nhóm ${c.name}`}>
      <div className="ico"><CatIcon category={c.name} type={type} /></div>
      <div className="flex-1 min-w-0 text-left">
        <div className="truncate" style={{ fontWeight: 600 }}>{c.name}</div>
        <div className="t-cap c-muted truncate">{[c.parent ? `Thuộc ${c.parent}` : '', type === 'EXPENSE' ? (c.amountRule ? 'Hũ tự tách theo tiền' : c.jar ? `Hũ ${JAR_LABEL[c.jar]}` : 'Hũ: hỏi khi ghi') : '', `${c.count} giao dịch`].filter(Boolean).join(' · ')}</div>
      </div>
    </button>);
  return (
    <div className="flex flex-col gap-3 fade-in">
      <h1 className="t-h2 m-0 px-2">Nhóm</h1>
      <Seg label="Loại nhóm" value={type} onChange={setType} options={[['EXPENSE', 'Khoản chi'], ['INCOME', 'Khoản thu']]} />
      <button className="btn" onClick={() => setEdit('new')}><Plus size={18} strokeWidth={2} />Nhóm mới</button>
      <div className="card glass-1" style={{ padding: '8px 16px' }}><div className="hairline">{visible.map(row)}</div></div>
      {hidden.length > 0 && <><div className="t-cap c-muted px-2">Đã ẩn</div><div className="card glass-1" style={{ padding: '8px 16px' }}><div className="hairline">{hidden.map(row)}</div></div></>}
      {edit && <EditSheet key={edit === 'new' ? 'new' : edit.name} info={edit === 'new' ? undefined : edit} type={type} all={list} onClose={() => setEdit(null)} />}
    </div>
  );
}
