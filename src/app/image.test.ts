import { describe, expect, it } from 'vitest';
import { IMG_MAX_B64, IMG_MIN_SIDE, fitWithin, nextAttempt, stripDataUrl } from './image';

describe('ảnh Quick-Add', () => {
  it('thu nhỏ giữ tỉ lệ, không phóng to', () => {
    expect(fitWithin(4000, 3000, 1280)).toEqual({ width: 1280, height: 960 });
    expect(fitWithin(3000, 4000, 1280)).toEqual({ width: 960, height: 1280 });
    expect(fitWithin(800, 600, 1280)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(0, 10, 1280)).toEqual({ width: 1, height: 1 });
  });
  it('giảm chất lượng trước rồi mới thu nhỏ, và dừng được', () => {
    let at: { q: number; side: number } | null = { q: 0.75, side: 1280 };
    const seen: string[] = [];
    for (let i = 0; at && i < 50; i++) { seen.push(`${at.q}/${at.side}`); at = nextAttempt(at.q, at.side); }
    expect(at).toBeNull();
    expect(seen.length).toBeLessThan(20);
    expect(seen[0]).toBe('0.75/1280');
    expect(seen[1]).toBe('0.65/1280');
    expect(Math.min(...seen.map((s) => Number(s.split('/')[1])))).toBeGreaterThanOrEqual(IMG_MIN_SIDE);
  });
  it('trần phía client nhỏ hơn trần server 380.000', () => { expect(IMG_MAX_B64).toBeLessThan(380_000); });
  it('bỏ tiền tố data URL', () => { expect(stripDataUrl('data:image/jpeg;base64,QUJD')).toBe('QUJD'); });
});
