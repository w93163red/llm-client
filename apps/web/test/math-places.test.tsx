import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { TranscriptEvent } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import { Markdown } from '../src/components/Markdown.tsx'
import { MathText } from '../src/components/MathText.tsx'
import { Transcript } from '../src/components/Transcript.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { loadMath } from '../src/math/katex.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { WritingSettingsProvider, WritingUiProvider } from '../src/state/writing.tsx'

const TS = '2026-11-14T10:00:00.000Z'

function conversationOf(...bodies: Record<string, unknown>[]): ConversationState {
  const synced = bodies.reduce<ConversationState>((state, body, seq) => conversationReducer(state, { type: 'event', event: TranscriptEvent.parse({ seq, ts: TS, ...body }) }), initialConversation)
  return conversationReducer(synced, { type: 'synced' })
}

function shown(node: React.ReactNode) {
  return render(
    <ApiProvider api={createMockApi()}>
      <WritingSettingsProvider>
        <WritingUiProvider value={{ pdf: null, openPdf: () => undefined, openUpload: () => undefined, markdown: null, openMarkdown: () => undefined, quote: () => undefined, quoted: null }}>{node}</WritingUiProvider>
      </WritingSettingsProvider>
    </ApiProvider>,
  )
}

const openWork = () => { fireEvent.click(within(screen.getByTestId('work-group')).getAllByRole('button')[0] as HTMLElement) }

const tex = (root: ParentNode): string[] => Array.from(root.querySelectorAll('annotation'), (annotation) => annotation.textContent)

beforeAll(async () => {
  await loadMath()
})

describe('math in every place of a transcript', () => {
  const state = conversationOf(
    { kind: 'user', id: 'u1', text: 'prove $a^2$ and\n\\begin{equation}\nb=c\n\\end{equation}', images: [] },
    { kind: 'reasoning.delta', messageId: 'r1', text: 'Think about $\\alpha$ first.' },
    { kind: 'plan', entries: [{ content: 'Show $x^2\\ge0$', priority: 'high', status: 'pending' }] },
    { kind: 'assistant', messageId: 'a1', text: '- item $i_1$\n\n> quoted $q$\n\n# Heading $h$\n\n[link $l$](https://example.com)\n\n\\begin{align}\ny &= z\n\\end{align}' },
  )

  it('draws math in a user bubble, including a bare environment', () => {
    shown(<Transcript onOpenSubagent={() => undefined} state={state} agent="claude" now={0} onOpenShells={() => undefined} />)

    const bubble = screen.getByTestId('user-bubble')
    expect(tex(bubble)).toEqual(['a^2', '\\begin{equation}\nb=c\n\\end{equation}'])
    expect(bubble.querySelectorAll('.katex-display')).toHaveLength(1)
  })

  it('draws math in a list item, a quote, a heading, a link and a bare align of an assistant message', () => {
    shown(<Transcript onOpenSubagent={() => undefined} state={state} agent="claude" now={0} onOpenShells={() => undefined} />)

    const text = screen.getByTestId('assistant-text')
    expect(tex(text.querySelector('li') as HTMLElement)).toEqual(['i_1'])
    expect(tex(text.querySelector('blockquote') as HTMLElement)).toEqual(['q'])
    expect(tex(text.querySelector('h1') as HTMLElement)).toEqual(['h'])
    expect(tex(text.querySelector('a') as HTMLElement)).toEqual(['l'])
    expect(text.querySelector('a')?.getAttribute('href')).toBe('https://example.com')
    expect(tex(text.querySelector('.math-block') as HTMLElement)).toEqual(['\\begin{align}\ny &= z\n\\end{align}'])
  })

  it('draws math in a thinking row, in its summary and when it is opened', () => {
    shown(<Transcript onOpenSubagent={() => undefined} state={state} agent="claude" now={0} onOpenShells={() => undefined} />)
    openWork()

    const row = screen.getByTestId('reasoning-row')
    expect(tex(row)).toEqual(['\\alpha'])
    fireEvent.click(within(row).getAllByRole('button')[0] as HTMLElement)
    expect(tex(row)).toEqual(['\\alpha'])
  })

  it('draws math in a plan row once it is opened', () => {
    shown(<Transcript onOpenSubagent={() => undefined} state={state} agent="claude" now={0} onOpenShells={() => undefined} />)
    openWork()

    const row = screen.getByTestId('plan-row')
    fireEvent.click(within(row).getAllByRole('button')[0] as HTMLElement)
    expect(tex(row)).toEqual(['x^2\\ge0'])
  })

  it('keeps display math in a plan entry on its line with the bullet', () => {
    const plan = conversationOf({ kind: 'plan', entries: [{ content: 'Show \\[ x^2 \\] and $$y$$', priority: 'high', status: 'pending' }, { content: 'Align \\begin{align} a &= b \\end{align}', priority: 'high', status: 'pending' }] })
    shown(<Transcript onOpenSubagent={() => undefined} state={plan} agent="claude" now={0} onOpenShells={() => undefined} />)

    const row = screen.getByTestId('plan-row')
    fireEvent.click(within(row).getAllByRole('button')[0] as HTMLElement)
    expect(tex(row)).toEqual(['x^2', 'y', '\\begin{align} a &= b \\end{align}'])
    expect(row.querySelectorAll('.math-inline')).toHaveLength(3)
    expect(row.querySelectorAll('.math-error')).toHaveLength(0)
    expect(row.querySelectorAll('.katex-display')).toHaveLength(1)
  })

  it('opens a long thinking text and draws the display math in it', () => {
    const long = conversationOf({ kind: 'reasoning.delta', messageId: 'r2', text: `${'word '.repeat(40)}\n\n$$\\int_0^1 f$$\n\nend` })
    shown(<Transcript onOpenSubagent={() => undefined} state={long} agent="claude" now={0} onOpenShells={() => undefined} />)

    const row = screen.getByTestId('reasoning-row')
    fireEvent.click(within(row).getAllByRole('button')[0] as HTMLElement)
    expect(row.querySelectorAll('pre .katex-display')).toHaveLength(1)
    expect(tex(row.querySelector('pre') as HTMLElement)).toEqual(['\\int_0^1 f'])
  })

  it('holds an open $$ in a thinking row that is still streaming as pending source, and draws it once it closes', () => {
    const open = { kind: 'reasoning.delta', messageId: 'r4', text: 'Compute $$ x_1 + ' }
    const view = shown(<Transcript onOpenSubagent={() => undefined} state={conversationOf(open)} agent="claude" now={0} onOpenShells={() => undefined} />)
    expect(screen.getByTestId('reasoning-row').querySelector('.math-pending')?.textContent).toBe('$$ x_1 +')

    view.rerender(
      <ApiProvider api={createMockApi()}>
        <WritingSettingsProvider>
          <WritingUiProvider value={{ pdf: null, openPdf: () => undefined, openUpload: () => undefined, markdown: null, openMarkdown: () => undefined, quote: () => undefined, quoted: null }}>
            <Transcript onOpenSubagent={() => undefined} state={conversationOf(open, { kind: 'reasoning.delta', messageId: 'r4', text: 'y$$ done' })} agent="claude" now={0} onOpenShells={() => undefined} />
          </WritingUiProvider>
        </WritingSettingsProvider>
      </ApiProvider>,
    )
    expect(screen.getByTestId('reasoning-row').querySelector('.math-pending')).toBeNull()
    expect(tex(screen.getByTestId('reasoning-row'))).toEqual(['x_1 + y'])
  })

  it('does not cut the summary of a thinking row inside a formula', () => {
    const text = `${'a'.repeat(130)} $x_{1234567890}$ tail`
    shown(<Transcript onOpenSubagent={() => undefined} state={conversationOf({ kind: 'reasoning.delta', messageId: 'r3', text })} agent="claude" now={0} onOpenShells={() => undefined} />)

    const summary = screen.getByTestId('reasoning-row').querySelector('[class*="summary"]') as HTMLElement
    expect(summary.textContent).toBe(`${'a'.repeat(130)} …`)
  })
})

describe('equation numbers', () => {
  it('restart in every message, bubble, thinking text and plan', () => {
    const state = conversationOf(
      { kind: 'user', id: 'u1', text: 'a $x$', images: [] },
      { kind: 'reasoning.delta', messageId: 'r1', text: `b $y$ ${'word '.repeat(40)}` },
      { kind: 'plan', entries: [{ content: 'c $z$', priority: 'high', status: 'pending' }] },
      { kind: 'assistant', messageId: 'a1', text: 'd $w$' },
    )
    shown(<Transcript onOpenSubagent={() => undefined} state={state} agent="claude" now={0} onOpenShells={() => undefined} />)
    openWork()
    for (const row of ['reasoning-row', 'plan-row']) fireEvent.click(within(screen.getByTestId(row)).getAllByRole('button')[0] as HTMLElement)

    const scopes = Array.from(document.querySelectorAll('.math-scope'), (element) => element.tagName + ':' + (element.getAttribute('data-testid') ?? ''))
    expect(scopes).toEqual(['DIV:user-bubble', 'PRE:', 'UL:', 'DIV:assistant-text'])
    expect(readFileSync(join(import.meta.dirname, '../src/math/math.css'), 'utf8')).toContain('.math-scope { counter-reset: katexEqnNo; }')
  })
})

describe('a formula KaTeX cannot read', () => {
  it('shows its source with a quiet error mark and no red block', () => {
    shown(<Markdown text={'ok $x$ bad $\\undefinedcmd{x}$ end'} streaming={false} />)

    const text = screen.getByTestId('assistant-text')
    const bad = text.querySelector('.math-error') as HTMLElement
    expect(bad.textContent).toBe('$\\undefinedcmd{x}$')
    expect(bad.getAttribute('title')).toBe('KaTeX could not draw this formula')
    expect(text.querySelector('.katex-error')).toBeNull()
    expect(text.querySelectorAll('.katex')).toHaveLength(1)
  })

  it('does the same in a user bubble', () => {
    shown(<div data-testid="bubble"><MathText text={'bad \\[ \\undefinedcmd \\] here'} /></div>)

    const bad = screen.getByTestId('bubble').querySelector('.math-error') as HTMLElement
    expect(bad.textContent).toBe('\\[ \\undefinedcmd \\]')
    expect(bad.className).toBe('math math-block math-error')
  })
})

describe('streaming', () => {
  const MESSAGE = 'Euler $e^{i\\pi}+1=0$ holds.\n\n$$\n\\int_0^1 x\\,dx = \\tfrac12\n$$\n\ncost $5 or $10 and\n\n\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}\n\ndone'

  it('never shows fewer formulas as chunks arrive, and never shows the half-written delimiters as markup', () => {
    const view = shown(<Markdown text="" streaming />)
    let most = 0
    for (let end = 1; end <= MESSAGE.length; end += 3) {
      view.rerender(
        <ApiProvider api={createMockApi()}>
          <WritingSettingsProvider>
            <WritingUiProvider value={{ pdf: null, openPdf: () => undefined, openUpload: () => undefined, markdown: null, openMarkdown: () => undefined, quote: () => undefined, quoted: null }}>
              <Markdown text={MESSAGE.slice(0, end)} streaming />
            </WritingUiProvider>
          </WritingSettingsProvider>
        </ApiProvider>,
      )
      const text = screen.getByTestId('assistant-text')
      const count = text.querySelectorAll('.katex').length
      expect(count).toBeGreaterThanOrEqual(most)
      most = count
      expect(text.querySelector('.katex-error')).toBeNull()
      expect(text.querySelector('em')).toBeNull()
    }
    expect(most).toBe(3)
  })

  it('shows an open $$ block as pending source, and draws it when it closes', () => {
    const view = shown(<Markdown text={'so\n\n$$\na_b'} streaming />)
    const pending = screen.getByTestId('assistant-text').querySelector('.math-pending') as HTMLElement
    expect(pending.textContent).toBe('$$\na_b')
    expect(screen.getByTestId('assistant-text').querySelectorAll('.katex')).toHaveLength(0)

    view.rerender(
      <ApiProvider api={createMockApi()}>
        <WritingSettingsProvider>
          <WritingUiProvider value={{ pdf: null, openPdf: () => undefined, openUpload: () => undefined, markdown: null, openMarkdown: () => undefined, quote: () => undefined, quoted: null }}>
            <Markdown text={'so\n\n$$\na_b\n$$\n\nnext'} streaming />
          </WritingUiProvider>
        </WritingSettingsProvider>
      </ApiProvider>,
    )
    expect(screen.getByTestId('assistant-text').querySelector('.math-pending')).toBeNull()
    expect(screen.getByTestId('assistant-text').querySelectorAll('.katex-display')).toHaveLength(1)
  })

  it('keeps the DOM of finished blocks when text is appended to the last block', () => {
    const wrap = (text: string) => (
      <ApiProvider api={createMockApi()}>
        <WritingSettingsProvider>
          <WritingUiProvider value={{ pdf: null, openPdf: () => undefined, openUpload: () => undefined, markdown: null, openMarkdown: () => undefined, quote: () => undefined, quoted: null }}>
            <Markdown text={text} streaming />
          </WritingUiProvider>
        </WritingSettingsProvider>
      </ApiProvider>
    )
    const view = render(wrap('first $a^2$\n\nsecond $$b$$\n\nthi'))
    const text = screen.getByTestId('assistant-text')
    const blocks = Array.from(text.children)
    const formulas = Array.from(text.querySelectorAll('.katex'))

    view.rerender(wrap('first $a^2$\n\nsecond $$b$$\n\nthird'))

    expect(text.children).toHaveLength(3)
    expect(text.children[0]).toBe(blocks[0])
    expect(text.children[1]).toBe(blocks[1])
    expect(text.children[2]).toBe(blocks[2])
    expect(Array.from(text.querySelectorAll('.katex'))).toEqual(formulas)
    expect(text.children[2]?.textContent).toBe('third')
  })
})

describe('copying math', () => {
  const copyOf = (selected: () => Range): { text: string | null; prevented: boolean } => {
    const setData = vi.fn<(type: string, value: string) => void>()
    const selection = window.getSelection() as Selection
    selection.removeAllRanges()
    selection.addRange(selected())
    const notPrevented = fireEvent.copy(document, { clipboardData: { setData } })
    return { text: setData.mock.calls.find(([type]) => type === 'text/plain')?.[1] ?? null, prevented: !notPrevented }
  }

  it('gives the LaTeX source, delimiters as written, for a selection of a whole message', async () => {
    const state = conversationOf(
      { kind: 'assistant', messageId: 'a1', text: 'Area $\\pi r^2$ and \\(x\\)\n\n\\begin{equation}\na=b\n\\end{equation}\n\nend' },
    )
    shown(<Transcript onOpenSubagent={() => undefined} state={state} agent="claude" now={0} onOpenShells={() => undefined} />)
    await waitFor(() => { expect(document.querySelectorAll('.katex').length).toBe(3) })

    const copy = copyOf(() => {
      const range = document.createRange()
      range.selectNodeContents(screen.getByTestId('assistant-text'))
      return range
    })

    expect(copy.prevented).toBe(true)
    expect(copy.text).toBe('Area $\\pi r^2$ and \\(x\\)\n\n\\begin{equation}\na=b\n\\end{equation}\n\nend')
  })

  it('gives the whole formula when the selection lies inside one formula', () => {
    shown(<Transcript onOpenSubagent={() => undefined} state={conversationOf({ kind: 'assistant', messageId: 'a1', text: 'one $x^2+y^2$ two' })} agent="claude" now={0} onOpenShells={() => undefined} />)
    const glyphs = document.querySelector('.katex-html .mord') as HTMLElement

    const copy = copyOf(() => {
      const range = document.createRange()
      range.selectNodeContents(glyphs)
      return range
    })

    expect(copy.text).toBe('$x^2+y^2$')
  })

  it('widens a selection that starts inside a formula to the whole formula', () => {
    shown(<Transcript onOpenSubagent={() => undefined} state={conversationOf({ kind: 'assistant', messageId: 'a1', text: 'one $x^2+y^2$ two' })} agent="claude" now={0} onOpenShells={() => undefined} />)
    const formula = document.querySelector('.katex-html') as HTMLElement
    const after = screen.getByTestId('assistant-text').querySelector('p')?.lastChild as Text

    const copy = copyOf(() => {
      const range = document.createRange()
      range.setStart(formula.firstChild as Node, 0)
      range.setEnd(after, 2)
      return range
    })

    expect(copy.text).toBe('$x^2+y^2$ t')
  })

  it('leaves a selection without math to the browser', () => {
    shown(<Transcript onOpenSubagent={() => undefined} state={conversationOf({ kind: 'assistant', messageId: 'a1', text: 'plain words $x$' })} agent="claude" now={0} onOpenShells={() => undefined} />)

    const copy = copyOf(() => {
      const range = document.createRange()
      range.setStart(screen.getByTestId('assistant-text').querySelector('p')?.firstChild as Text, 0)
      range.setEnd(screen.getByTestId('assistant-text').querySelector('p')?.firstChild as Text, 5)
      return range
    })

    expect(copy).toEqual({ text: null, prevented: false })
  })
})

describe('a user message with a delimiter that never closes', () => {
  it('shows the text as written', () => {
    shown(<div data-testid="b"><MathText text={'a $$ b \\[ c'} /></div>)

    expect(screen.getByTestId('b').textContent).toBe('a $$ b \\[ c')
  })
})
