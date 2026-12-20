import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  base: '/hud/',   // served by FastAPI at /hud/ (desktop version)
  server: {
    port: 5174,
    strictPort: true,  // fail clearly instead of silently using a different port
  },
})
