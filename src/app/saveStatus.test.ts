import { describe, expect, it } from 'vitest';
import { cloudProtected, computeSaveState, formatSavedAt, saveLabel, saveTone } from './saveStatus';
import { needsBackupBanner } from './backup';

const base = { configured: true, syncStatus: 'IDLE' as const, pending: 0, lastSyncAt: '2026-12-13T10:53:00+07:00' };

describe('trạng thái lưu lên Google', () => {
  it('chưa kết nối', () => { const s = computeSaveState({ ...base, configured: false }); expect(s.kind).toBe('NOT_CONNECTED'); expect(saveTone(s)).toBe('red'); });
  it('đã lưu: hiện giờ và ngày', () => { const s = computeSaveState(base); expect(saveLabel(s)).toBe('Đã lưu lên Google lúc 10:53 13/12'); expect(saveTone(s)).toBe('ok'); });
  it('còn bản ghi chờ thì đang lưu', () => expect(computeSaveState({ ...base, pending: 5 })).toEqual({ kind: 'SAVING', pending: 5 }));
  it('offline có bản ghi chờ', () => { const s = computeSaveState({ ...base, pending: 2, syncStatus: 'OFFLINE' }); expect(s.kind).toBe('WAITING'); expect(saveLabel(s)).toContain('Đang offline: 2 bản ghi đang chờ'); });
  it('sai secret là đỏ, kể cả khi không còn bản ghi chờ', () => { const s = computeSaveState({ ...base, syncStatus: 'AUTH_ERROR' }); expect(saveTone(s)).toBe('red'); });
  it('kết nối rồi nhưng chưa lưu lần nào', () => expect(computeSaveState({ ...base, lastSyncAt: undefined }).kind).toBe('IDLE_NEVER'));
  it('định dạng giờ', () => expect(formatSavedAt('2026-01-05T07:08:09+07:00')).toBe('07:08 05/01'));
});

describe('banner backup tay chỉ là phương án phụ', () => {
  const saved = computeSaveState(base);
  it('đã lưu gần đây → không nhắc dù là Chủ nhật', () => { expect(cloudProtected(saved, '2026-12-13')).toBe(true); expect(needsBackupBanner(0, '2026-12-13', undefined, true)).toBe(false); });
  it('lần lưu cuối quá 3 ngày → không coi là an toàn', () => expect(cloudProtected(saved, '2026-12-20')).toBe(false));
  it('chưa kết nối → vẫn nhắc vào Chủ nhật như cũ', () => { expect(needsBackupBanner(0, '2026-12-13', undefined, false)).toBe(true); expect(needsBackupBanner(1, '2026-12-14', undefined, false)).toBe(false); });
  it('còn bản ghi chờ thì chưa an toàn', () => expect(cloudProtected(computeSaveState({ ...base, pending: 1 }), '2026-12-13')).toBe(false));
});
