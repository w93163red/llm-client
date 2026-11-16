import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

const API_TARGET = `http://127.0.0.1:${process.env['MISHU_PORT'] ?? '4317'}`

const KATEX_LEGACY_FONT_FORMATS = /,url\([^)]*\.woff\) format\("woff"\),url\([^)]*\.ttf\) format\("truetype"\)/g

function katexWoff2Only(): Plugin {
  return {
    name: 'mishu-katex-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      return id.includes('katex.min.css') ? { code: code.replace(KATEX_LEGACY_FONT_FORMATS, ''), map: null } : null
    },
  }
}

export default defineConfig({
  plugins: [react(), katexWoff2Only()],
  build: { cssTarget: ['chrome123', 'safari17.5'] },
  server: {
    host: process.env['MISHU_WEB_HOST'] ?? '0.0.0.0',
    proxy: { '/api': { target: API_TARGET, changeOrigin: false, ws: true } },
  },
})
