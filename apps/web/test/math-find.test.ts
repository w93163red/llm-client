import fc from 'fast-check'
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
    expect(tex('~~~python\n$$a$$\n~~~')).toEqual([])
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

const shape = (source: string, streaming = false) => findMath(source, streaming).map(({ raw, tex, display, pending }) => ({ raw, tex, display, pending }))

describe('bare display environments', () => {
  it('finds an equation, align, gather and multline on their own lines as display math with the environment kept in the formula', () => {
    expect(shape('\\begin{equation}\nE=mc^2\n\\end{equation}')).toEqual([
      { raw: '\\begin{equation}\nE=mc^2\n\\end{equation}', tex: '\\begin{equation}\nE=mc^2\n\\end{equation}', display: true, pending: false },
    ])
    expect(shape('\\begin{align*}\na&=b\\\\\nc&=d\n\\end{align*}')[0]).toMatchObject({ display: true, tex: '\\begin{align*}\na&=b\\\\\nc&=d\n\\end{align*}' })
    expect(shape('\\begin{gather}a\\\\b\\end{gather}')[0]).toMatchObject({ display: true })
    expect(shape('\\begin{multline*}a\\\\b\\end{multline*}')[0]).toMatchObject({ display: true })
  })

  it('finds cases and the matrix family on their own lines as display math', () => {
    for (const name of ['cases', 'matrix', 'pmatrix', 'bmatrix', 'Bmatrix', 'vmatrix', 'Vmatrix', 'smallmatrix']) {
      expect(shape(`\\begin{${name}}\na&b\\\\c&d\n\\end{${name}}`)).toEqual([
        { raw: `\\begin{${name}}\na&b\\\\c&d\n\\end{${name}}`, tex: `\\begin{${name}}\na&b\\\\c&d\n\\end{${name}}`, display: true, pending: false },
      ])
    }
  })

  it('draws a matrix inside a sentence as inline math, but an align inside a sentence as display math', () => {
    expect(shape('Let A = \\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix} be the identity.')[0]).toMatchObject({ display: false })
    expect(shape('We have \\begin{align} a &= b \\end{align} here.')[0]).toMatchObject({ display: true })
  })

  it('finds an environment inside a list item and a block quote, and strips the quote marks of its lines', () => {
    expect(shape('- \\begin{equation} x \\end{equation}')).toEqual([
      { raw: '\\begin{equation} x \\end{equation}', tex: '\\begin{equation} x \\end{equation}', display: true, pending: false },
    ])
    expect(shape('1. step\n\n> \\begin{align}\n> a &= b\n> \\end{align}')[0]?.tex).toBe('\\begin{align}\na &= b\n\\end{align}')
  })

  it('never finds one inside inline code, a fenced block or an indented-by-backticks span', () => {
    expect(tex('use `\\begin{equation} x \\end{equation}` here')).toEqual([])
    expect(tex('```python\n\\begin{align}\na\n\\end{align}\n```')).toEqual([])
    expect(tex('~~~\n\\begin{matrix}1\\end{matrix}\n~~~')).toEqual([])
  })

  it('leaves environments that are not math alone', () => {
    expect(tex('\\begin{itemize}\n\\item a\n\\end{itemize}')).toEqual([])
    expect(tex('\\begin{document}\nhi\n\\end{document}')).toEqual([])
    expect(tex('\\begin{tabular}{cc} a & b \\end{tabular}')).toEqual([])
  })

  it('needs the closing tag of the same name, matches nested ones, and stops at a blank line', () => {
    expect(tex('\\begin{align} a \\end{gather}')).toEqual([])
    expect(tex('\\begin{align} a')).toEqual([])
    expect(tex('\\begin{matrix} \\begin{matrix} a \\end{matrix} \\end{matrix} tail')).toEqual(['\\begin{matrix} \\begin{matrix} a \\end{matrix} \\end{matrix}'])
    expect(tex('\\begin{align}\na\n\nb\n\\end{align}')).toEqual([])
  })

  it('does not double-count an environment inside $$ or $', () => {
    expect(tex('$$\\begin{aligned} a \\end{aligned}$$')).toEqual(['\\begin{aligned} a \\end{aligned}'])
    expect(tex('$x \\begin{pmatrix} 1 \\end{pmatrix}$')).toEqual(['x \\begin{pmatrix} 1 \\end{pmatrix}'])
  })

  it('finds two environments in one message and the text between them', () => {
    expect(splitMath('a\n\\begin{equation}x\\end{equation}\nb\n\\begin{gather}y\\end{gather}')).toEqual([
      { kind: 'text', value: 'a\n' },
      { kind: 'math', piece: expect.objectContaining({ tex: '\\begin{equation}x\\end{equation}' }) as unknown },
      { kind: 'text', value: '\nb\n' },
      { kind: 'math', piece: expect.objectContaining({ tex: '\\begin{gather}y\\end{gather}' }) as unknown },
    ])
  })
})

describe('math while a message streams', () => {
  it('holds an unclosed $$, \\[, \\( and \\begin{align} as a pending piece up to the end', () => {
    expect(shape('see $$\na_b', true)).toEqual([{ raw: '$$\na_b', tex: 'a_b', display: true, pending: true }])
    expect(shape('see \\[ x', true)).toEqual([{ raw: '\\[ x', tex: 'x', display: true, pending: true }])
    expect(shape('see \\(x+', true)).toEqual([{ raw: '\\(x+', tex: 'x+', display: false, pending: true }])
    expect(shape('\\begin{align}\na &= b', true)).toEqual([{ raw: '\\begin{align}\na &= b', tex: '\\begin{align}\na &= b', display: true, pending: true }])
    expect(shape('\\[', true)).toEqual([{ raw: '\\[', tex: '', display: true, pending: true }])
  })

  it('holds nothing once the message is final', () => {
    expect(shape('see $$\na_b', false)).toEqual([])
    expect(shape('\\begin{align}\na', false)).toEqual([])
  })

  it('holds nothing for an unclosed single dollar, which may be a price', () => {
    expect(shape('it costs $5 and then $x', true)).toEqual([])
    expect(shape('$x^2', true)).toEqual([])
  })

  it('gives up on a pending delimiter at the first blank line, because the formula can no longer close', () => {
    expect(shape('$$\na\n\nb', true)).toEqual([])
    expect(shape('\\[ a\n\nb', true)).toEqual([])
  })

  it('waits for the character after a closing single dollar, because a digit would cancel it', () => {
    expect(shape('so $x$', true)).toEqual([])
    expect(shape('so $x$ ', true)).toEqual([{ raw: '$x$', tex: 'x', display: false, pending: false }])
    expect(shape('so $x$5', true)).toEqual([])
    expect(shape('so $x$', false)).toEqual([{ raw: '$x$', tex: 'x', display: false, pending: false }])
  })

  it('draws a closed $$, \\[ and \\( at the very end of the text, since nothing after them can change them', () => {
    expect(shape('$$a$$', true)).toEqual([{ raw: '$$a$$', tex: 'a', display: true, pending: false }])
    expect(shape('\\[a\\]', true)).toEqual([{ raw: '\\[a\\]', tex: 'a', display: true, pending: false }])
    expect(shape('\\(a\\)', true)).toEqual([{ raw: '\\(a\\)', tex: 'a', display: false, pending: false }])
    expect(shape('\\begin{equation}a\\end{equation}', true)).toEqual([
      { raw: '\\begin{equation}a\\end{equation}', tex: '\\begin{equation}a\\end{equation}', display: true, pending: false },
    ])
  })

  it('treats an unclosed backtick as code that is still being written, so math after it is not drawn yet', () => {
    expect(shape('`foo $x$ bar', true)).toEqual([])
    expect(shape('`foo $x$ bar`', true)).toEqual([])
    expect(shape('`foo` then $x$ ', true)).toEqual([{ raw: '$x$', tex: 'x', display: false, pending: false }])
    expect(shape('`foo $x$\n\nthen $y$ ', true).map((p) => p.raw)).toEqual(['$x$', '$y$'])
  })

  it('never turns a formula it drew back into text as the message grows', () => {
    const piece = fc.constantFrom('$', '$$', '\\[', '\\]', '\\(', '\\)', '`', '```\n', 'a', 'x_1', ' ', '\n', '\n\n', '5', '\\begin{align}', '\\end{align}', '\\\\', '{', '}', '>', '- ')
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 24 }), (parts) => {
        const source = parts.join('')
        let drawn: { start: number; end: number }[] = []
        for (let end = 0; end <= source.length; end++) {
          const now = findMath(source.slice(0, end), true)
          for (const kept of drawn) {
            if (!now.some((p) => !p.pending && p.start <= kept.start && p.end >= kept.end)) return false
          }
          drawn = now.filter((p) => !p.pending).map(({ start, end: stop }) => ({ start, end: stop }))
        }
        return true
      }),
      { numRuns: 3000, examples: [[['$', '\\begin{align}', '\\end{align}', '$$']]] },
    )
  })
})
