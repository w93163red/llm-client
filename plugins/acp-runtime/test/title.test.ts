import { describe, expect, it } from 'vitest'
import { titleFromPrompt } from '../src/title.ts'

describe('titleFromPrompt', () => {
  it('uses the first non-empty line with whitespace collapsed', () => {
    expect(titleFromPrompt('\n  fix   the\tretry test \nand more')).toBe('fix the retry test')
  })

  it('cuts a long line at 48 characters with an ellipsis, without splitting a surrogate pair', () => {
    expect(titleFromPrompt('a'.repeat(60))).toBe(`${'a'.repeat(47)}…`)
    expect(titleFromPrompt('😀'.repeat(60))).toBe(`${'😀'.repeat(47)}…`)
  })

  it('keeps a line of exactly 48 characters whole', () => {
    expect(titleFromPrompt('b'.repeat(48))).toBe('b'.repeat(48))
  })
})
