import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DESIGN_TOKENS, token } from '../src/index.ts'

const css = readFileSync(join(import.meta.dirname, '..', '..', '..', 'apps', 'web', 'src', 'styles', 'tokens.css'), 'utf8')
const rootBlock = css.slice(0, css.indexOf('\n}\n'))

describe('design tokens', () => {
  it('names exactly the custom properties the app defines on :root', () => {
    const defined = [...rootBlock.matchAll(/^\s*(--[a-z0-9-]+):/gm)].map((match) => match[1])
    expect([...DESIGN_TOKENS]).toEqual(defined)
  })

  it('turns a token name into a var() reference', () => {
    expect(token('--label-primary')).toBe('var(--label-primary)')
  })
})
