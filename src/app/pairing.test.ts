import { describe, expect, it } from 'vitest';
import { decodePairing, encodePairing, pairingLink, takePairingFromHash, urlTail, validatePairing } from './pairing';

const URL_OK = 'https://script.google.com/macros/s/AKfycbzFAKEFAKEFAKE1234567890/exec';
const SECRET = 'fake-secret-fake-secret-1234567';

describe('ghép nối thiết bị', () => {
  it('mã hóa rồi giải mã đúng, kể cả khi dán cả liên kết', () => {
    const code = encodePairing({ url: URL_OK, secret: SECRET });
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    const a = decodePairing(code);
    expect(a).toEqual({ ok: true, data: { url: URL_OK, secret: SECRET } });
    const link = pairingLink({ url: URL_OK, secret: SECRET }, 'https://x.github.io/lamscfo/');
    expect(link).toContain('#pair=');
    expect(decodePairing(link)).toEqual(a);
    expect(decodePairing(`  ${link}\n`)).toEqual(a);
  });
  it('từ chối URL không phải Apps Script', () => {
    for (const u of ['http://script.google.com/macros/s/AKfycbzFAKEFAKE12345/exec', 'https://evil.example.com/macros/s/AKfycbzFAKEFAKE12345/exec', 'https://script.google.com.evil.com/macros/s/AKfycbzFAKEFAKE12345/exec', 'https://script.google.com/macros/s/AKfycbzFAKEFAKE12345/exec?x=1', 'https://user@script.google.com/macros/s/AKfycbzFAKEFAKE12345/exec', 'https://script.google.com/other/exec', 'khong-phai-url']) {
      expect(validatePairing(u, SECRET).ok, u).toBe(false);
    }
    expect(validatePairing('https://script.google.com/a/macros/congty.vn/s/AKfycbzFAKEFAKE12345/exec', SECRET).ok).toBe(true);
  });
  it('từ chối secret ngắn, có khoảng trắng hay ký tự lạ', () => {
    expect(validatePairing(URL_OK, 'ngan').ok).toBe(false);
    expect(validatePairing(URL_OK, 'a'.repeat(12) + ' ' + 'b'.repeat(12)).ok).toBe(false);
    expect(validatePairing(URL_OK, 'é'.repeat(30)).ok).toBe(false);
    expect(validatePairing(URL_OK, 'a'.repeat(201)).ok).toBe(false);
  });
  it('mã hỏng hoặc sai phiên bản bị từ chối, không ném lỗi', () => {
    expect(decodePairing('').ok).toBe(false);
    expect(decodePairing('#pair=abc').ok).toBe(false);
    expect(decodePairing('#pair=' + 'A'.repeat(60)).ok).toBe(false);
    const bad = btoa(JSON.stringify({ v: 2, u: URL_OK, s: SECRET })).replace(/=+$/, '');
    expect(decodePairing(bad).ok).toBe(false);
  });
  it('lấy mã từ fragment và xóa fragment khỏi thanh địa chỉ', () => {
    const calls: Array<[unknown, string, string | undefined]> = [];
    const code = encodePairing({ url: URL_OK, secret: SECRET });
    const got = takePairingFromHash({ hash: `#pair=${code}`, pathname: '/lamscfo/', search: '?a=1' }, { replaceState: (d, t, u) => calls.push([d, t, u]) });
    expect(got).toBe(`pair=${code}`);
    expect(calls).toEqual([[null, '', '/lamscfo/?a=1']]);
    expect(decodePairing(got!).ok).toBe(true);
    const none: unknown[] = [];
    expect(takePairingFromHash({ hash: '#khac', pathname: '/', search: '' }, { replaceState: () => none.push(1) })).toBeNull();
    expect(none).toEqual([]);
  });
  it('urlTail chỉ lộ 6 ký tự cuối', () => { expect(urlTail(URL_OK)).toBe('567890'); });
});
