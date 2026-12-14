// Ngân sách theo nhóm đi chung bản ghi Config: không cần cột Sheet mới. Chỉ số giả.
import { describe, expect, it } from 'vitest';
import { goldenState } from '../test/fixtures';
import { emptyMeta } from './model';
import { saveConfig, type Core } from './mutations';
import { buildBatch, mergePulled } from './sync';

const NOW = '2026-12-14T10:00:00+07:00';
const core = (): Core => ({ data: { ...goldenState(), recurring: [] }, meta: emptyMeta() });

describe('đồng bộ ngân sách theo nhóm', () => {
  it('lưu ngân sách tạo bản ghi Config chờ đồng bộ, JSON có categoryBudgets', () => {
    const c = saveConfig(core(), { categoryBudgets: { Cafe: 400 } }, NOW);
    const rec = buildBatch(c).push.Config?.[0];
    expect(rec).toBeTruthy();
    expect(JSON.parse(String((rec as Record<string, unknown>).value)).categoryBudgets).toEqual({ Cafe: 400 });
  });
  it('máy khác kéo Config về thì nhận được ngân sách', () => {
    const src = saveConfig(core(), { categoryBudgets: { 'Nhà ở': 1000 } }, NOW);
    const rec = buildBatch(src).push.Config![0] as Record<string, unknown>;
    const other = mergePulled(core(), 'Config', { ...rec, serverSeq: 1 });
    expect(other.data.config.categoryBudgets).toEqual({ 'Nhà ở': 1000 });
  });
});
