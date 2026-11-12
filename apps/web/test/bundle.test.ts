import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))
const outDir = join(root, '..', '..', '.scratch', 'bundle-test')

describe('the production bundle', () => {
  it('keeps xterm.js out of the first chunk and ships it in a chunk of its own', async () => {
    await build({ root, logLevel: 'silent', build: { outDir, emptyOutDir: true } })
    try {
      const assets = join(outDir, 'assets')
      const html = readFileSync(join(outDir, 'index.html'), 'utf8')
      const entry = /src="\/assets\/(index-[^"]+\.js)"/.exec(html)?.[1]
      expect(entry).toBeDefined()
      const entrySource = readFileSync(join(assets, entry ?? ''), 'utf8')
      const lazy = readdirSync(assets).filter((name) => name.endsWith('.js') && name !== entry)
      const holders = lazy.filter((name) => readFileSync(join(assets, name), 'utf8').includes('xterm-viewport'))
      expect(entrySource).not.toContain('xterm-viewport')
      expect(holders).toHaveLength(1)
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  }, 60_000)
})
