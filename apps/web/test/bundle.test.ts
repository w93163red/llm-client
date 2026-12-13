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

  it('keeps the shiki themes and grammars out of the chunk that imports Code Block', async () => {
    const probe = join(root, 'test', 'support', 'code-block-entry.ts')
    await build({ root, logLevel: 'silent', build: { outDir, emptyOutDir: true, rolldownOptions: { input: { index: join(root, 'index.html'), probe }, preserveEntrySignatures: 'strict' } } })
    try {
      const assets = join(outDir, 'assets')
      const chunks = readdirSync(assets).filter((name) => name.endsWith('.js'))
      const source = (name: string) => readFileSync(join(assets, name), 'utf8')
      const entry = chunks.find((name) => name.startsWith('probe-'))
      expect(entry).toBeDefined()
      const entrySource = source(entry ?? '')
      expect(entrySource).toContain('loadLanguage')
      expect(entrySource).not.toContain('source.ts')
      expect(entrySource).not.toContain('GitHub Light')
      expect(chunks.filter((name) => name !== entry && source(name).includes('source.ts')).length).toBeGreaterThan(0)
      expect(chunks.filter((name) => name !== entry && source(name).includes('GitHub Light'))).toHaveLength(1)
      const app = chunks.find((name) => name.startsWith('index-'))
      expect(source(app ?? '')).not.toContain('loadLanguage')
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  }, 60_000)

  it('generates the Tailwind classes that a plugin client writes in a .tsx and in a .ts file', async () => {
    await build({ root, logLevel: 'silent', build: { outDir, emptyOutDir: true } })
    try {
      const assets = join(outDir, 'assets')
      const css = readdirSync(assets)
        .filter((name) => name.endsWith('.css'))
        .map((name) => readFileSync(join(assets, name), 'utf8'))
        .join('\n')
      expect(css).toContain('max-h-\\[200px\\]')
      expect(css).toContain('decoration-muted-foreground\\/50')
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  }, 60_000)
})
