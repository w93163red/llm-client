import katex from 'katex'
import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '../src/conversation/markdown.ts'
import type { MathRender } from '../src/math/render.ts'

const stub: MathRender = (source, display) => `<math-${display ? 'block' : 'inline'}>${source}</math-${display ? 'block' : 'inline'}>`
const render = (source: string): string => renderMarkdown(source, false, stub).trim()

describe('math in markdown', () => {
  it('renders inline and display math inside paragraphs, with markdown around it intact', () => {
    expect(render('Euler: $e^{i\\pi}+1=0$ is **famous**.')).toBe('<p>Euler: <math-inline>e^{i\\pi}+1=0</math-inline> is <strong>famous</strong>.</p>')
    expect(render('$$\n\\sum_i x_i\n$$')).toBe('<p><math-block>\\sum_i x_i</math-block></p>')
    expect(render('\\(a\\) and \\[b\\]')).toBe('<p><math-inline>a</math-inline> and <math-block>b</math-block></p>')
  })

  it('keeps underscores and asterisks inside math from becoming emphasis', () => {
    expect(render('$a_b c_d$ and $x*y*z$')).toBe('<p><math-inline>a_b c_d</math-inline> and <math-inline>x*y*z</math-inline></p>')
  })

  it('keeps display math whose lines start like markdown (a dash, an equals sign) as one block', () => {
    expect(render('$$\na\n=\nb\n- c\n$$')).toBe('<p><math-block>a\n=\nb\n- c</math-block></p>')
  })

  it('leaves code raw: inline code, a fenced block and an indented block', () => {
    expect(render('Write `$x$` for math.')).toBe('<p>Write <code>$x$</code> for math.</p>')
    expect(render('```tex\n$$a < b$$\n```')).toBe('<pre><code class="language-tex">$$a &lt; b$$\n</code></pre>')
    expect(render('text\n\n    $x$ and \\(y\\)\n')).toBe('<p>text</p>\n<pre><code>$x$ and \\(y\\)\n</code></pre>')
  })

  it('renders math next to code in the same message', () => {
    expect(render('`a` then $b$ then `c$d`')).toBe('<p><code>a</code> then <math-inline>b</math-inline> then <code>c$d</code></p>')
  })

  it('leaves a currency dollar alone', () => {
    expect(render('It costs $5 or $10.')).toBe('<p>It costs $5 or $10.</p>')
  })

  it('keeps math out of a link destination and its HTML attributes', () => {
    expect(render('[doc](http://example.com/$a$)')).toBe('<p><a href="http://example.com/$a$">doc</a></p>')
  })

  it('falls back to the source text when the renderer cannot draw a formula', () => {
    expect(renderMarkdown('bad $\\notamacro$ here', false, () => null).trim()).toBe('<p>bad $\\notamacro$ here</p>')
  })

  it('changes nothing when there is no renderer', () => {
    expect(renderMarkdown('a $x$ b', false).trim()).toBe('<p>a $x$ b</p>')
  })

  it('draws real KaTeX output and escapes nothing it must not', () => {
    const html = renderMarkdown('so $x^2$ holds', false, (source, display) => katex.renderToString(source, { displayMode: display, throwOnError: true })).trim()

    expect(html).toContain('<span class="katex">')
    expect(html).toContain('<annotation encoding="application/x-tex">x^2</annotation>')
    expect(html.startsWith('<p>so <span class="katex">')).toBe(true)
  })

  it('keeps the streaming caret after math', () => {
    expect(renderMarkdown('so $x$', true, stub)).toBe('<p>so <math-inline>x</math-inline><span class="md-caret"></span></p>')
  })
})

describe('PDF paths in markdown', () => {
  it('turns an inline code span that is a .pdf path into a button for the PDF tab', () => {
    expect(renderMarkdown('Open `build/main.pdf` now.', false).trim()).toBe(
      '<p>Open <code class="md-pdf" data-pdf="build/main.pdf" role="button" tabindex="0" title="Open in the PDF tab">build/main.pdf</code> now.</p>',
    )
  })

  it('leaves other code spans and code blocks alone', () => {
    expect(renderMarkdown('`main.tex` and `a b`', false).trim()).toBe('<p><code>main.tex</code> and <code>a b</code></p>')
    expect(renderMarkdown('```\nbuild/main.pdf\n```', false).trim()).toBe('<pre><code>build/main.pdf\n</code></pre>')
  })
})
