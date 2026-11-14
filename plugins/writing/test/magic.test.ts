import { describe, expect, it } from 'vitest'
import { hasDocumentClass, parseMagicComments } from '../src/magic.ts'

describe('magic comments', () => {
  it('reads the root and the program from the head of a file', () => {
    expect(parseMagicComments('% !TEX root = ../main.tex\n% !TEX program = xelatex\n\\section{A}')).toEqual({ root: '../main.tex', engine: 'xelatex' })
  })

  it('accepts the TS-program spelling of TeXShop and TeXworks, any case, and ignores other programs', () => {
    expect(parseMagicComments('%!TeX TS-program = LuaLaTeX')).toEqual({ root: null, engine: 'lualatex' })
    expect(parseMagicComments('% !TEX program = context')).toEqual({ root: null, engine: null })
  })

  it('looks only at the first 20 lines and keeps the first of each', () => {
    const late = `${'\n'.repeat(20)}% !TEX root = late.tex`

    expect(parseMagicComments(late).root).toBeNull()
    expect(parseMagicComments('% !TEX root = a.tex\n% !TEX root = b.tex').root).toBe('a.tex')
  })

  it('finds \\documentclass only outside comments', () => {
    expect(hasDocumentClass('\\documentclass[11pt]{article}')).toBe(true)
    expect(hasDocumentClass('  \\documentclass {amsart}')).toBe(true)
    expect(hasDocumentClass('% \\documentclass{article}\n\\section{A}')).toBe(false)
    expect(hasDocumentClass('text \\documentclass{x}')).toBe(false)
  })
})
