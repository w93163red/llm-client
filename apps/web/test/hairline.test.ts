import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

function stylesheets(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return stylesheets(path)
    return name.endsWith('.css') ? [path] : []
  })
}

const SRC = join(import.meta.dirname, '../src')

describe('hairline rings', () => {
  it('no stylesheet draws a half pixel ring with a box shadow', () => {
    const offenders = stylesheets(SRC).filter((file) => /box-shadow:[^;]*\b0 0 0 \.5px/.test(readFileSync(file, 'utf8')))
    expect(offenders).toEqual([])
  })

  it('no token draws a half pixel ring with a shadow', () => {
    expect(readFileSync(join(SRC, 'styles/tokens.css'), 'utf8')).not.toMatch(/--[\w-]+:[^;]*\b0 0 0 \.5px/)
  })

  it('the hairline is one pixel below 2x and half a pixel from 2x', () => {
    const tokens = readFileSync(join(SRC, 'styles/tokens.css'), 'utf8')
    expect(tokens).toMatch(/--hairline: \.5px;/)
    expect(tokens).toMatch(/@media \(max-resolution: 1\.5dppx\) \{\s*:root \{ --hairline: 1px; \}\s*\}/)
  })
})
