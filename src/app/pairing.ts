// Ghép nối thiết bị: mang Web App URL + APP_SECRET từ máy đã kết nối sang máy mới mà không phải gõ tay.
// Mã nằm trong phần fragment (#pair=...) của liên kết nên trình duyệt không bao giờ gửi nó lên máy chủ
// (GitHub Pages, Referer và log máy chủ đều không thấy). App đọc rồi xóa fragment khỏi thanh địa chỉ ngay.
// Mã chứa APP_SECRET dạng đọc được: coi như mật khẩu, không đưa vào backup, không ghi log.
import { MIN_SECRET_LENGTH } from './api';

export const PAIR_PREFIX = 'pair=';
const MAX_SECRET = 200;
const SCRIPT_PATH = /^\/(?:a\/macros\/[A-Za-z0-9.-]+\/|macros\/)s\/[A-Za-z0-9_-]{10,200}\/exec$/;

export interface PairingData { url: string; secret: string }
export type PairingResult = { ok: true; data: PairingData } | { ok: false; reason: string };

const b64urlEncode = (s: string): string => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlDecode = (s: string): string => atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));

/** URL phải đúng Web App của Apps Script (https, script.google.com, đường dẫn /macros/s/<id>/exec). */
export function validatePairing(url: string, secret: string): PairingResult {
  let u: URL;
  try { u = new URL(url.trim()); } catch { return { ok: false, reason: 'Web App URL không hợp lệ.' }; }
  if (u.protocol !== 'https:' || u.hostname !== 'script.google.com' || u.port !== '' || u.username || u.password || u.search || u.hash || !SCRIPT_PATH.test(u.pathname)) {
    return { ok: false, reason: 'Web App URL phải là liên kết triển khai Apps Script (https://script.google.com/macros/s/…/exec).' };
  }
  if (secret.length < MIN_SECRET_LENGTH || secret.length > MAX_SECRET || /\s/.test(secret) || /[^\x21-\x7e]/.test(secret)) {
    return { ok: false, reason: `APP_SECRET phải từ ${MIN_SECRET_LENGTH} ký tự, không có khoảng trắng.` };
  }
  return { ok: true, data: { url: u.href, secret } };
}

export function encodePairing(d: PairingData): string {
  return b64urlEncode(JSON.stringify({ v: 1, u: d.url.trim(), s: d.secret }));
}

/** Nhận mã thô, hoặc cả liên kết có "#pair=...". */
export function decodePairing(input: string): PairingResult {
  let code = input.trim();
  const i = code.indexOf(PAIR_PREFIX);
  if (i >= 0) code = code.slice(i + PAIR_PREFIX.length);
  code = code.replace(/[^A-Za-z0-9_-]/g, '');
  if (code.length < 20 || code.length > 2000) return { ok: false, reason: 'Mã ghép nối không đúng.' };
  try {
    const o = JSON.parse(b64urlDecode(code)) as { v?: unknown; u?: unknown; s?: unknown };
    if (o.v !== 1 || typeof o.u !== 'string' || typeof o.s !== 'string') return { ok: false, reason: 'Mã ghép nối không đúng phiên bản.' };
    return validatePairing(o.u, o.s);
  } catch { return { ok: false, reason: 'Mã ghép nối không đọc được.' }; }
}

export function pairingLink(d: PairingData, base: string): string {
  return `${base}#${PAIR_PREFIX}${encodePairing(d)}`;
}

/** 6 ký tự cuối của mã triển khai, để người dùng nhận ra đúng bản mình. Không lộ cả URL. */
export const urlTail = (url: string): string => url.replace(/\/exec$/, '').slice(-6);

interface Loc { hash: string; pathname: string; search: string }
interface Hist { replaceState: (d: unknown, t: string, url?: string) => void }

/** Gọi MỘT lần khi tải trang: lấy mã trong fragment (nếu có) và xóa fragment khỏi thanh địa chỉ ngay lập tức. */
export function takePairingFromHash(loc: Loc, hist: Hist): string | null {
  const h = loc.hash.startsWith('#') ? loc.hash.slice(1) : loc.hash;
  if (!h.startsWith(PAIR_PREFIX)) return null;
  hist.replaceState(null, '', loc.pathname + loc.search);
  return h;
}

let pendingCode: string | null = null;
export const stashPairing = (code: string | null): void => { pendingCode = code; };
export const peekStashedPairing = (): string | null => pendingCode;
