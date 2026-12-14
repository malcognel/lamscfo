// Ghép nối thiết bị (giao diện): hiện mã QR từ máy đã kết nối, dán mã ở máy mới, xác nhận khi mở liên kết ghép nối.
// Mã chứa APP_SECRET: chỉ hiện khi bấm, tự ẩn sau 60 giây, không ghi log, không đưa vào backup.
import { useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { isConfigured } from '../app/api';
import { decodePairing, pairingLink, peekStashedPairing, stashPairing, urlTail } from '../app/pairing';
import type { PairingData } from '../app/pairing';
import { runner, store, useApp, useUi } from './ctx';
import { Sheet } from './kit';

const SHOW_MS = 60_000;

function applyPairing(d: PairingData, toast: (m: string) => void): void {
  store.updateSettings({ webAppUrl: d.url, appSecret: d.secret });
  runner.resetAuth();
  toast('Đã kết nối Google. Đang tải dữ liệu về máy này…');
  void runner.run();
}

function Qr({ text }: { text: string }) {
  const rows = useMemo(() => {
    const q = qrcode(0, 'L');
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => q.isDark(r, c)));
  }, [text]);
  const n = rows.length, m = 3;
  return (
    <svg viewBox={`0 0 ${n + m * 2} ${n + m * 2}`} role="img" aria-label="Mã QR ghép nối thiết bị" style={{ width: '100%', maxWidth: 280, background: '#fff', borderRadius: 12, display: 'block', margin: '0 auto' }} shapeRendering="crispEdges">
      {rows.map((row, r) => row.map((dark, c) => dark ? <rect key={`${r}-${c}`} x={c + m} y={r + m} width="1" height="1" fill="#1b1b1b" /> : null))}
    </svg>
  );
}

/** Ở máy đã kết nối: hiện mã QR và liên kết để máy khác tự kết nối. */
export function PairShare() {
  const { settings } = useApp();
  const { toast } = useUi();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(false), SHOW_MS);
    return () => clearTimeout(t);
  }, [shown]);
  useEffect(() => { if (!isConfigured(settings)) setShown(false); }, [settings]);
  if (!isConfigured(settings)) return null;
  const link = shown ? pairingLink({ url: settings.webAppUrl.trim(), secret: settings.appSecret }, window.location.origin + import.meta.env.BASE_URL) : '';
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); toast('Đã sao chép liên kết ghép nối'); } catch { toast('Không sao chép được. Hãy dùng mã QR.'); }
  };
  return (
    <section className="card glass-1 flex flex-col gap-3">
      <h2 className="t-h3 m-0">Ghép nối thiết bị khác</h2>
      <p className="t-cap c-sec m-0">Điện thoại hay máy mới không phải gõ URL và APP_SECRET: mở mã này bằng camera, hoặc dán liên kết vào ô "Dán liên kết ghép nối" ở Cài đặt của máy kia. Máy mới tự kết nối rồi tải dữ liệu về.</p>
      {!shown && <button className="btn btn-glass" onClick={() => setShown(true)}>Hiện mã ghép nối</button>}
      {shown && (
        <div className="flex flex-col gap-3 fade-in">
          <Qr text={link} />
          <div className="t-cap c-warning" role="alert">Mã này chứa khóa truy cập dữ liệu của bạn. Ai quét được là đọc và sửa được sổ. Không chụp màn hình, không gửi qua chat. Tự ẩn sau 1 phút.</div>
          <button className="btn btn-glass" onClick={() => void copy()}>Sao chép liên kết</button>
          <button className="btn btn-glass" onClick={() => setShown(false)}>Ẩn mã</button>
        </div>)}
    </section>
  );
}

/** Ở máy mới: dán liên kết hoặc mã ghép nối. */
export function PairPaste() {
  const { toast } = useUi();
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const go = () => {
    const r = decodePairing(text);
    if (!r.ok) { setMsg(r.reason); return; }
    setMsg(''); setText('');
    applyPairing(r.data, toast);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="field"><label htmlFor="pair">Dán liên kết ghép nối</label><input id="pair" className="input" autoComplete="off" autoCapitalize="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} placeholder="…#pair=…" /></div>
      {msg && <div className="err-text" role="alert">{msg}</div>}
      <button className="btn btn-glass" disabled={!text.trim()} onClick={go}>Kết nối bằng liên kết</button>
    </div>
  );
}

/** Mở liên kết ghép nối: luôn hỏi xác nhận, vì liên kết lạ có thể trỏ app tới Sheet của người khác. */
export function PairPrompt() {
  const { settings } = useApp();
  const { toast } = useUi();
  const [code, setCode] = useState<string | null>(() => peekStashedPairing());
  if (!code) return null;
  const close = () => { stashPairing(null); setCode(null); };
  const r = decodePairing(code);
  if (!r.ok) {
    return <Sheet title="Liên kết ghép nối lỗi" onClose={close}><p className="t-small m-0 mb-3">{r.reason}</p><button className="btn" onClick={close}>Đóng</button></Sheet>;
  }
  if (isConfigured(settings) && settings.webAppUrl.trim() === r.data.url && settings.appSecret === r.data.secret) { queueMicrotask(close); return null; }
  const replacing = isConfigured(settings);
  return (
    <Sheet title="Kết nối với Google Sheet?" onClose={close}>
      <div className="flex flex-col gap-3">
        <p className="t-small m-0">App này sẽ lưu và tải dữ liệu qua bản triển khai có đuôi <b>…{urlTail(r.data.url)}</b>. Chỉ bấm Kết nối nếu liên kết do chính bạn tạo từ app của mình.</p>
        {replacing && <div className="t-cap c-warning" role="alert">Máy này đang kết nối với bản khác. Bấm Kết nối sẽ thay kết nối hiện tại.</div>}
        <button className="btn" onClick={() => { applyPairing(r.data, toast); close(); }}>Kết nối</button>
        <button className="btn btn-glass" onClick={close}>Hủy</button>
      </div>
    </Sheet>
  );
}
