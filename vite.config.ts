import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:4321',
      '/auth': 'http://127.0.0.1:4321',
      '/vendor': 'http://127.0.0.1:4321',
      '/oc-assets': 'http://127.0.0.1:4321',
      '/mcp': 'http://127.0.0.1:4321',
      '/ws': {
        target: 'ws://127.0.0.1:4321',
        ws: true,
      },
    },
  },
});
