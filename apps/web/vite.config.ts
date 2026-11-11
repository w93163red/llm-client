import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const API_TARGET = `http://127.0.0.1:${process.env['MISHU_PORT'] ?? '4317'}`

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    proxy: { '/api': { target: API_TARGET, changeOrigin: false } },
  },
})
