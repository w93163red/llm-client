import { describe, expect, it } from 'vitest'
import { findMath, splitMath } from '../src/math/find.ts'

const tex = (source: string): string[] => findMath(source).map((piece) => piece.tex)

describe('math delimiters', () => {
  it('finds $...$, $$...$$, \\(...\\) and \\[...\\] and tells inline from display', () => {
    const found = findMath('a $x^2$ b $$y$$ c \\(z\\) d \\[w\\]')

    expect(found.map(({ tex: t, display }) => ({ tex: t, display }))).toEqual([
      { tex: 'x^2', display: false },
      { tex: 'y', display: true },
      { tex: 'z', display: false },
      { tex: 'w', display: true },
    ])
    expect(found.map((piece) => piece.raw)).toEqual(['$x^2$', '$$y$$', '\\(z\\)', '\\[w\\]'])
  })

  it('leaves a dollar sign used as currency alone (Pandoc: no space after the opener, no digit after the closer)', () => {
    expect(tex('It costs $5 today and $10 tomorrow.')).toEqual([])
    expect(tex('Between $20,000 and $30,000 a year.')).toEqual([])
    expect(tex('Pay $5, then maybe $x$ later.')).toEqual(['x'])
    expect(tex('A $ alone, and another $ here.')).toEqual([])
    expect(tex('$5.00$7')).toEqual([])
  })

  it('does not treat an escaped dollar as a delimiter, and an escaped backslash as an escape', () => {
    expect(tex('costs \\$5 and \\$x\\$')).toEqual([])
    expect(tex('\\\\$x$')).toEqual(['x'])
    expect(tex('a \\\\(not math\\\\) b')).toEqual([])
  })

  it('keeps a closing $ that touches a letter or punctuation but not one that follows a space', () => {
    expect(tex('$a$.')).toEqual(['a'])
    expect(tex('($a$)')).toEqual(['a'])
    expect(tex('$a $')).toEqual([])
    expect(tex('$ a$')).toEqual([])
  })

  it('lets display math span lines but never cross a blank line', () => {
    expect(tex('$$\n\\int_0^1 x\\,dx\n$$')).toEqual(['\\int_0^1 x\\,dx'])
    expect(tex('\\[\na\n+b\n\\]')).toEqual(['a\n+b'])
    expect(tex('$$\na\n\nb\n$$')).toEqual([])
    expect(tex('$a\n\nb$')).toEqual([])
    expect(tex('$a\nb$')).toEqual(['a\nb'])
  })

  it('skips inline code, fenced code and a ~~~ fence, and finds math right after them', () => {
    expect(tex('use `$x$` here')).toEqual([])
    expect(tex('use ``a $x$ b`` and $y$')).toEqual(['y'])
    expect(tex('```\n$x$ and \\(y\\)\n```\nthen $z$')).toEqual(['z'])
    expect(tex('~~~tex\n$$a$$\n~~~')).toEqual([])
    expect(tex('```\n$x$\n')).toEqual([])
  })

  it('does not let a span that contains a backtick through, so inline code is never split', () => {
    expect(tex('$5 and `x$y` here')).toEqual([])
  })

  it('rejects an empty or blank body', () => {
    expect(tex('\\(  \\)')).toEqual([])
    expect(tex('$$ \n $$')).toEqual([])
    expect(tex('$$$$')).toEqual([])
  })

  it('strips the > of a block quote from the continuation lines of display math', () => {
    expect(tex('> $$\n> a\n> $$')).toEqual(['a'])
  })

  it('splits user text into plain and math parts around code', () => {
    expect(splitMath('see $x$ and `$y$` end')).toEqual([
      { kind: 'text', value: 'see ' },
      { kind: 'math', piece: expect.objectContaining({ tex: 'x', display: false }) as unknown },
      { kind: 'text', value: ' and `$y$` end' },
    ])
    expect(splitMath('plain')).toEqual([{ kind: 'text', value: 'plain' }])
  })
})
