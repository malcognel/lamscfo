// Ảnh cho Quick-Add: thu nhỏ và nén thành JPEG ngay trên máy (canvas vẽ lại nên mất EXIF, kể cả vị trí GPS),
// chỉ giữ trong bộ nhớ đến khi gửi AI đọc. Không lưu ảnh vào localStorage, backup hay Google Sheet.
export const IMG_MAX_SIDE = 1280;
export const IMG_MIN_SIDE = 640;
export const IMG_MAX_B64 = 340_000;        // nhỏ hơn trần 380.000 của Code.gs, chừa lề cho phong bì JSON
export const IMG_MAX_INPUT_BYTES = 25 * 1024 * 1024;
export const IMG_MAX_ATTEMPTS = 8;

export interface PreparedImage { mediaType: 'image/jpeg'; data: string; previewUrl: string; width: number; height: number }

export function fitWithin(w: number, h: number, max: number): { width: number; height: number } {
  if (!(w > 0) || !(h > 0)) return { width: 1, height: 1 };
  const k = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/** Mỗi lần vẫn quá lớn: giảm chất lượng trước (tới 0,5), rồi thu nhỏ cạnh dài 20% (tới 640px). */
export function nextAttempt(q: number, side: number): { q: number; side: number } | null {
  if (q > 0.5) return { q: Math.round((q - 0.1) * 100) / 100, side };
  const s = Math.floor(side * 0.8);
  return s >= IMG_MIN_SIDE ? { q: 0.7, side: s } : null;
}

export const stripDataUrl = (u: string): string => u.slice(u.indexOf(',') + 1);

export class ImageError extends Error {}

const blobToB64 = (b: Blob): Promise<string> => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(stripDataUrl(String(r.result)));
  r.onerror = () => rej(new ImageError('Không đọc được ảnh.'));
  r.readAsDataURL(b);
});
const toBlob = (c: HTMLCanvasElement, q: number): Promise<Blob> => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new ImageError('Không nén được ảnh.'))), 'image/jpeg', q));

export async function prepareImage(file: Blob): Promise<PreparedImage> {
  if (!file.type.startsWith('image/')) throw new ImageError('Chỉ nhận tệp ảnh.');
  if (file.size > IMG_MAX_INPUT_BYTES) throw new ImageError('Ảnh quá lớn (tối đa 25MB).');
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new ImageError('Không đọc được ảnh này. Hãy chụp lại hoặc dùng ảnh JPG/PNG.'); }
  try {
    let at: { q: number; side: number } | null = { q: 0.75, side: IMG_MAX_SIDE };
    for (let i = 0; at && i < IMG_MAX_ATTEMPTS; i++) {
      const { width, height } = fitWithin(bmp.width, bmp.height, at.side);
      const c = document.createElement('canvas'); c.width = width; c.height = height;
      const g = c.getContext('2d');
      if (!g) throw new ImageError('Trình duyệt không xử lý được ảnh.');
      g.fillStyle = '#fff'; g.fillRect(0, 0, width, height); g.drawImage(bmp, 0, 0, width, height);
      const blob = await toBlob(c, at.q);
      const data = await blobToB64(blob);
      if (data.length <= IMG_MAX_B64) return { mediaType: 'image/jpeg', data, previewUrl: URL.createObjectURL(blob), width, height };
      at = nextAttempt(at.q, at.side);
    }
    throw new ImageError('Ảnh vẫn quá lớn sau khi thu nhỏ. Hãy chụp gần hơn vào hóa đơn.');
  } finally { bmp.close(); }
}
