import { describe, expect, it } from 'vitest'
import { PromptRequest, supportsAdditionalDirectories } from '@mishu/protocol'

const id = 'a'.repeat(64)
const parse = (body: unknown) => PromptRequest.safeParse(body)
const refusal = (body: unknown): string | undefined => {
  const parsed = parse(body)
  return parsed.success ? undefined : parsed.error.issues[0]?.message
}

describe('PromptRequest', () => {
  it('takes text, an image, a file or nothing else but one of them, and fills the lists that are left out', () => {
    expect(parse({ text: 'hi' })).toMatchObject({ success: true, data: { text: 'hi', images: [], files: [], mentions: [] } })
    expect(parse({ text: '', images: [id] }).success).toBe(true)
    expect(parse({ text: ' ', files: [{ id, name: 'paper.pdf' }] }).success).toBe(true)
  })

  it('refuses a prompt with only mentions, or with nothing in it', () => {
    expect(refusal({ text: '', mentions: ['a.ts'] })).toBe('a prompt needs text, an image or a file')
    expect(refusal({ text: '  ' })).toBe('a prompt needs text, an image or a file')
  })

  it('takes 10 files and refuses 11', () => {
    const files = (count: number) => Array.from({ length: count }, () => ({ id, name: 'a.pdf' }))
    expect(parse({ text: 'x', files: files(10) }).success).toBe(true)
    expect(parse({ text: 'x', files: files(11) }).success).toBe(false)
  })

  it('takes 20 mentions and refuses 21', () => {
    const mentions = (count: number) => Array.from({ length: count }, (_, n) => `f${String(n)}.ts`)
    expect(parse({ text: 'x', mentions: mentions(20) }).success).toBe(true)
    expect(parse({ text: 'x', mentions: mentions(21) }).success).toBe(false)
  })

  it('takes a mention of 4096 characters, and refuses one of 4097 or an empty one', () => {
    expect(parse({ text: 'x', mentions: ['a'.repeat(4096)] }).success).toBe(true)
    expect(parse({ text: 'x', mentions: ['a'.repeat(4097)] }).success).toBe(false)
    expect(parse({ text: 'x', mentions: [''] }).success).toBe(false)
  })

  it('takes a file name of 255 characters, and refuses one of 256, an empty one, or one of spaces', () => {
    const named = (name: string) => parse({ text: 'x', files: [{ id, name }] }).success
    expect(named('a'.repeat(255))).toBe(true)
    expect(named('a'.repeat(256))).toBe(false)
    expect(named('')).toBe(false)
    expect(named('   ')).toBe(false)
  })

  it('refuses a file id that is not a sha256 digest', () => {
    expect(parse({ text: 'x', files: [{ id: '../etc/passwd', name: 'a.pdf' }] }).success).toBe(false)
  })
})

describe('supportsAdditionalDirectories', () => {
  it('is true only when the agent advertises the capability with a value', () => {
    expect(supportsAdditionalDirectories(undefined)).toBe(false)
    expect(supportsAdditionalDirectories({})).toBe(false)
    expect(supportsAdditionalDirectories({ sessionCapabilities: {} })).toBe(false)
    expect(supportsAdditionalDirectories({ sessionCapabilities: { additionalDirectories: null } })).toBe(false)
    expect(supportsAdditionalDirectories({ sessionCapabilities: { additionalDirectories: {} } })).toBe(true)
    expect(supportsAdditionalDirectories({ sessionCapabilities: { fork: {} } })).toBe(false)
  })
})
