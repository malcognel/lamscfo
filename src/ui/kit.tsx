// Bộ thành phần Dusk Glass dùng chung.
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { formatVnd, formatVndShort } from '../utils/moneyParser';
import { useUi } from './ctx';

/** Mọi số tiền đi qua đây (design system 9.2). */
export function Money({ amount, sign, short, className = '' }: { amount: number; sign?: 'income' | 'expense' | 'none'; short?: boolean; className?: string }) {
  const { privacy } = useUi();
  if (privacy) return <span className={`money ${className}`} aria-label="Số tiền đã ẩn">•••••</span>;
  const abs = Math.abs(amount);
  const text = short ? formatVndShort(abs) : formatVnd(abs);
  const body = text.endsWith('đ') ? <>{text.slice(0, -1)}<span className="u">đ</span></> : text;
  const neg = amount < 0;
  const prefix = sign === 'income' ? '+' : sign === 'expense' ? '−' : neg ? '−' : '';
  const color = sign === 'income' ? 'c-success' : neg && sign !== 'expense' ? 'c-danger' : '';
  return <span className={`money ${color} ${className}`} aria-label={`${prefix === '−' ? 'trừ ' : ''}${formatVnd(abs)}`}>{prefix}{body}</span>;
}

export function Seg<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: Array<[T, string]>; label: string }) {
  return (
    <div className="seg" role="tablist" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} role="tab" aria-selected={value === v} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

const sheetStack: object[] = [];

/** `lead`: nút đóng ở bên trái, tiêu đề ở giữa (kiểu màn Thêm giao dịch của Money Lover). */
export function Sheet({ title, onClose, children, lead }: { title: string; onClose: () => void; children: ReactNode; lead?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const me = {}; sheetStack.push(me);
    // Chỉ sheet trên cùng nhận phím Esc, để đóng sheet con không kéo theo sheet cha.
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && sheetStack[sheetStack.length - 1] === me) onClose(); };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); sheetStack.splice(sheetStack.indexOf(me), 1); prev?.focus?.(); };
  }, [onClose]);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet glass-3" role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <div className="grab" />
        {lead ? (
          <div className="flex items-center mb-3" style={{ gap: 12 }}>
            <button className="btn btn-glass btn-icon" aria-label="Đóng" onClick={onClose}><X size={20} strokeWidth={1.75} /></button>
            <h2 className="t-h3 m-0 flex-1 text-center">{title}</h2>
            <span style={{ width: 48, flex: 'none' }} aria-hidden="true" />
          </div>
        ) : (
          <div className="flex items-center justify-between mb-3">
            <h2 className="t-h2 m-0">{title}</h2>
            <button className="btn btn-glass btn-icon" aria-label="Đóng" onClick={onClose}><X size={20} strokeWidth={1.75} /></button>
          </div>
        )}
        {children}
      </div>
    </>
  );
}

export function Empty({ icon, title, hint, action }: { icon: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center text-center gap-2 py-8">
      <div className="ico ico-lg">{icon}</div>
      <div className="t-h3">{title}</div>
      {hint && <div className="t-small c-sec max-w-[280px]">{hint}</div>}
      {action}
    </div>
  );
}

export function ToastHost() {
  const { toasts, dismissToast } = useUi();
  return (
    <>
      {toasts.map((t) => (
        <div key={t.id} className="toast glass-3" role="status">
          <span className="t-small" style={{ fontWeight: 600 }}>{t.text}</span>
          {t.undo && <button className="btn btn-sm" onClick={() => { t.undo!(); dismissToast(t.id); }}>Hoàn tác</button>}
        </div>
      ))}
    </>
  );
}

export const Banner = ({ tone, title, text, action }: { tone: 'info' | 'warn' | 'red'; title: string; text?: string; action?: ReactNode }) => (
  <div className="glass-1 card-sm flex items-center gap-3" role="status">
    <span className={`chip-status ${tone === 'red' ? 'chip-red' : tone === 'warn' ? 'chip-warn' : 'chip-neutral'}`} style={{ borderRadius: 999, width: 12, height: 12, padding: 0 }} aria-hidden="true" />
    <div className="flex-1 min-w-0">
      <div className="t-small" style={{ fontWeight: 600 }}>{title}</div>
      {text && <div className="t-cap c-sec">{text}</div>}
    </div>
    {action}
  </div>
);

export const downloadText = (name: string, text: string, mime = 'application/json'): void => {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
