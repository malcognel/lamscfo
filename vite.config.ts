import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base theo tên repo GitHub Pages (K1 4.6)
export default defineConfig({
  base: '/lamscfo/',
  plugins: [react()],
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
