// Gọi Apps Script Web App (K4 B.1–B.3). text/plain để tránh preflight CORS; APP_SECRET nằm trong thân JSON.
import type { Settings } from './model';

export interface ApiError { code: string; message: string; retryable: boolean }
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

export const MIN_SECRET_LENGTH = 24;
export const isConfigured = (s: Pick<Settings, 'webAppUrl' | 'appSecret'>): boolean =>
  /^https:\/\/script\.google(usercontent)?\.com\//.test(s.webAppUrl.trim()) && s.appSecret.length >= MIN_SECRET_LENGTH;

export function newRequestId(): string {
  const g = globalThis.crypto;
  return g && 'randomUUID' in g ? g.randomUUID() : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

const NETWORK_ERROR: ApiError = { code: 'NETWORK', message: 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.', retryable: true };

export async function callApi<T>(
  settings: Pick<Settings, 'webAppUrl' | 'appSecret'>,
  action: 'CALL_CLAUDE' | 'ADD_TRANSACTION' | 'SYNC_ALL' | 'SAVE_MEMORY',
  payload: unknown,
  opts: { requestId?: string; timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<ApiResult<T>> {
  if (!isConfigured(settings)) return { ok: false, error: { code: 'NOT_CONFIGURED', message: 'Chưa nhập Web App URL và APP_SECRET ở Cài đặt.', retryable: false } };
  const requestId = opts.requestId ?? newRequestId();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 30_000);
  try {
    const res = await (opts.fetchImpl ?? fetch)(settings.webAppUrl.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ v: 1, secret: settings.appSecret, action, requestId, clientTime: new Date().toISOString(), payload }),
      redirect: 'follow',
      signal: ctrl.signal,
    });
    const body = (await res.json()) as { ok?: boolean; data?: T; error?: ApiError };
    if (body && body.ok === true) return { ok: true, data: body.data as T };
    if (body && body.ok === false && body.error) return { ok: false, error: body.error };
    return { ok: false, error: { code: 'SERVER_ERROR', message: 'Phản hồi máy chủ không hợp lệ.', retryable: true } };
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  } finally {
    clearTimeout(timer);
  }
}
