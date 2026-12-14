import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { stashPairing, takePairingFromHash } from './app/pairing';

// Liên kết ghép nối: lấy mã trong fragment rồi xóa khỏi thanh địa chỉ TRƯỚC khi vẽ giao diện.
stashPairing(takePairingFromHash(window.location, window.history));

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// PWA: service worker chỉ cache vỏ app (GET cùng nguồn). Không bao giờ cache lời gọi API.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`); });
}
