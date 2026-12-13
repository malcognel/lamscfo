// Đổi chữ → số tiền (số nguyên) và hiển thị tiền. Không dùng số thực, không toFixed.

export type ParseVndResult =
  | { kind: 'OK'; amount: number; needsConfirm: boolean }
  | { kind: 'AMBIGUOUS'; reason: string }
  | { kind: 'REJECTED'; reason: string };

const UNITS: Record<string, { mult: number; confirm?: boolean }> = {
  k: { mult: 1_000 },
  nghìn: { mult: 1_000 },
  ngàn: { mult: 1_000 },
  tr: { mult: 1_000_000 },
  triệu: { mult: 1_000_000 },
  củ: { mult: 1_000_000, confirm: true },
  lít: { mult: 100_000, confirm: true },
  tỷ: { mult: 1_000_000_000 },
  tỉ: { mult: 1_000_000_000 },
};
const MAX_AMOUNT = 1_000_000_000_000;

const rej = (reason: string): ParseVndResult => ({ kind: 'REJECTED', reason });
const amb = (reason: string): ParseVndResult => ({ kind: 'AMBIGUOUS', reason });

/** Quy tắc F.3: chữ sau đơn vị là phần thập phân; số trần < 1,000 mơ hồ. */
export function parseVndAmount(input: string): ParseVndResult {
  let s = input.normalize('NFC').trim().toLowerCase();
  s = s.replace(/₫|vnđ|vnd|đồng/g, '').replace(/đ$/, '').replace(/\s+/g, '');
  if (s === '') return rej('Không có số tiền');

  // Có đơn vị: <số>[.,<1-2 chữ số>]<đơn vị>[<chữ số thập phân kiểu 1tr2>]
  const withUnit = /^(\d+)(?:[.,](\d+))?(k|nghìn|ngàn|tr|triệu|củ|lít|tỷ|tỉ)(\d{1,3})?$/.exec(s);
  if (withUnit) {
    const [, intPart, decPart, unitName, suffix] = withUnit as unknown as [string, string, string | undefined, string, string | undefined];
    if (decPart !== undefined && suffix !== undefined) return rej('Vừa có dấu thập phân vừa có số sau đơn vị');
    if (decPart !== undefined && decPart.length > 2) return rej('Dấu chấm/phẩy kiểu hàng nghìn đi cùng đơn vị, ví dụ 1.500tr');
    const unit = UNITS[unitName]!;
    const frac = decPart ?? suffix ?? '';
    const scale = 10 ** frac.length;
    const numerator = (Number(intPart) * scale + (frac ? Number(frac) : 0)) * unit.mult;
    if (numerator % scale !== 0) return rej('Số tiền có phần lẻ dưới 1đ');
    const amount = numerator / scale;
    if (amount <= 0) return rej('Số tiền phải lớn hơn 0');
    if (amount > MAX_AMOUNT) return rej('Số tiền quá lớn');
    return { kind: 'OK', amount, needsConfirm: !!unit.confirm };
  }

  // Không đơn vị: nhóm hàng nghìn (1.200.000 / 1,200,000) hoặc số nguyên trần
  let value: number;
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(s)) {
    value = Number(s.replace(/[.,]/g, ''));
  } else if (/^\d+$/.test(s)) {
    value = Number(s);
    if (value > 0 && value < 1000) return amb('Số trần dưới 1,000: ý bạn là đồng hay nghìn đồng?');
  } else if (/^\d+[.,]\d{1,2}$/.test(s)) {
    return amb('Số thập phân không có đơn vị: ý bạn là bao nhiêu?');
  } else {
    return rej('Không đọc được số tiền');
  }
  if (value <= 0) return rej('Số tiền phải lớn hơn 0');
  if (value > MAX_AMOUNT) return rej('Số tiền quá lớn');
  return { kind: 'OK', amount: value, needsConfirm: false };
}

const groupThousands = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** 15500000 → "15,500,000đ" */
export function formatVnd(n: number): string {
  return n < 0 ? `-${groupThousands(-n)}đ` : `${groupThousands(n)}đ`;
}

const roundDiv = (a: number, b: number) => Math.floor((a * 2 + b) / (2 * b)); // nửa lên, a ≥ 0
const tenths = (t: number) => `${Math.floor(t / 10)}${t % 10 ? `.${t % 10}` : ''}`;

/** Chỉ để hiển thị (nửa lên, bỏ .0): 15,500,000 → "15.5tr", 850,000 → "850k", 999 → "999đ". */
export function formatVndShort(n: number): string {
  if (n < 0) return `-${formatVndShort(-n)}`;
  if (n < 1000) return `${n}đ`;
  const k = roundDiv(n, 1000);
  if (k < 1000) return `${k}k`;
  const trTenths = roundDiv(n, 100_000);
  if (trTenths < 10_000) return `${tenths(trTenths)}tr`;
  return `${tenths(roundDiv(n, 100_000_000))}tỷ`;
}
