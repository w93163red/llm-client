import katex from 'katex'
import { describe, expect, it } from 'vitest'
import { renderMarkdown, splitBlocks } from '../src/conversation/markdown.ts'
import type { MathRender } from '../src/math/render.ts'

const stub: MathRender = (source, display) => (display ? `<b>${source}</b>` : `<i>${source}</i>`)
const render = (source: string): string => renderMarkdown(source, false, stub).trim()

describe('math in markdown', () => {
  it('renders inline and display math inside paragraphs, with markdown around it intact', () => {
    expect(render('Euler: $e^{i\\pi}+1=0$ is **famous**.')).toBe(
      '<p>Euler: <span class="math math-inline" data-math="$e^{i\\pi}+1=0$"><i>e^{i\\pi}+1=0</i></span> is <strong>famous</strong>.</p>',
    )
    expect(render('$$\n\\sum_i x_i\n$$')).toBe('<p><span class="math math-block" data-math="$$\n\\sum_i x_i\n$$"><b>\\sum_i x_i</b></span></p>')
    expect(render('\\(a\\) and \\[b\\]')).toBe(
      '<p><span class="math math-inline" data-math="\\(a\\)"><i>a</i></span> and <span class="math math-block" data-math="\\[b\\]"><b>b</b></span></p>',
    )
  })

  it('keeps underscores and asterisks inside math from becoming emphasis', () => {
    expect(render('$a_b c_d$ and $x*y*z$')).toBe(
      '<p><span class="math math-inline" data-math="$a_b c_d$"><i>a_b c_d</i></span> and <span class="math math-inline" data-math="$x*y*z$"><i>x*y*z</i></span></p>',
    )
  })

  it('keeps display math whose lines start like markdown (a dash, an equals sign) as one block', () => {
    expect(render('$$\na\n=\nb\n- c\n$$')).toBe('<p><span class="math math-block" data-math="$$\na\n=\nb\n- c\n$$"><b>a\n=\nb\n- c</b></span></p>')
  })

  it('leaves code raw: inline code, a fenced block and an indented block', () => {
    expect(render('Write `$x$` for math.')).toBe('<p>Write <code>$x$</code> for math.</p>')
    expect(render('```python\n$$a < b$$\n```')).toBe('<pre><code class="language-python">$$a &lt; b$$\n</code></pre>')
    expect(render('text\n\n    $x$ and \\(y\\)\n')).toBe('<p>text</p>\n<pre><code>$x$ and \\(y\\)\n</code></pre>')
  })

  it('renders math next to code in the same message', () => {
    expect(render('`a` then $b$ then `c$d`')).toBe('<p><code>a</code> then <span class="math math-inline" data-math="$b$"><i>b</i></span> then <code>c$d</code></p>')
  })

  it('leaves a currency dollar alone', () => {
    expect(render('It costs $5 or $10.')).toBe('<p>It costs $5 or $10.</p>')
  })

  it('keeps math out of a link destination and its HTML attributes', () => {
    expect(render('[doc](http://example.com/$a$)')).toBe('<p><a href="http://example.com/$a$">doc</a></p>')
  })

  it('shows the source of a formula the renderer cannot draw, with a quiet error mark and no red block', () => {
    expect(renderMarkdown('bad $\\notamacro$ here', false, () => null).trim()).toBe(
      '<p>bad <span class="math math-inline math-error" data-math="$\\notamacro$" title="KaTeX could not draw this formula">$\\notamacro$</span> here</p>',
    )
    expect(renderMarkdown('$$\n\\bad\n$$', false, () => null).trim()).toBe(
      '<p><span class="math math-block math-error" data-math="$$\n\\bad\n$$" title="KaTeX could not draw this formula">$$\n\\bad\n$$</span></p>',
    )
  })

  it('changes nothing when there is no renderer', () => {
    expect(renderMarkdown('a $x$ b', false).trim()).toBe('<p>a $x$ b</p>')
  })

  it('draws real KaTeX output and escapes nothing it must not', () => {
    const html = renderMarkdown('so $x^2$ holds', false, (source, display) => katex.renderToString(source, { displayMode: display, throwOnError: true })).trim()

    expect(html).toContain('<span class="katex">')
    expect(html).toContain('<annotation encoding="application/x-tex">x^2</annotation>')
    expect(html.startsWith('<p>so <span class="math math-inline" data-math="$x^2$"><span class="katex">')).toBe(true)
  })

  it('keeps the streaming caret after math that is closed and followed by a character', () => {
    expect(renderMarkdown('so $x$ and', true, stub)).toBe('<p>so <span class="math math-inline" data-math="$x$"><i>x</i></span> and<span class="md-caret"></span></p>')
  })
})

describe('bare display environments in markdown', () => {
  it('draws an equation, an align and a matrix written without $$ as display math', () => {
    expect(render('\\begin{equation}\nE=mc^2\n\\end{equation}')).toBe(
      '<p><span class="math math-block" data-math="\\begin{equation}\nE=mc^2\n\\end{equation}"><b>\\begin{equation}\nE=mc^2\n\\end{equation}</b></span></p>',
    )
    expect(render('Then\n\n\\begin{align*}\na &= b \\\\\nc &= d\n\\end{align*}\n\nso.')).toBe(
      '<p>Then</p>\n<p><span class="math math-block" data-math="\\begin{align*}\na &amp;= b \\\\\nc &amp;= d\n\\end{align*}"><b>\\begin{align*}\na &= b \\\\\nc &= d\n\\end{align*}</b></span></p>\n<p>so.</p>',
    )
  })

  it('leaves an environment inside inline code or a fenced block as written', () => {
    expect(render('Wrap it in `\\begin{equation} x \\end{equation}`.')).toBe('<p>Wrap it in <code>\\begin{equation} x \\end{equation}</code>.</p>')
    expect(render('```python\n\\begin{align}\na\n\\end{align}\n```')).toBe('<pre><code class="language-python">\\begin{align}\na\n\\end{align}\n</code></pre>')
  })

  it('draws math in a list item, a block quote, a heading and a link', () => {
    expect(render('- item $a$\n- \\begin{pmatrix} 1 \\\\ 2 \\end{pmatrix}')).toBe(
      '<ul>\n<li>item <span class="math math-inline" data-math="$a$"><i>a</i></span></li>\n<li><span class="math math-block" data-math="\\begin{pmatrix} 1 \\\\ 2 \\end{pmatrix}"><b>\\begin{pmatrix} 1 \\\\ 2 \\end{pmatrix}</b></span></li>\n</ul>',
    )
    expect(render('> Note $x^2$\n> and \\[y\\]')).toBe(
      '<blockquote>\n<p>Note <span class="math math-inline" data-math="$x^2$"><i>x^2</i></span>\nand <span class="math math-block" data-math="\\[y\\]"><b>y</b></span></p>\n</blockquote>',
    )
    expect(render('## On $\\alpha$ decay')).toBe('<h2>On <span class="math math-inline" data-math="$\\alpha$"><i>\\alpha</i></span> decay</h2>')
    expect(render('[the $\\beta$ paper](https://example.com/p)')).toBe(
      '<p><a href="https://example.com/p">the <span class="math math-inline" data-math="$\\beta$"><i>\\beta</i></span> paper</a></p>',
    )
  })

  it('draws math in a table cell, and keeps a pipe inside the math from splitting the cell', () => {
    expect(render('| a | $\\alpha$ |\n|---|---|\n| $|x|$ | 1 |')).toBe(
      '<table>\n<thead>\n<tr>\n<th>a</th>\n<th><span class="math math-inline" data-math="$\\alpha$"><i>\\alpha</i></span></th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td><span class="math math-inline" data-math="$|x|$"><i>|x|</i></span></td>\n<td>1</td>\n</tr>\n</tbody>\n</table>',
    )
  })
})

describe('streaming math in markdown', () => {
  it('holds an unclosed display delimiter as a pending block instead of letting markdown mangle it', () => {
    expect(renderMarkdown('so\n\n$$\na_b c_d', true, stub)).toBe(
      '<p>so</p>\n<p><span class="math math-block math-pending" data-math="$$\na_b c_d">$$\na_b c_d</span><span class="md-caret"></span></p>',
    )
    expect(renderMarkdown('\\[ x', true, stub)).toBe('<p><span class="math math-block math-pending" data-math="\\[ x">\\[ x</span><span class="md-caret"></span></p>')
    expect(renderMarkdown('a \\(x', true, stub)).toBe('<p>a <span class="math math-inline math-pending" data-math="\\(x">\\(x</span><span class="md-caret"></span></p>')
    expect(renderMarkdown('\\begin{align}\na &= b', true, stub)).toBe(
      '<p><span class="math math-block math-pending" data-math="\\begin{align}\na &amp;= b">\\begin{align}\na &amp;= b</span><span class="md-caret"></span></p>',
    )
  })

  it('leaves an unclosed single dollar as text, since it may be a price', () => {
    expect(renderMarkdown('it costs $5 and then $x', true, stub)).toBe('<p>it costs $5 and then $x<span class="md-caret"></span></p>')
  })

  it('draws the display block once it closes', () => {
    expect(renderMarkdown('$$\na\n$$', true, stub)).toBe('<p><span class="math math-block" data-math="$$\na\n$$"><b>a</b></span><span class="md-caret"></span></p>')
  })

  it('does not hold a delimiter for pending math once the message is final', () => {
    expect(renderMarkdown('$$\na_b', false, stub)).toBe('<p>$$\na_b</p>')
  })
})

describe('splitBlocks', () => {
  it('splits at blank lines between top-level blocks', () => {
    expect(splitBlocks('one\n\ntwo\n\n\nthree')).toEqual(['one\n\n', 'two\n\n\n', 'three'])
  })

  it('does not split inside a fenced block, a list, an indented block or a quote of one block', () => {
    expect(splitBlocks('```\na\n\nb\n```\n\nafter')).toEqual(['```\na\n\nb\n```\n\n', 'after'])
    expect(splitBlocks('- a\n\n- b\n\n  more\n\ntext')).toEqual(['- a\n\n- b\n\n  more\n\n', 'text'])
    expect(splitBlocks('1. a\n\n2. b')).toEqual(['1. a\n\n2. b'])
    expect(splitBlocks('    code\n\n    more\n\ntext')).toEqual(['    code\n\n    more\n\n', 'text'])
  })

  it('keeps the whole message as one block when a link definition or an HTML block could reach across', () => {
    expect(splitBlocks('[a][1]\n\nx\n\n[1]: http://example.com')).toEqual(['[a][1]\n\nx\n\n[1]: http://example.com'])
    expect(splitBlocks('<details>\n\nx\n\n</details>\n\ny')).toEqual(['<details>\n\nx\n\n</details>\n\ny'])
  })

  it('renders the pieces to the same HTML as the whole message', () => {
    const documents = [
      '# Title\n\nPara one\nstill one\n\n- a\n- b\n\n- c\n\n```\ncode\n\nmore\n```\n\n> quote\n\n    indented\n\n1. x\n\n   y\n\n2. z\n\nend',
      'Intro $a$\n\n$$\nb\n$$\n\n\\begin{align}\nc\n\\end{align}\n\nlast',
      'one\n\n\n\ntwo\n\n',
    ]
    for (const source of documents) {
      const pieces = splitBlocks(source).map((block) => renderMarkdown(block, false, stub).trim())
      expect(pieces.join('\n')).toBe(renderMarkdown(source, false, stub).trim())
    }
  })

  it('splits a long message so that appending text only changes the last block', () => {
    const before = splitBlocks('first $a$\n\nsecond\n\nthi')
    const after = splitBlocks('first $a$\n\nsecond\n\nthird')

    expect(before.slice(0, -1)).toEqual(after.slice(0, -1))
    expect(after).toEqual(['first $a$\n\n', 'second\n\n', 'third'])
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
