import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))
const outDir = join(root, '..', '..', '.scratch', 'bundle-writing-test')
const CDN = /cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com/

describe('the production bundle with PDF.js and KaTeX', () => {
  it('ships both in chunks of their own, keeps them out of the first chunk, and loads nothing from a CDN', async () => {
    await build({ root, logLevel: 'silent', build: { outDir, emptyOutDir: true } })
    try {
      const assets = join(outDir, 'assets')
      const html = readFileSync(join(outDir, 'index.html'), 'utf8')
      const entry = /src="\/assets\/(index-[^"]+\.js)"/.exec(html)?.[1] ?? ''
      const entrySource = readFileSync(join(assets, entry), 'utf8')
      const lazy = readdirSync(assets).filter((name) => name.endsWith('.js') && name !== entry)
      const holding = (marker: string) => lazy.filter((name) => readFileSync(join(assets, name), 'utf8').includes(marker))

      expect(entry).not.toBe('')
      expect(entrySource.includes('KaTeX parse error')).toBe(false)
      expect(entrySource.includes('pagesinit')).toBe(false)
      expect(holding('KaTeX parse error')).toHaveLength(1)
      expect(holding('pagesinit')).toHaveLength(1)
      expect(lazy.some((name) => name.startsWith('pdf.worker') && statSync(join(assets, name)).size > 500_000)).toBe(true)
      expect(readdirSync(assets).filter((name) => /^KaTeX_.*\.(ttf|woff)$/.test(name))).toEqual([])
      expect(readdirSync(assets).filter((name) => /^KaTeX_.*\.woff2$/.test(name)).length).toBeGreaterThan(10)

      const everything = [html, ...readdirSync(assets).filter((name) => /\.(js|css)$/.test(name)).map((name) => readFileSync(join(assets, name), 'utf8'))]
      expect(everything.filter((text) => CDN.test(text))).toEqual([])
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  }, 60_000)
})
