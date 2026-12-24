import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/ws': {
        target: 'ws://127.0.0.1:4080',
        ws: true,
      },
      '/health': {
        target: 'http://127.0.0.1:4080',
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
