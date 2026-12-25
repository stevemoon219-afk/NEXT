import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',   // the island is loaded from a file inside the app
  plugins: [react()],
  server: {
    port: 5175,
    strictPort: true,
    // Proxy API calls to the FastAPI backend during development
    proxy: {
      '/api':      { target: 'http://localhost:8000', changeOrigin: true },
      '/chat':     { target: 'http://localhost:8000', changeOrigin: true },
      '/stt':      { target: 'http://localhost:8000', changeOrigin: true },
      '/upload':   { target: 'http://localhost:8000', changeOrigin: true },
      '/memory':   { target: 'http://localhost:8000', changeOrigin: true },
      '/schedule': { target: 'http://localhost:8000', changeOrigin: true },
      '/news':     { target: 'http://localhost:8000', changeOrigin: true },
      '/agents':   { target: 'http://localhost:8000', changeOrigin: true },
      '/ws':       { target: 'ws://localhost:8000',   ws: true },
    },
  },
  build: {
    outDir: 'dist',
    rollupOptions: { input: ['index.html', 'notch.html', 'overlay.html', 'tutor.html'] },   // phone chat, notch island, bubbles, tutor
  },
});
