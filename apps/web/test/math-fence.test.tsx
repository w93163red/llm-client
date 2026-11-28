import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { TranscriptEvent } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import { Markdown } from '../src/components/Markdown.tsx'
import { MathText } from '../src/components/MathText.tsx'
import { Transcript } from '../src/components/Transcript.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import { renderMarkdown } from '../src/conversation/markdown.ts'
import { findMath, MAY_HAVE_MATH } from '../src/math/find.ts'
import { useMathFences } from '../src/math/fences.ts'
import { loadMath } from '../src/math/katex.ts'
import type { MathRender } from '../src/math/render.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { WritingSettingsProvider, WritingUiProvider } from '../src/state/writing.tsx'

const CODEX_BODY = '\\[\n\\int_{-\\infty}^{+\\infty} e^{-ax^2}\\cos(bx)\\,dx\n= \\sqrt{\\frac{\\pi}{a}}\\,e^{-\\frac{b^2}{4a}},\n\\qquad a>0,\\quad b\\in\\mathbb{R}.\n\\]'
const CODEX_MESSAGE = `\`\`\`latex\n${CODEX_BODY}\n\`\`\``

const fences = (source: string, streaming = false) => findMath(source, streaming).filter((piece) => piece.fence !== null)
const formulas = (source: string, streaming = false): (readonly string[] | null)[] => fences(source, streaming).map((piece) => piece.fence)

describe('finding math in fenced blocks', () => {
  it('finds the exact answer Codex gave as one display formula that covers the whole fence', () => {
    const [piece, ...rest] = findMath(CODEX_MESSAGE)

    expect(rest).toEqual([])
    expect(piece?.start).toBe(0)
    expect(piece?.end).toBe(CODEX_MESSAGE.length)
    expect(piece?.raw).toBe(CODEX_MESSAGE)
    expect(piece?.tex).toBe(CODEX_BODY)
    expect(piece?.fence).toEqual(['\\int_{-\\infty}^{+\\infty} e^{-ax^2}\\cos(bx)\\,dx\n= \\sqrt{\\frac{\\pi}{a}}\\,e^{-\\frac{b^2}{4a}},\n\\qquad a>0,\\quad b\\in\\mathbb{R}.'])
    expect(MAY_HAVE_MATH.test(CODEX_MESSAGE)).toBe(true)
  })

  it('takes the whole body of a math fence as one formula, with no delimiters needed', () => {
    expect(formulas('```math\na^2 + b^2 = c^2\n```')).toEqual([['a^2 + b^2 = c^2']])
    expect(formulas('~~~math\nx\n~~~')).toEqual([['x']])
    expect(formulas('```Math\nx\n```')).toEqual([['x']])
    expect(MAY_HAVE_MATH.test('```math\nx\n```')).toBe(true)
    expect(formulas('```math\n\n```')).toEqual([])
  })

  it('takes a latex or tex fence whose body is only display math, one formula per display piece', () => {
    expect(formulas('```tex\n$$a < b$$\n```')).toEqual([['a < b']])
    expect(formulas('```latex\n\\[a\\]\n\n$$b$$\n```')).toEqual([['a', 'b']])
    expect(formulas('```latex\n\\begin{align}\na &= b\n\\end{align}\n```')).toEqual([['\\begin{align}\na &= b\n\\end{align}']])
    expect(formulas('```latex\n\\begin{pmatrix} 1 \\\\ 2 \\end{pmatrix}\n```')).toEqual([['\\begin{pmatrix} 1 \\\\ 2 \\end{pmatrix}']])
  })

  it('keeps a full document, a preamble, a section or prose in the body as a code block', () => {
    expect(formulas('```latex\n\\documentclass{article}\n\\begin{document}\n\\[x\\]\n\\end{document}\n```')).toEqual([])
    expect(formulas('```latex\n\\usepackage{amsmath}\n\\[x\\]\n```')).toEqual([])
    expect(formulas('```latex\n\\section{Intro}\n$$x$$\n```')).toEqual([])
    expect(formulas('```latex\nwhere\n\\[x\\]\n```')).toEqual([])
    expect(formulas('```latex\n\\[x\\]\nthen y\n```')).toEqual([])
    expect(formulas('```latex\n% note\n\\[x\\]\n```')).toEqual([])
  })

  it('keeps a latex fence with inline math only, or with no math, as a code block', () => {
    expect(formulas('```latex\n$x$\n```')).toEqual([])
    expect(formulas('```latex\n\\(x\\)\n```')).toEqual([])
    expect(formulas('```latex\n\\frac{a}{b}\n```')).toEqual([])
    expect(formulas('```latex\n```')).toEqual([])
  })

  it('keeps a body longer than a display formula may be as a code block', () => {
    expect(formulas(`\`\`\`math\n${'x+'.repeat(10_001)}1\n\`\`\``)).toEqual([])
    expect(formulas(`\`\`\`math\n${'x+'.repeat(9_000)}1\n\`\`\``)).toHaveLength(1)
  })

  it('leaves other languages, an unclosed fence, and fences inside a list item or a quote alone', () => {
    expect(formulas('```python\nx = 1\n```')).toEqual([])
    expect(formulas('```mathematica\nx\n```')).toEqual([])
    expect(formulas('```math\nx\n')).toEqual([])
    expect(formulas('$a$\n\n- item\n\n  ```math\n  x\n  ```')).toEqual([])
    expect(formulas('$a$\n\n> ```math\n> x\n> ```')).toEqual([])
  })

  it('finds the fence among the other math of a message, in order', () => {
    const found = findMath('see $a$\n\n```math\nb\n```\n\nand $$c$$')

    expect(found.map((piece) => ({ tex: piece.tex, fence: piece.fence !== null }))).toEqual([
      { tex: 'a', fence: false },
      { tex: 'b', fence: true },
      { tex: 'c', fence: false },
    ])
  })

  it('does not take a fence while it streams until its closing line is complete', () => {
    expect(formulas('```latex\n\\[x\\]\n', true)).toEqual([])
    expect(formulas('```latex\n\\[x\\]\n``', true)).toEqual([])
    expect(formulas('```latex\n\\[x\\]\n```', true)).toEqual([])
    expect(formulas('```latex\n\\[x\\]\n```', false)).toEqual([['x']])
    expect(formulas('```latex\n\\[x\\]\n```\n', true)).toEqual([['x']])
  })

  it('never turns a finished fence back into code as more of the message streams in', () => {
    const message = `Here:\n\n${CODEX_MESSAGE}\n\nThat integral is a Gaussian.`
    const drawn: boolean[] = []
    for (let end = 1; end <= message.length; end++) drawn.push(fences(message.slice(0, end), true).length > 0)
    const first = drawn.indexOf(true)

    expect(first).toBeGreaterThan(0)
    expect(drawn.slice(first).every(Boolean)).toBe(true)
  })
})

const stub: MathRender = (source, display) => (display ? `<b>${source}</b>` : `<i>${source}</i>`)
const draw = (source: string, streaming = false, math: MathRender | null = stub): string => renderMarkdown(source, streaming, math).trim()

describe('fenced math in markdown', () => {
  it('draws a math fence as a formula with its source kept next to it', () => {
    expect(draw('```math\nx^2\n```')).toBe(
      '<p><span class="math math-fence" data-math="```math\nx^2\n```"><span class="math-fence-bar"><button type="button" class="math-fence-button" data-math-fence="toggle" aria-pressed="false"><span class="math-fence-to-source">Source</span><span class="math-fence-to-formula">Formula</span></button><button type="button" class="math-fence-button" data-math-fence="copy">Copy</button></span><span class="math-fence-view"><b>x^2</b></span><code class="math-fence-source">x^2</code></span></p>',
    )
  })

  it('draws every formula of a latex fence in order, and keeps the paragraphs around the fence', () => {
    const html = draw('Before\n```latex\n\\[a\\]\n\\[b\\]\n```\nAfter')

    expect(html.startsWith('<p>Before</p>\n<p><span class="math math-fence"')).toBe(true)
    expect(html).toContain('<span class="math-fence-view"><b>a</b><b>b</b></span><code class="math-fence-source">\\[a\\]\n\\[b\\]</code>')
    expect(html.endsWith('</p>\n<p>After</p>')).toBe(true)
  })

  it('escapes the source so that markup in a formula stays text', () => {
    expect(draw('```math\na < b & c\n```')).toContain('<code class="math-fence-source">a &lt; b &amp; c</code>')
  })

  it('leaves a fence as a normal code block when KaTeX cannot draw one of its formulas, without an error mark', () => {
    const picky: MathRender = (source, display) => (source === 'bad' ? null : stub(source, display))

    expect(draw('```latex\n\\[ok\\]\n\\[bad\\]\n```', false, picky)).toBe('<pre><code class="language-latex">\\[ok\\]\n\\[bad\\]\n</code></pre>')
    expect(draw('```math\nbad\n```', false, picky)).toBe('<pre><code class="language-math">bad\n</code></pre>')
  })

  it('leaves the fence as code when there is no renderer, and for a full document', () => {
    expect(draw('```math\nx\n```', false, null)).toBe('<pre><code class="language-math">x\n</code></pre>')
    expect(draw('```latex\n\\documentclass{article}\n\\[x\\]\n```')).toBe('<pre><code class="language-latex">\\documentclass{article}\n\\[x\\]\n</code></pre>')
  })

  it('keeps an unclosed fence a code block while it streams, then draws it once it closes', () => {
    const caret = '<span class="md-caret"></span>'

    expect(draw('```math\nx', true)).toBe(`<pre><code class="language-math">x\n</code></pre>\n${caret}`)
    expect(draw('```math\nx\n``', true).startsWith('<pre><code class="language-math">')).toBe(true)
    expect(draw('```math\nx\n```\n', true)).toContain('class="math math-fence"')
  })

  it('draws real KaTeX for the exact Codex body', async () => {
    const real = await loadMath()
    const html = renderMarkdown(CODEX_MESSAGE, false, real)

    expect(html).toContain('class="math math-fence"')
    expect(html).toContain('katex-display')
    expect(html).toContain('<annotation encoding="application/x-tex">\\int_{-\\infty}^{+\\infty} e^{-ax^2}\\cos(bx)\\,dx\n= \\sqrt{\\frac{\\pi}{a}}\\,e^{-\\frac{b^2}{4a}},\n\\qquad a&gt;0,\\quad b\\in\\mathbb{R}.</annotation>')
    expect(html).not.toContain('<pre>')
  })
})

function Page({ children }: { children: React.ReactNode }) {
  useMathFences()
  return <>{children}</>
}

function shown(node: React.ReactNode, math = true) {
  const api = createMockApi()
  const ready = math ? Promise.resolve() : api.writing.updateSettings({ math: false }).then(() => undefined)
  const view = ready.then(() => render(
    <ApiProvider api={api}>
      <WritingSettingsProvider>
        <WritingUiProvider value={{ pdf: null, openPdf: () => undefined, openUpload: () => undefined, markdown: null, openMarkdown: () => undefined, quote: () => undefined, quoted: null }}>
          <Page>{node}</Page>
        </WritingUiProvider>
      </WritingSettingsProvider>
    </ApiProvider>,
  ))
  return view
}

beforeAll(async () => {
  await loadMath()
})

describe('a drawn math fence on the page', () => {
  it('draws the Codex answer as a formula in an assistant message and starts on the formula', async () => {
    await shown(<Markdown text={CODEX_MESSAGE} streaming={false} />)
    const fence = await screen.findByTestId('assistant-text').then((text) => text.querySelector('.math-fence') as HTMLElement)

    expect(fence.querySelector('.katex-display')).not.toBeNull()
    expect(fence.getAttribute('data-view')).toBeNull()
    expect(fence.querySelector('.math-fence-source')?.textContent).toBe(CODEX_BODY)
    expect(screen.getByTestId('assistant-text').querySelector('pre')).toBeNull()
  })

  it('toggles between the formula and the source', async () => {
    await shown(<Markdown text={'```math\nx^2\n```'} streaming={false} />)
    const fence = (await screen.findByTestId('assistant-text')).querySelector('.math-fence') as HTMLElement
    const toggle = fence.querySelector('[data-math-fence="toggle"]') as HTMLElement

    fireEvent.click(toggle)
    expect(fence.getAttribute('data-view')).toBe('source')
    expect(toggle.getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(toggle)
    expect(fence.getAttribute('data-view')).toBeNull()
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
  })

  it('copies the LaTeX source, not the markdown fence', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await shown(<Markdown text={CODEX_MESSAGE} streaming={false} />)
    const copy = (await screen.findByTestId('assistant-text')).querySelector('[data-math-fence="copy"]') as HTMLElement

    fireEvent.click(copy)

    expect(writeText).toHaveBeenCalledExactlyOnceWith(CODEX_BODY)
    await waitFor(() => { expect(copy.textContent).toBe('Copied') })
    Reflect.deleteProperty(navigator, 'clipboard')
  })

  it('goes back to Copy after a second click inside the Copied window', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.resolve() }, configurable: true })
    await shown(<Markdown text={'```math\nx\n```'} streaming={false} />)
    const copy = (await screen.findByTestId('assistant-text')).querySelector('[data-math-fence="copy"]') as HTMLElement

    fireEvent.click(copy)
    await waitFor(() => { expect(copy.textContent).toBe('Copied') })
    fireEvent.click(copy)
    await waitFor(() => { expect(copy.textContent).toBe('Copy') }, { timeout: 3000 })

    Reflect.deleteProperty(navigator, 'clipboard')
  })

  it('draws a fence in a user bubble but keeps it as text in a one-line summary', async () => {
    await shown(<><div data-testid="bubble"><MathText text={'```math\nx\n```'} /></div><div data-testid="summary"><MathText text={'```math\nx\n```'} inline /></div></>)

    expect((await screen.findByTestId('bubble')).querySelectorAll('.math-fence')).toHaveLength(1)
    expect(screen.getByTestId('summary').querySelector('.math-fence')).toBeNull()
    expect(screen.getByTestId('summary').textContent).toBe('```math\nx\n```')
  })

  it('keeps a fence KaTeX cannot draw as text in a user bubble', async () => {
    await shown(<div data-testid="bubble"><MathText text={'```math\n\\undefinedcmd{x}\n```'} /></div>)
    const bubble = await screen.findByTestId('bubble')
    await waitFor(() => { expect(document.querySelector('style[data-mishu-style="katex"]')).not.toBeNull() })

    expect(bubble.querySelector('.math-fence')).toBeNull()
    expect(bubble.textContent).toBe('```math\n\\undefinedcmd{x}\n```')
  })

  it('keeps the fence as code when the Writing setting for math is off', async () => {
    await shown(<Markdown text={CODEX_MESSAGE} streaming={false} />, false)
    const text = await screen.findByTestId('assistant-text')

    await waitFor(() => { expect(text.querySelector('pre code.language-latex')).not.toBeNull() })
    expect(text.querySelector('.math-fence')).toBeNull()
  })
})

describe('a math fence in a transcript', () => {
  it('draws the Codex answer and lets the formula and the source be toggled with no extra setup', async () => {
    const synced = conversationReducer(initialConversation, { type: 'event', event: TranscriptEvent.parse({ seq: 0, ts: '2026-11-14T10:00:00.000Z', kind: 'assistant', messageId: 'a1', text: CODEX_MESSAGE }) })
    const state = conversationReducer(synced, { type: 'synced' })
    const api = createMockApi()
    render(
      <ApiProvider api={api}>
        <WritingSettingsProvider>
          <WritingUiProvider value={{ pdf: null, openPdf: () => undefined, openUpload: () => undefined, markdown: null, openMarkdown: () => undefined, quote: () => undefined, quoted: null }}>
            <Transcript onOpenSubagent={() => undefined} state={state} agent="claude" now={0} onOpenShells={() => undefined} />
          </WritingUiProvider>
        </WritingSettingsProvider>
      </ApiProvider>,
    )
    const fence = (await screen.findByTestId('assistant-text')).querySelector('.math-fence') as HTMLElement
    await waitFor(() => { expect(fence.querySelector('.katex-display')).not.toBeNull() })

    fireEvent.click(fence.querySelector('[data-math-fence="toggle"]') as HTMLElement)

    expect(fence.getAttribute('data-view')).toBe('source')
  })
})
