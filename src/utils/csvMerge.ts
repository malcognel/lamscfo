// Gộp nhiều file CSV cùng định dạng (ví dụ 11 file tháng) thành một văn bản CSV để Importer xử lý một lần.
export type MergeResult = { ok: true; text: string; files: number; rows: number } | { ok: false; error: string };

const normHeader = (s: string): string => s.replace(/^﻿/, '').replace(/\s+/g, '').toLowerCase();

export function mergeCsvTexts(inputs: Array<{ name: string; text: string }>): MergeResult {
  if (inputs.length === 0) return { ok: false, error: 'Chưa chọn file.' };
  let header = ''; const bodies: string[] = []; let rows = 0;
  for (const f of inputs) {
    const lines = f.text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
    const h = lines.findIndex((l) => l.trim() !== '');
    if (h < 0) continue;
    const head = lines[h]!.trim();
    if (!header) header = head;
    else if (normHeader(head) !== normHeader(header)) return { ok: false, error: `File "${f.name}" có tiêu đề cột khác các file trước. Không gộp được.` };
    const body = lines.slice(h + 1).filter((l) => l.trim() !== '');
    rows += body.length; bodies.push(...body);
  }
  if (!header) return { ok: false, error: 'Các file đều rỗng.' };
  return { ok: true, text: `${header}\n${bodies.join('\n')}\n`, files: inputs.length, rows };
}
