// Khóa PIN (Chốt chặn 4): PBKDF2 + muối, không lưu PIN rõ; sai 5 lần khóa 5 phút. Không có cửa sau.
// TẠM TẮT theo yêu cầu của Lâm (13/12/2026) trong lúc đang xây web. Bật lại: đổi thành true. PIN đã tạo vẫn nằm trong storage.
export const PIN_LOCK_ENABLED = false;
export const PIN_MIN = 4;
export const PIN_MAX = 6;
export const MAX_ATTEMPTS = 5;
export const LOCK_MS = 5 * 60 * 1000;
export const PBKDF2_ITERATIONS = 150_000;

export interface PinRecord { salt: string; hash: string; iterations: number }
export interface LockState { failures: number; lockedUntil: number }

export const isValidPinFormat = (pin: string): boolean => new RegExp(`^\\d{${PIN_MIN},${PIN_MAX}}$`).test(pin);

const toHex = (b: ArrayBuffer | Uint8Array): string => [...new Uint8Array(b instanceof Uint8Array ? b : b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const fromHex = (h: string): Uint8Array => new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16)));

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<string> {
  const subtle = globalThis.crypto.subtle;
  const key = await subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' }, key, 256);
  return toHex(bits);
}

export async function createPinRecord(pin: string, iterations: number = PBKDF2_ITERATIONS): Promise<PinRecord> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return { salt: toHex(salt), hash: await derive(pin, salt, iterations), iterations };
}

export async function verifyPin(pin: string, rec: PinRecord): Promise<boolean> {
  const h = await derive(pin, fromHex(rec.salt), rec.iterations);
  let diff = h.length ^ rec.hash.length; // so sánh thời gian cố định
  for (let i = 0; i < h.length; i++) diff |= h.charCodeAt(i) ^ (rec.hash.charCodeAt(i) || 0);
  return diff === 0;
}

export const isLocked = (s: LockState, now: number): boolean => s.lockedUntil > now;
export const remainingLockMs = (s: LockState, now: number): number => Math.max(0, s.lockedUntil - now);

export function afterFailure(s: LockState, now: number): LockState {
  const failures = s.failures + 1;
  return failures >= MAX_ATTEMPTS ? { failures: 0, lockedUntil: now + LOCK_MS } : { failures, lockedUntil: s.lockedUntil };
}
export const afterSuccess = (): LockState => ({ failures: 0, lockedUntil: 0 });
