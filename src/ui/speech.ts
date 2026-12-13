// Nhập bằng giọng nói: dùng nhận dạng giọng nói có sẵn của trình duyệt (tiếng Việt), chỉ lấy chữ. App không ghi âm, không lưu âm thanh.
import { useCallback, useEffect, useRef, useState } from 'react';

interface RecResult { isFinal: boolean; 0: { transcript: string } }
interface RecEvent { resultIndex: number; results: ArrayLike<RecResult> }
interface Rec {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  onresult: ((e: RecEvent) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
type RecCtor = new () => Rec;

const ctor = (): RecCtor | null => {
  const w = globalThis as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
export const speechSupported = (): boolean => ctor() !== null;

/** Nối câu vừa nghe vào nội dung đang có: cách nhau dấu phẩy, bỏ dấu chấm cuối, cắt đúng giới hạn ký tự. */
export function appendSpoken(prev: string, spoken: string, max = 300): string {
  const add = spoken.trim().replace(/[.。]+$/, '');
  if (!add) return prev;
  const base = prev.trim();
  const joined = base === '' ? add : /[,;.]$/.test(base) ? `${base} ${add}` : `${base}, ${add}`;
  return joined.slice(0, max);
}

export function describeSpeechError(code: string): string {
  switch (code) {
    case 'not-allowed': case 'service-not-allowed': return 'Chưa cho phép micro. Vào cài đặt trình duyệt để bật micro cho trang này.';
    case 'no-speech': return 'Không nghe thấy gì. Thử nói gần micro hơn.';
    case 'audio-capture': return 'Không tìm thấy micro.';
    case 'network': return 'Mất mạng nên không chuyển giọng nói thành chữ được.';
    case 'language-not-supported': return 'Thiết bị không hỗ trợ nhận dạng tiếng Việt.';
    default: return 'Không nhận dạng được giọng nói. Thử lại hoặc gõ tay.';
  }
}

export interface Speech {
  supported: boolean; listening: boolean; interim: string; error: string;
  start: () => void; stop: () => void;
}

/** onFinal nhận từng câu đã chốt. Câu đang nói dở nằm ở `interim`. */
export function useSpeech(onFinal: (text: string) => void): Speech {
  const recRef = useRef<Rec | null>(null);
  const cb = useRef(onFinal);
  cb.current = onFinal;
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState('');
  const stop = useCallback(() => { recRef.current?.stop(); }, []);
  useEffect(() => () => { recRef.current?.abort(); }, []);
  const start = useCallback(() => {
    const C = ctor();
    if (!C || recRef.current) return;
    const rec = new C();
    rec.lang = 'vi-VN'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]!;
        if (r.isFinal) cb.current(r[0].transcript); else live += r[0].transcript;
      }
      setInterim(live);
    };
    rec.onerror = (e) => { if (e.error !== 'aborted') setError(describeSpeechError(e.error)); };
    rec.onend = () => { recRef.current = null; setListening(false); setInterim(''); };
    recRef.current = rec; setError(''); setListening(true);
    try { rec.start(); } catch { recRef.current = null; setListening(false); setError(describeSpeechError('')); }
  }, []);
  return { supported: speechSupported(), listening, interim, error, start, stop };
}
