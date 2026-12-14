// Nhãn (#tag) và trường "Với" của giao dịch. Nhãn lưu một chuỗi "a,b,c" (không dấu #, chữ thường) để đồng bộ sheet như cột văn bản.
export const MAX_TAGS = 5;
export const MAX_TAG_LEN = 24;
export const MAX_TAGS_STR = 120;
export const MAX_WITH_LEN = 80;

/** Tách chuỗi người dùng gõ ("#cafe #sinhnhat", "a, b") thành danh sách nhãn đã chuẩn hóa: bỏ #, chữ thường, bỏ trùng, tối đa MAX_TAGS. */
export function parseTags(input: string | undefined): string[] {
  if (!input) return [];
  const out: string[] = [];
  for (const raw of input.split(/[\s,;]+/)) {
    const t = raw.replace(/^#+/, '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, MAX_TAG_LEN);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}
export const formatTags = (tags: string[]): string | undefined => (tags.length ? tags.join(',') : undefined);
export const tagsOf = (t: { tags?: string }): string[] => parseTags(t.tags);
export const cleanWith = (s: string | undefined): string | undefined => { const v = (s ?? '').trim().slice(0, MAX_WITH_LEN); return v || undefined; };

/** Mọi nhãn đang dùng, nhiều nhất trước. */
export function allTags(txs: Array<{ tags?: string; isDeleted: boolean }>): string[] {
  const c = new Map<string, number>();
  for (const t of txs) if (!t.isDeleted) for (const g of parseTags(t.tags)) c.set(g, (c.get(g) ?? 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'vi')).map(([g]) => g);
}
