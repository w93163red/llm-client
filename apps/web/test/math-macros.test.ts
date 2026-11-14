import katex from 'katex'
import { describe, expect, it } from 'vitest'
import { MACROS, normalizeEnvironments } from '../src/math/macros.ts'

const draw = (tex: string, display: boolean): string =>
  katex.renderToString(normalizeEnvironments(tex), { displayMode: display, throwOnError: true, trust: false, strict: 'ignore', maxExpand: 1000, macros: { ...MACROS }, output: 'htmlAndMathml' })

const text = (html: string): string => html.replace(/<annotation[^>]*>[^<]*<\/annotation>/, '').replace(/<[^>]+>/g, '')

describe('macros that papers use', () => {
  it('draws \\mathbb, \\operatorname, \\text, \\boldsymbol and \\tag', () => {
    expect(() => draw('\\mathbb{R}^n \\operatorname{softmax}(x) \\text{ for all } \\boldsymbol{x}', false)).not.toThrow()
    expect(text(draw('x = 1 \\tag{7}', true))).toContain('(7)')
    expect(text(draw('\\begin{equation} a=b \\tag{A.1} \\end{equation}', true))).toContain('(A.1)')
  })

  it('drops \\label and keeps the formula around it', () => {
    const html = draw('\\begin{equation} x=1 \\label{eq:one} \\end{equation}', true)

    expect(text(html)).not.toContain('eq:one')
    expect(html).toContain('<annotation encoding="application/x-tex">\\begin{equation} x=1 \\label{eq:one} \\end{equation}</annotation>')
  })

  it('shows \\ref and \\eqref as the label key, with a parenthesis for \\eqref', () => {
    expect(text(draw('\\text{see } \\ref{sec:intro}', false))).toContain('sec:intro')
    expect(text(draw('\\eqref{eq:main_result}', false))).toContain('(eq:main_result)')
  })

  it('draws \\mathbbm, \\argmax and \\argmin', () => {
    expect(() => draw('\\mathbbm{1}_{x} \\argmax_{\\theta} f \\argmin_x g', false)).not.toThrow()
  })

  it('renames the environments KaTeX lacks to the nearest one it has', () => {
    expect(normalizeEnvironments('\\begin{multline*} a \\\\ b \\end{multline*}')).toBe('\\begin{gathered} a \\\\ b \\end{gathered}')
    expect(normalizeEnvironments('\\begin{flalign*} a \\end{flalign*}')).toBe('\\begin{align*} a \\end{align*}')
    expect(() => draw('\\begin{multline} a \\\\ b \\end{multline}', true)).not.toThrow()
    expect(() => draw('\\begin{alignat}{2} a&=b&c&=d \\end{alignat}', true)).not.toThrow()
  })

  it('still rejects a command it does not know, so the source is shown with an error mark', () => {
    expect(() => draw('\\undefinedcmd{x}', false)).toThrow(/Undefined control sequence/)
  })
})
