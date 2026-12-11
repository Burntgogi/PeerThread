import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.XPAPER_WEB_PORT) || 5180,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:' + (Number(process.env.XPAPER_PORT) || 8787),
        changeOrigin: true,
        ws: true,
      },
    },
  },
})
