// Chạy đồng bộ theo state machine D.1. Phần thuần nằm ở sync.ts; ở đây chỉ điều phối mạng + hẹn giờ.
import { callApi, isConfigured } from './api';
import type { ApiError } from './api';
import { backoffMs, buildBatch, lookupRecord, MAX_NETWORK_FAILURES, applyResponse, PUSH_MAX } from './sync';
import type { Batch, SyncResponse } from './sync';
import type { AppStore } from './store';
import { pendingCount } from './mutations';

export interface RunnerOptions {
  fetchImpl?: typeof fetch;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
  random?: () => number;
  maxLoops?: number;
}

export class SyncRunner {
  private running = false;
  private failures = 0;
  private timer: unknown;
  constructor(private store: AppStore, private opts: RunnerOptions = {}) {}

  private setT = (fn: () => void, ms: number): unknown => (this.opts.setTimer ?? setTimeout)(fn, ms);
  private clearT = (h: unknown): void => (this.opts.clearTimer ?? ((x) => clearTimeout(x as never)))(h);

  /** Gọi khi có thay đổi mới (debounce 2s), mở app, quay lại tab, bấm Đồng bộ ngay. */
  requestSoon(ms = 2000): void {
    if (this.timer) this.clearT(this.timer);
    this.timer = this.setT(() => { this.timer = undefined; void this.run(); }, ms);
  }
  /** Cài đặt đổi URL/secret: thoát AUTH_ERROR. */
  resetAuth(): void { this.failures = 0; this.store.setSync('IDLE'); }

  async run(): Promise<void> {
    if (this.running) return;
    const st = this.store.getState();
    if (st.syncStatus === 'AUTH_ERROR' || st.syncStatus === 'BLOCKED') return;
    if (!isConfigured(st.settings)) return;
    this.running = true;
    try {
      for (let loop = 0; loop < (this.opts.maxLoops ?? 50); loop++) {
        const { core, settings } = this.store.getState();
        const batch = buildBatch(core, this.batchMax);
        if (batch.items.length === 0 && loop > 0 && !this.hasMoreFlag) break;
        this.store.setSync('SYNCING');
        const res = await callApi<SyncResponse>(settings, 'SYNC_ALL', { cursor: core.meta.cursor, push: batch.push, pullLimit: 200 }, { fetchImpl: this.opts.fetchImpl });
        if (!res.ok) { this.onError(res.error, batch); return; }
        this.failures = 0; this.batchMax = PUSH_MAX;
        this.applyOk(batch, res.data);
        this.hasMoreFlag = res.data.hasMore;
        if (!res.data.hasMore && pendingCount(this.store.getState().core.meta) === 0) break;
      }
      this.store.setSync('IDLE', undefined);
      const m = this.store.getState().core.meta;
      this.store.update((c) => ({ ...c, meta: { ...m, lastSyncAt: this.store.nowIso(), lastError: undefined } }));
    } finally { this.running = false; }
  }
  private hasMoreFlag = false;
  private batchMax = PUSH_MAX;

  private applyOk(sent: Batch, data: SyncResponse): void {
    const before = this.store.getState().core;
    const sentTs = new Map<string, string>();
    for (const [entity, recs] of Object.entries(sent.push)) for (const r of recs ?? []) sentTs.set(`${entity}:${r.id}`, r.updatedAt);
    const applied = applyResponse(before, sent.items, data);
    this.store.commit(applied);
    // Bản ghi bị sửa trong lúc lô đang bay: đưa lại hàng đợi.
    const rejected = new Set(data.rejected.map((r) => `${r.entity}:${r.id}`));
    for (const it of sent.items) {
      const k = `${it.entity}:${it.id}`;
      if (rejected.has(k)) continue;
      const cur = lookupRecord(this.store.getState().core, it.entity, it.id);
      if (cur && cur.updatedAt !== sentTs.get(k)) this.store.requeueRecord(it.entity, it.id);
    }
  }

  private onError(e: ApiError, sent: Batch): void {
    if (e.code === 'UNAUTHORIZED') { this.store.setSync('AUTH_ERROR', 'APP_SECRET sai. Nhập lại ở Cài đặt.'); return; }
    if (e.code === 'SCHEMA_MISMATCH') { this.store.setSync('BLOCKED', 'Cần cập nhật app.'); return; }
    if (e.code === 'NOT_CONFIGURED') { this.store.setSync('IDLE'); return; }
    if (e.code === 'PAYLOAD_TOO_LARGE' && sent.items.length > 1) { this.batchMax = Math.max(1, Math.floor(sent.items.length / 2)); this.store.setSync('BACKOFF', 'Lô quá lớn, thử lại lô nhỏ hơn.'); this.timer = this.setT(() => { this.timer = undefined; void this.run(); }, 1000); return; }
    if (e.code === 'CLOCK_SKEW') { this.store.setSync('BLOCKED', 'Đồng hồ máy lệch. Chỉnh giờ rồi thử lại.'); return; }
    if (!e.retryable) { this.store.setSync('BLOCKED', e.message); return; }
    this.failures += 1;
    if (e.code === 'NETWORK' && typeof navigator !== 'undefined' && navigator.onLine === false) { this.store.setSync('OFFLINE', e.message); return; }
    if (this.failures >= MAX_NETWORK_FAILURES) { this.store.setSync('OFFLINE', 'Đã thử nhiều lần. Bấm Đồng bộ ngay khi có mạng.'); return; }
    const wait = backoffMs(this.failures, (this.opts.random ?? Math.random)());
    this.store.setSync('BACKOFF', e.message);
    this.timer = this.setT(() => { this.timer = undefined; void this.run(); }, wait);
  }
}
