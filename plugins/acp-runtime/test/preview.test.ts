import { describe, expect, it } from 'vitest'
import { previewOutput } from '../src/preview.ts'

describe('previewOutput', () => {
  it('returns text up to 2000 units unchanged', () => {
    const text = 'a'.repeat(2000)
    expect(previewOutput(text)).toEqual({ output: text, fullOutputLength: 2000 })
  })

  it('cuts longer text to 2000 units and records the full length', () => {
    const result = previewOutput('b'.repeat(2500))
    expect(result.output).toBe('b'.repeat(2000))
    expect(result.fullOutputLength).toBe(2500)
  })

  it('does not leave half of a surrogate pair at the cut', () => {
    const text = `${'c'.repeat(1999)}😀${'d'.repeat(10)}`
    const result = previewOutput(text)
    expect(result.output).toBe('c'.repeat(1999))
    expect(result.fullOutputLength).toBe(2011)
  })
})
