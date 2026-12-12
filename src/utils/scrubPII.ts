// Che chuỗi ≥ 12 chữ số liền và số điện thoại (Chốt chặn 2) trước khi gửi AI hoặc nhập ghi chú.
export function scrubPII(text: string): string {
  return text
    .replace(/\d{12,}/g, '***')
    .replace(/(?<![\d.,])(?:\+?84|0)[\s.-]?\d{2,3}[\s.-]?\d{3}[\s.-]?\d{3,4}(?![\d.,])/g, '[sđt]');
}
