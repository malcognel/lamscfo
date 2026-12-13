// Khóa PIN mỗi lần mở (Chốt chặn 4). PIN chỉ lưu dạng băm PBKDF2; sai 5 lần khóa 5 phút; không có cửa sau.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Delete, Lock } from 'lucide-react';
import { afterFailure, afterSuccess, createPinRecord, isLocked, isValidPinFormat, PIN_LOCK_ENABLED, PIN_MAX, remainingLockMs, verifyPin } from '../app/pin';
import type { LockState } from '../app/pin';
import { store, useApp } from './ctx';

const K_LOCK = 'cfo.lock.v4';
const AUTO_LOCK_MS = 60_000;
const readLock = (): LockState => { try { return { failures: 0, lockedUntil: 0, ...(JSON.parse(localStorage.getItem(K_LOCK) ?? '{}') as object) }; } catch { return afterSuccess(); } };
const writeLock = (s: LockState): void => localStorage.setItem(K_LOCK, JSON.stringify(s));

function Pad({ value, onChange, onEnter, disabled }: { value: string; onChange: (v: string) => void; onEnter: () => void; disabled?: boolean }) {
  const press = (d: string) => { if (!disabled && value.length < PIN_MAX) onChange(value + d); };
  // Bàn phím máy tính: phím số (cả bàn phím số), Backspace, Enter. Không bắt phím khi có tổ hợp Ctrl/Alt/Cmd.
  useEffect(() => {
    if (disabled) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); if (value.length < PIN_MAX) onChange(value + e.key); }
      else if (e.key === 'Backspace') { e.preventDefault(); onChange(value.slice(0, -1)); }
      else if (e.key === 'Enter') { e.preventDefault(); if (value.length >= 4) onEnter(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [disabled, value, onChange, onEnter]);
  return (
    <div className="flex flex-col items-center gap-6">
      <div className="flex gap-3" aria-label={`Đã nhập ${value.length} số`} role="img">{Array.from({ length: PIN_MAX }, (_, i) => <span key={i} className={`pin-dot ${i < value.length ? 'on' : ''}`} />)}</div>
      <div className="pad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => press(d)} aria-label={d} disabled={disabled}>{d}</button>)}
        <button onClick={() => onChange(value.slice(0, -1))} aria-label="Xóa số cuối" disabled={disabled}><Delete size={24} strokeWidth={1.75} style={{ margin: 'auto' }} /></button>
        <button onClick={() => press('0')} aria-label="0" disabled={disabled}>0</button>
        <button onClick={onEnter} aria-label="Xác nhận" disabled={disabled || value.length < 4} style={{ background: 'var(--btn-bg)', color: 'var(--btn-fg)', fontSize: 16, opacity: value.length < 4 ? 0.4 : 1 }}>OK</button>
      </div>
    </div>
  );
}

const Screen = ({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) => (
  <div className="shell flex flex-col items-center gap-6 pt-16 fade-in">
    <div className="ico ico-lg"><Lock size={24} strokeWidth={1.75} /></div>
    <div className="text-center"><h1 className="t-h2 m-0">{title}</h1>{hint && <p className="t-small c-sec mt-2 mb-0">{hint}</p>}</div>
    {children}
  </div>
);

export function PinGate({ children }: { children: ReactNode }) {
  const { settings } = useApp();
  const pin = settings.pin;
  const [unlocked, setUnlocked] = useState(false);
  const [value, setValue] = useState('');
  const [first, setFirst] = useState('');
  const [msg, setMsg] = useState('');
  const [, tick] = useState(0);
  const hiddenAt = useRef(0);

  useEffect(() => {
    const vis = () => {
      if (document.visibilityState === 'hidden') { hiddenAt.current = Date.now(); store.flush(); }
      else if (hiddenAt.current && Date.now() - hiddenAt.current > AUTO_LOCK_MS) { setUnlocked(false); setValue(''); }
    };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, []);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);

  const submitCreate = useCallback(async () => {
    if (!isValidPinFormat(value)) { setMsg('PIN gồm 4 đến 6 chữ số.'); return; }
    if (!first) { setFirst(value); setValue(''); setMsg(''); return; }
    if (first !== value) { setFirst(''); setValue(''); setMsg('Hai lần nhập không khớp. Nhập lại từ đầu.'); return; }
    store.updateSettings({ pin: await createPinRecord(value) });
    setUnlocked(true); setValue(''); setFirst(''); setMsg('');
  }, [value, first]);

  const submitVerify = useCallback(async () => {
    if (!pin) return;
    const now = Date.now();
    let lock = readLock();
    if (isLocked(lock, now)) return;
    if (await verifyPin(value, pin)) { writeLock(afterSuccess()); setUnlocked(true); setMsg(''); }
    else { lock = afterFailure(lock, now); writeLock(lock); setMsg(isLocked(lock, now) ? '' : `Sai PIN. Còn ${5 - lock.failures} lần thử.`); }
    setValue('');
  }, [value, pin]);

  if (store.getState().loadError) return <Screen title="Không mở được dữ liệu" hint={store.getState().loadError} >{null}</Screen>;
  if (!PIN_LOCK_ENABLED || unlocked) return <>{children}</>;
  if (!pin) {
    return (
      <Screen title={first ? 'Nhập lại PIN để xác nhận' : 'Tạo mã PIN'} hint="App khóa bằng PIN mỗi lần mở. PIN chỉ lưu trên máy này, không có cách khôi phục: hãy nhớ kỹ.">
        <Pad value={value} onChange={setValue} onEnter={() => void submitCreate()} />
        <p className="err-text m-0" role="alert">{msg}</p>
      </Screen>
    );
  }
  const lock = readLock();
  const locked = isLocked(lock, Date.now());
  const mins = Math.ceil(remainingLockMs(lock, Date.now()) / 1000);
  return (
    <Screen title="Nhập PIN" hint={locked ? `Sai quá 5 lần. Thử lại sau ${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}.` : undefined}>
      <Pad value={value} onChange={setValue} onEnter={() => void submitVerify()} disabled={locked} />
      <p className="err-text m-0" role="alert">{msg}</p>
    </Screen>
  );
}
