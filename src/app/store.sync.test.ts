// Test store (lưu debounce) + syncRunner (state machine D.1) với fetch giả. Chỉ số giả.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppStore } from './store';
import { KeyValueStorage, MemoryKv } from './storage';
import { SyncRunner } from './syncRunner';
import { saveTransaction, pendingCount } from './mutations';
import { tx } from '../test/fixtures';
import { demoData } from './demo';

const URL_OK = 'https://script.google.com/macros/s/FAKE/exec';
const SECRET = 'x'.repeat(24);
const fixedNow = () => new Date('2026-12-13T05:00:00Z');
const mk = () => {
  const kv = new MemoryKv();
  const storage = new KeyValueStorage(kv);
  const store = new AppStore(storage, { now: fixedNow, saveDelayMs: 10 });
  store.replaceAll({ data: demoData('2026-12-13', store.nowIso()), meta: { pending: {}, cursor: 0, configUpdatedAt: '' } });
  store.updateSettings({ webAppUrl: URL_OK, appSecret: SECRET });
  return { kv, storage, store };
};
const addCafe = (store: AppStore, id: string) => {
  const r = saveTransaction(store.getState().core, tx({ id, date: '2026-12-12', type: 'EXPENSE', amount: 45_000, walletId: store.getState().core.data.wallets[0]!.id, category: 'Cafe', jarId: 'jar_guilt' }), '2026-12-13', store.nowIso());
  expect(r.ok).toBe(true);
  store.commit(r.core);
};
const reply = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body)));
const okData = (over: object = {}) => ({ ok: true, data: { accepted: [], rejected: [], conflicts: [], pull: {}, cursor: 5, hasMore: false, ...over } });

afterEach(() => vi.useRealTimers());

describe('store', () => {
  it('lưu debounce và nạp lại đúng; flush ghi ngay', () => {
    const { storage, store } = mk();
    addCafe(store, 'c1');
    store.flush();
    const back = new AppStore(storage, { now: fixedNow });
    expect(back.getState().core.data.transactions.some((t) => t.id === 'c1')).toBe(true);
    expect(pendingCount(back.getState().core.meta)).toBeGreaterThan(0);
  });
  it('dữ liệu cục bộ mới hơn app: chỉ đọc, không ghi đè', () => {
    const kv = new MemoryKv();
    kv.setItem('cfo.data.v4', JSON.stringify({ schemaVersion: 99, data: {} }));
    const store = new AppStore(new KeyValueStorage(kv), { now: fixedNow });
    expect(store.getState().loadError).toBeTruthy();
    store.updateSettings({ theme: 'dark' });
    store.flush();
    expect(JSON.parse(kv.getItem('cfo.data.v4')!).schemaVersion).toBe(99);
  });
});

describe('syncRunner', () => {
  it('thành công: gửi lô, SYNCED, hết pending, secret nằm trong thân và text/plain', async () => {
    const { store } = mk();
    addCafe(store, 'c1');
    const pend = pendingCount(store.getState().core.meta);
    const f = reply(okData({ accepted: [{ entity: 'Transactions', id: 'c1' }] }));
    await new SyncRunner(store, { fetchImpl: f as never }).run();
    const init = (f.mock.calls as unknown as Array<[string, RequestInit]>)[0]![1];
    expect((init.headers as Record<string, string>)['Content-Type']).toMatch(/text\/plain/);
    const body = JSON.parse(String(init.body));
    expect(body.action).toBe('SYNC_ALL');
    expect(body.secret).toBe(SECRET);
    expect(body.payload.push.Transactions[0].syncStatus).toBeUndefined();
    expect(store.getState().core.data.transactions.find((t) => t.id === 'c1')?.syncStatus).toBe('SYNCED');
    expect(pend).toBeGreaterThan(0);
    expect(store.getState().syncStatus).toBe('IDLE');
  });
  it('UNAUTHORIZED → AUTH_ERROR, giữ PENDING, không gọi lại', async () => {
    const { store } = mk();
    addCafe(store, 'c1');
    const f = reply({ ok: false, error: { code: 'UNAUTHORIZED', message: 'sai', retryable: false } });
    const r = new SyncRunner(store, { fetchImpl: f as never });
    await r.run();
    expect(store.getState().syncStatus).toBe('AUTH_ERROR');
    expect(store.getState().core.data.transactions.find((t) => t.id === 'c1')?.syncStatus).toBe('PENDING');
    await r.run();
    expect(f).toHaveBeenCalledTimes(1);
    r.resetAuth();
    expect(store.getState().syncStatus).toBe('IDLE');
  });
  it('lỗi mạng → BACKOFF hẹn giờ; sau 6 lần liên tiếp dừng (OFFLINE)', async () => {
    const { store } = mk();
    addCafe(store, 'c1');
    const f = vi.fn(async () => { throw new Error('net'); });
    const timers: number[] = [];
    const r = new SyncRunner(store, { fetchImpl: f as never, setTimer: (_fn, ms) => { timers.push(ms); return 1; }, random: () => 0.5 });
    await r.run();
    expect(store.getState().syncStatus).toBe('BACKOFF');
    expect(timers).toEqual([2000]);
    for (let i = 0; i < 5; i++) await r.run();
    expect(store.getState().syncStatus).toBe('OFFLINE');
    expect(timers).toEqual([2000, 4000, 8000, 16000, 32000]);
  });
  it('bản ghi bị sửa khi lô đang bay → được đưa lại hàng đợi', async () => {
    const { store } = mk();
    addCafe(store, 'c1');
    const f = vi.fn(async () => {
      const c = store.getState().core.data.transactions.find((t) => t.id === 'c1')!;
      const r = saveTransaction(store.getState().core, { ...c, note: 'sửa giữa chừng' }, '2026-12-13', '2026-12-13T12:00:00+07:00');
      store.commit(r.core);
      return new Response(JSON.stringify(okData({ accepted: [{ entity: 'Transactions', id: 'c1' }] })));
    });
    await new SyncRunner(store, { fetchImpl: f as never, maxLoops: 1 }).run();
    expect(store.getState().core.meta.pending.Transactions).toContain('c1');
  });
  it('rejected → FAILED, không thử lại tự động', async () => {
    const { store } = mk();
    addCafe(store, 'c1');
    const f = reply(okData({ rejected: [{ entity: 'Transactions', id: 'c1', code: 'VALIDATION_FAILED', message: 'V4' }] }));
    await new SyncRunner(store, { fetchImpl: f as never }).run();
    expect(store.getState().core.data.transactions.find((t) => t.id === 'c1')?.syncStatus).toBe('FAILED');
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('chưa cấu hình URL/secret: không gọi mạng', async () => {
    const { store } = mk();
    store.updateSettings({ webAppUrl: '' });
    const f = reply(okData());
    await new SyncRunner(store, { fetchImpl: f as never }).run();
    expect(f).not.toHaveBeenCalled();
  });
});
