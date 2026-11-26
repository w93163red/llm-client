import { describe, expect, it } from 'vitest'
import { rewriteDocument } from '../src/conversation/document.ts'
import { markdownPathOf } from '../src/conversation/derive.ts'
import type { ToolBlock } from '../src/conversation/reducer.ts'
import { renderMarkdown } from '../src/conversation/markdown.ts'
import { dirOf, headingSlugs, resolveInside, slugOf } from '../src/lib/docPath.ts'

const context = (file: string) => ({ file, mediaUrl: (path: string) => `/media?path=${encodeURIComponent(path)}` })
const html = (source: string, file = 'docs/guide.md') => rewriteDocument(renderMarkdown(source, false), context(file))

describe('resolving a path inside the session folder', () => {
  it.each([
    ['docs', 'img/a.png', 'docs/img/a.png'],
    ['docs', './a.png', 'docs/a.png'],
    ['docs/deep', '../a.png', 'docs/a.png'],
    ['docs', '../a.png', 'a.png'],
    ['docs', '/top/a.png', 'top/a.png'],
    ['', 'a.png', 'a.png'],
    ['docs', '../../a.png', null],
    ['', '../a.png', null],
    ['docs', '', null],
    ['docs', '/', null],
  ])('from %j the reference %j is %j', (from, ref, expected) => {
    expect(resolveInside(from, ref)).toBe(expected)
  })

  it('takes the folder of a file', () => {
    expect(dirOf('docs/deep/a.md')).toBe('docs/deep')
    expect(dirOf('a.md')).toBe('')
  })
})

describe('heading anchors', () => {
  it('makes a GitHub style slug', () => {
    expect(slugOf('Hello, World!')).toBe('hello-world')
    expect(slugOf('  Install & Run ')).toBe('install--run')
    expect(slugOf('配置 说明')).toBe('配置-说明')
    expect(slugOf('snake_case-name')).toBe('snake_case-name')
  })

  it('numbers a repeated heading', () => {
    expect(headingSlugs(['Intro', 'Usage', 'Intro', 'Intro'])).toEqual(['intro', 'usage', 'intro-1', 'intro-2'])
  })
})

describe('rewriting the HTML of a document', () => {
  it('points a relative image at the media route, from the folder of the document', () => {
    expect(html('![chart](img/chart.png)')).toContain('<img src="/media?path=docs%2Fimg%2Fchart.png" alt="chart" />')
    expect(html('![chart](../chart.png)')).toContain('src="/media?path=chart.png"')
    expect(html('![chart](/assets/chart.png)')).toContain('src="/media?path=assets%2Fchart.png"')
  })

  it('decodes a percent-encoded name and drops a query before asking for the file', () => {
    expect(html('![x](my%20pic.png?raw=1)')).toContain('src="/media?path=docs%2Fmy%20pic.png"')
  })

  it('drops the source of an image that points above the session folder', () => {
    const out = html('![x](../../../etc/passwd.png)')

    expect(out).toContain('data-unavailable=""')
    expect(out).not.toContain('src=')
  })

  it('leaves an image on the web alone', () => {
    expect(html('![x](https://example.com/a.png)')).toContain('src="https://example.com/a.png"')
  })

  it('opens a link to the web in a new tab, with no opener', () => {
    expect(html('[site](https://example.com/a?x=1&y=2)')).toContain('<a href="https://example.com/a?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">site</a>')
    expect(html('[mail](mailto:a@example.com)')).toContain('target="_blank"')
  })

  it('treats a protocol-relative link as the web', () => {
    expect(html('[x](//example.com/a)')).toContain('target="_blank"')
  })

  it('turns a relative link to Markdown into a path to open, with its anchor, resolved from the document', () => {
    expect(html('[next](other.md)')).toContain('<a href="#" data-md-path="docs/other.md" data-md-anchor="">next</a>')
    expect(html('[up](../README.md#install-it)')).toContain('data-md-path="README.md" data-md-anchor="install-it"')
    expect(html('[long](a.markdown)')).toContain('data-md-path="docs/a.markdown"')
    expect(html('[root](/top.md)')).toContain('data-md-path="top.md"')
  })

  it('turns a relative link to a PDF into a path for the PDF tab', () => {
    expect(html('[paper](paper.pdf)')).toContain('<a href="#" data-pdf="docs/paper.pdf">paper</a>')
  })

  it('keeps a link inside the document as it is', () => {
    expect(html('[top](#intro)')).toContain('<a href="#intro">top</a>')
  })

  it('marks a link to another kind of file, or above the folder, as not openable and gives it no way out of the page', () => {
    expect(html('[code](src/a.ts)')).toContain('<a href="#" data-dead="">code</a>')
    expect(html('[out](../../x.md)')).toContain('<a href="#" data-dead="">out</a>')
  })

  it('shows raw HTML as text and never as elements', () => {
    const out = html('<script>alert(1)</script>\n\n<img src="x" onerror="alert(1)">\n\n<a href="https://x.example" onclick="y()">z</a>')

    expect(out).not.toContain('<script')
    expect(out).not.toContain('<img')
    expect(out).not.toMatch(/<a /)
    expect(out).toContain('&lt;script&gt;')
  })

  it('drops a javascript: and a data: link or image', () => {
    const out = html('[a](javascript:alert(1)) ![b](data:text/html;base64,AAAA) [c](vbscript:x)')

    expect(out).not.toMatch(/javascript:|data:|vbscript:/)
  })

  it('does not rewrite what only looks like a tag inside code', () => {
    const out = html('`<img src="a.png">` and\n\n```\n<a href="b.md">x</a>\n```')

    expect(out).not.toContain('/media')
    expect(out).not.toContain('data-md-path')
  })
})

const tool = (rawInput: unknown): ToolBlock => ({ type: 'tool', toolCallId: 't', title: 'x', toolKind: 'edit', status: 'completed', rawInput, content: [], output: '', terminal: null, durationMs: null, startedAt: '2026-11-13T00:00:00.000Z' })

describe('finding a Markdown file in a tool row', () => {
  it('takes the path of a write, an edit and a read of a .md or .markdown file', () => {
    expect(markdownPathOf(tool({ file_path: 'docs/plan.md' }))).toBe('docs/plan.md')
    expect(markdownPathOf(tool({ path: '/abs/NOTES.MARKDOWN' }))).toBe('/abs/NOTES.MARKDOWN')
  })

  it('takes a Markdown file named in a command', () => {
    expect(markdownPathOf(tool({ command: 'cat docs/plan.md | head' }))).toBe('docs/plan.md')
    expect(markdownPathOf(tool({ command: 'echo "# hi" > README.md' }))).toBe('README.md')
  })

  it('finds none in a tool row about something else', () => {
    expect(markdownPathOf(tool({ file_path: 'src/index.ts' }))).toBeNull()
    expect(markdownPathOf(tool({ command: 'ls -la' }))).toBeNull()
    expect(markdownPathOf(tool({ command: 'echo plan.mdx' }))).toBeNull()
    expect(markdownPathOf(tool({ file_path: 'plan.md.bak' }))).toBeNull()
  })
})

describe('Markdown paths in chat', () => {
  it('turns an inline code span that is a .md or .markdown path into a button for the Markdown tab', () => {
    expect(renderMarkdown('Wrote `docs/plan.md` and `a.markdown`.', false).trim()).toBe(
      '<p>Wrote <code class="md-file" data-md="docs/plan.md" role="button" tabindex="0" title="Open in the Markdown tab">docs/plan.md</code> and <code class="md-file" data-md="a.markdown" role="button" tabindex="0" title="Open in the Markdown tab">a.markdown</code>.</p>',
    )
  })

  it('leaves a code span that only ends in another extension alone', () => {
    expect(renderMarkdown('`plan.mdx` and `x.md.bak`', false).trim()).toBe('<p><code>plan.mdx</code> and <code>x.md.bak</code></p>')
  })
})
