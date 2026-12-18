import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const api = 'http://127.0.0.1:12001';

export default defineConfig({
  root,
  plugins: [preact()],
  server: {
    host: '0.0.0.0',
    port: 12000,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      '/api': { target: api, changeOrigin: true },
      '/models': { target: api, changeOrigin: true },
      '/exports': { target: api, changeOrigin: true },
      '/tts': { target: api, changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    cssCodeSplit: true,
  },
});
