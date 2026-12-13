import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// base theo tên repo GitHub Pages (K1 4.6)
export default defineConfig({
  base: '/lamscfo/',
  plugins: [react(), tailwindcss()],
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
