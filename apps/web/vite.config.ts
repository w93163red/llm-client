import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const API_TARGET = `http://127.0.0.1:${process.env['MISHU_PORT'] ?? '4317'}`

export default defineConfig({
  plugins: [react()],
  build: { cssTarget: ['chrome123', 'safari17.5'] },
  server: {
    host: '0.0.0.0',
    proxy: { '/api': { target: API_TARGET, changeOrigin: false, ws: true } },
  },
})
