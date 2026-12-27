import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 5000 },
  server: { proxy: { '/api': 'http://127.0.0.1:4760', '/ws': { target: 'ws://127.0.0.1:4760', ws: true } } },
});
