// Cài đặt: giao diện, kết nối Apps Script, đồng bộ, backup/khôi phục, đổi PIN. URL/secret chỉ nhập ở đây, không đưa vào backup.
import { useRef, useState } from 'react';
import { CloudOff, RefreshCw } from 'lucide-react';
import { isConfigured, MIN_SECRET_LENGTH } from '../app/api';
import { backupFileName, makeBackup, mergeBackupData, verifyBackup } from '../app/backup';
import type { BackupFile } from '../app/backup';
import { pendingCount } from '../app/mutations';
import { markAllPending } from '../app/sync';
import { createPinRecord, isValidPinFormat, verifyPin } from '../app/pin';
import { CONFIRM_TEXT } from '../utils/validate';
import { runner, store, useApp, useUi } from './ctx';
import { Seg, downloadText } from './kit';
import { PairPaste, PairShare } from './Pairing';

const STATUS_TEXT = { IDLE: 'Sẵn sàng', OFFLINE: 'Offline', SYNCING: 'Đang đồng bộ…', BACKOFF: 'Chờ thử lại', AUTH_ERROR: 'Sai APP_SECRET', BLOCKED: 'Bị chặn' } as const;

export function Settings({ goImport }: { goImport: () => void }) {
  const { core, settings, syncStatus, syncMessage } = useApp();
  const { toast } = useUi();
  const [url, setUrl] = useState(settings.webAppUrl);
  const [secret, setSecret] = useState(settings.appSecret);
  const [msg, setMsg] = useState('');
  const [pending, setPending] = useState<BackupFile | null>(null);
  const [confirm, setConfirm] = useState('');
  const [oldPin, setOldPin] = useState(''); const [newPin, setNewPin] = useState(''); const [pinMsg, setPinMsg] = useState('');
  const file = useRef<HTMLInputElement>(null);

  const saveConn = () => {
    const u = url.trim();
    if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(u)) { setMsg('Web App URL phải bắt đầu bằng https://script.google.com/'); return; }
    if (secret.length < MIN_SECRET_LENGTH) { setMsg(`APP_SECRET tối thiểu ${MIN_SECRET_LENGTH} ký tự.`); return; }
    store.updateSettings({ webAppUrl: u, appSecret: secret });
    runner.resetAuth(); setMsg(''); toast('Đã lưu kết nối'); void runner.run();
  };
  const exportBackup = async () => {
    const now = store.nowIso();
    const f = await makeBackup(store.getState().core.data, now);
    downloadText(backupFileName(store.today()), JSON.stringify(f));
    store.updateSettings({ lastBackupAt: now });
    toast('Đã xuất backup. Lưu vào thư mục riêng trong Google Drive.');
  };
  const pick = async (f: File | undefined) => {
    if (!f) return;
    const v = await verifyBackup(await f.text());
    if (!v.ok) { setMsg(`Backup không hợp lệ: ${v.reason}`); return; }
    setMsg(''); setPending(v.file);
  };
  const restore = (mode: 'MERGE' | 'REPLACE') => {
    if (!pending) return;
    const cur = store.getState().core;
    const data = mode === 'MERGE' ? mergeBackupData(cur.data, pending.data) : pending.data;
    store.replaceAll(markAllPending({ data, meta: { ...cur.meta, configUpdatedAt: store.nowIso() } }));
    setPending(null); setConfirm(''); toast(mode === 'MERGE' ? 'Đã gộp backup' : 'Đã thay bằng backup'); runner.requestSoon();
  };
  const changePin = async () => {
    if (!settings.pin) return;
    if (!isValidPinFormat(newPin)) { setPinMsg('PIN mới gồm 4 đến 6 chữ số.'); return; }
    if (!(await verifyPin(oldPin, settings.pin))) { setPinMsg('PIN hiện tại sai.'); return; }
    store.updateSettings({ pin: await createPinRecord(newPin) }); setOldPin(''); setNewPin(''); setPinMsg(''); toast('Đã đổi PIN');
  };
  const n = pendingCount(core.meta);

  return (
    <div className="flex flex-col gap-3 fade-in">
      <h1 className="t-h2 m-0">Cài đặt</h1>
      <section className="card glass-1 flex flex-col gap-3">
        <h2 className="t-h3 m-0">Giao diện</h2>
        <Seg label="Chế độ màu" value={settings.theme} onChange={(theme) => store.updateSettings({ theme })} options={[['light', 'Sáng'], ['dark', 'Tối'], ['auto', 'Tự động']]} />
      </section>
      <section className="card glass-1 flex flex-col gap-3">
        <h2 className="t-h3 m-0">Kết nối Google Sheets</h2>
        <p className="t-cap c-sec m-0">Chỉ nhập tại đây. Không đưa vào backup, không lưu trong mã nguồn. Sau khi kết nối, app tự lưu lên Google mỗi lần ghi sổ, khi mở app và khi có mạng lại; không cần bấm gì.</p>
        <div className="field"><label htmlFor="url">Web App URL</label><input id="url" className="input" autoComplete="off" autoCapitalize="off" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://script.google.com/macros/s/…/exec" /></div>
        <div className="field"><label htmlFor="sec">APP_SECRET</label><input id="sec" className="input" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} /></div>
        {msg && <div className="err-text" role="alert">{msg}</div>}
        <button className="btn" onClick={saveConn}>Lưu kết nối</button>
        {!isConfigured(settings) && <PairPaste />}
        <div className="flex items-center gap-3">
          <span className={`chip-status ${syncStatus === 'IDLE' ? 'chip-ok' : syncStatus === 'SYNCING' || syncStatus === 'BACKOFF' ? 'chip-warn' : 'chip-red'}`} style={{ borderRadius: 999 }}>{syncStatus === 'OFFLINE' && <CloudOff size={14} />} {STATUS_TEXT[syncStatus]}</span>
          <span className="t-cap c-muted flex-1">{n} chờ đồng bộ{core.meta.lastSyncAt ? ` · lần cuối ${core.meta.lastSyncAt.slice(11, 16)} ${core.meta.lastSyncAt.slice(8, 10)}/${core.meta.lastSyncAt.slice(5, 7)}` : ''}</span>
          <button className="btn btn-glass btn-sm" disabled={!isConfigured(settings) || syncStatus === 'SYNCING'} onClick={() => { runner.resetAuth(); void runner.run(); }}><RefreshCw size={16} />Đồng bộ ngay</button>
        </div>
        {syncMessage && <div className="t-small c-warning">{syncMessage}</div>}
      </section>
      <PairShare />
      <section className="card glass-1 flex flex-col gap-3">
        <h2 className="t-h3 m-0">Nhập CSV Money Lover</h2>
        <p className="t-cap c-sec m-0">Xem trước, ánh xạ ví và danh mục, chống nhập trùng, hoàn tác theo lô.</p>
        <button className="btn btn-glass" onClick={goImport}>Mở trình nhập CSV</button>
      </section>
      <section className="card glass-1 flex flex-col gap-3">
        <h2 className="t-h3 m-0">Backup & khôi phục</h2>
        <p className="t-cap c-sec m-0">Khi đã kết nối, mọi ghi sổ và nhập CSV tự đẩy lên Google Sheets, và Apps Script tự sao chép Sheet vào thư mục Drive riêng mỗi Chủ nhật. Xuất backup tay chỉ là phương án phụ. Tệp backup không chứa URL, APP_SECRET hay PIN; lưu trong thư mục riêng, không chia sẻ link.</p>
        <button className="btn" onClick={() => void exportBackup()}>Xuất backup JSON</button>
        <button className="btn btn-glass" onClick={() => file.current?.click()}>Khôi phục từ tệp</button>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        {pending && (
          <div className="flex flex-col gap-3 fade-in" role="alert">
            <div className="t-small">Tệp hợp lệ ({pending.data.transactions.length} giao dịch, xuất {pending.exportedAt.slice(0, 10)}).</div>
            <button className="btn" onClick={() => restore('MERGE')}>Gộp (bản mới hơn thắng, không xóa gì)</button>
            <input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={`Gõ ${CONFIRM_TEXT} để thay toàn bộ`} aria-label={`Gõ ${CONFIRM_TEXT}`} />
            <button className="btn btn-danger" disabled={confirm.trim() !== CONFIRM_TEXT} onClick={() => restore('REPLACE')}>Thay toàn bộ dữ liệu</button>
            <button className="btn btn-glass" onClick={() => setPending(null)}>Hủy</button>
          </div>)}
      </section>
      <section className="card glass-1 flex flex-col gap-3">
        <h2 className="t-h3 m-0">Đổi PIN</h2>
        <div className="grid grid-cols-2 gap-3">
          <div className="field"><label htmlFor="op">PIN hiện tại</label><input id="op" className="input" type="password" inputMode="numeric" maxLength={6} value={oldPin} onChange={(e) => setOldPin(e.target.value)} /></div>
          <div className="field"><label htmlFor="np">PIN mới</label><input id="np" className="input" type="password" inputMode="numeric" maxLength={6} value={newPin} onChange={(e) => setNewPin(e.target.value)} /></div>
        </div>
        {pinMsg && <div className="err-text" role="alert">{pinMsg}</div>}
        <button className="btn btn-glass" onClick={() => void changePin()}>Đổi PIN</button>
      </section>
    </div>
  );
}
