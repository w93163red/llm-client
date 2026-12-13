import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LatexBuild } from '@mishu/protocol'
import type { LatexState, SlotEntryView } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import type { Api } from '../src/api/client.ts'
import { Composer } from '../src/components/Composer.tsx'
import { LatexPanel } from '../src/components/LatexPanel.tsx'
import { Markdown } from '../src/components/Markdown.tsx'
import { MathText } from '../src/components/MathText.tsx'
import { ToolRow } from '../src/components/ToolRow.tsx'
import type { ToolItem } from '../src/conversation/items.ts'
import { SettingsDialog } from '../src/components/settings/SettingsDialog.tsx'
import { ApiProvider } from '../src/state/api-context.tsx'
import { WritingSettingsProvider, WritingUiProvider } from '../src/state/writing.tsx'
import type { WritingUi } from '../src/state/writing.tsx'
import { viewOfBodies } from './conversation-view.ts'
import { summary } from './fixtures.ts'

const ui = (over: Partial<WritingUi> = {}): WritingUi => ({ pdf: null, openPdf: () => undefined, openUpload: () => undefined, markdown: null, openMarkdown: () => undefined, quote: () => undefined, quoted: null, ...over })

const idle = LatexBuild.parse({ state: 'idle', startedAt: null, finishedAt: null, root: null, engine: 'pdflatex', engineSource: 'default', pdf: null, synctex: false, issues: [], output: '', run: 0 })
const SETTINGS = { engine: 'pdflatex', autoBuild: true, buildDir: 'build', synctex: true, math: true } as const

function latexState(over: Partial<LatexState> = {}): LatexState {
  return { tools: { available: true, synctex: true }, project: { roots: [{ path: 'main.tex', engine: null }], latexmkrc: false }, root: 'main.tex', build: idle, settings: SETTINGS, ...over }
}

function apiWith(state: LatexState, extra: Partial<Api['writing']> = {}): Api {
  const api = createMockApi()
  return { ...api, writing: { ...api.writing, latex: () => Promise.resolve(state), ...extra } }
}

function renderIn(api: Api, node: React.ReactNode, value: WritingUi = ui()) {
  return render(
    <ApiProvider api={api}>
      <WritingSettingsProvider>
        <WritingUiProvider value={value}>{node}</WritingUiProvider>
      </WritingSettingsProvider>
    </ApiProvider>,
  )
}

describe('math in the transcript', () => {
  it('draws math in an assistant message with KaTeX and leaves a price and code alone', async () => {
    renderIn(createMockApi(), <Markdown text={'Area is $\\pi r^2$, it costs $5 or $10, and `$x$` is code.'} streaming={false} />)

    await waitFor(() => { expect(document.querySelector('.katex')).not.toBeNull() })
    const text = screen.getByTestId('assistant-text')
    expect(text.querySelectorAll('.katex')).toHaveLength(1)
    expect(text.querySelector('annotation')?.textContent).toBe('\\pi r^2')
    expect(text.textContent).toContain('it costs $5 or $10')
    expect(text.querySelector('code')?.textContent).toBe('$x$')
  })

  it('draws math in a user message too', async () => {
    renderIn(createMockApi(), <div data-testid="bubble"><MathText text={'prove $a^2+b^2=c^2$ please'} /></div>)

    await waitFor(() => { expect(screen.getByTestId('math')).toBeDefined() })
    expect(screen.getByTestId('bubble').textContent).toContain('prove ')
    expect(screen.getByTestId('bubble').textContent).toContain(' please')
    expect(screen.getByTestId('math').querySelector('annotation')?.textContent).toBe('a^2+b^2=c^2')
  })

  it('shows the source text when the math switch is off', async () => {
    const api = createMockApi()
    await api.writing.updateSettings({ math: false })
    renderIn(api, <Markdown text={'so $x^2$ holds'} streaming={false} />)

    await waitFor(() => { expect(screen.getByTestId('assistant-text').textContent).toBe('so $x^2$ holds') })
    expect(document.querySelector('.katex')).toBeNull()
  })

  it('opens a .pdf code span and a relative .pdf link in Preview, and nothing else', () => {
    const openPdf = vi.fn()
    renderIn(createMockApi(), <Markdown text={'Built `build/main.pdf`, see [the paper](docs/paper.pdf), [site](https://x.example/a.pdf) and `main.tex`.'} streaming={false} />, ui({ openPdf }))

    fireEvent.click(screen.getByText('build/main.pdf'))
    fireEvent.click(screen.getByText('the paper'))
    const site = screen.getByText('site')
    site.addEventListener('click', (event) => { event.preventDefault() })
    fireEvent.click(site)
    fireEvent.click(screen.getByText('main.tex'))

    expect(openPdf.mock.calls).toEqual([['build/main.pdf'], ['docs/paper.pdf']])
  })
})

describe('Markdown paths in the transcript', () => {
  it('opens a .md code span and a relative .md link in Preview, and nothing else', () => {
    const openMarkdown = vi.fn()
    const openPdf = vi.fn()
    renderIn(createMockApi(), <Markdown text={'Wrote `docs/plan.md`, see [the notes](notes/today.md), [site](https://x.example/a.md), `main.tex` and `build/main.pdf`.'} streaming={false} />, ui({ openMarkdown, openPdf }))

    fireEvent.click(screen.getByText('docs/plan.md'))
    fireEvent.click(screen.getByText('the notes'))
    const site = screen.getByText('site')
    site.addEventListener('click', (event) => { event.preventDefault() })
    fireEvent.click(site)
    fireEvent.click(screen.getByText('main.tex'))
    fireEvent.click(screen.getByText('build/main.pdf'))

    expect(openMarkdown.mock.calls).toEqual([['docs/plan.md'], ['notes/today.md']])
    expect(openPdf.mock.calls).toEqual([['build/main.pdf']])
  })
})

function toolBlock(rawInput: unknown): ToolItem {
  const view = viewOfBodies([
    { kind: 'tool.start', toolCallId: 't', title: 'Write', toolKind: 'edit', rawInput },
    { kind: 'tool.end', toolCallId: 't', ok: true, output: '', fullOutputLength: 0, durationMs: 5 },
  ])
  const tool = view.items.find((item): item is ToolItem => item.type === 'tool')
  if (tool === undefined) throw new Error('no tool item')
  return tool
}

describe('a tool row that names a file the tabs can show', () => {
  it('opens a written .md file in Preview', () => {
    const openMarkdown = vi.fn()
    renderIn(createMockApi(), <ToolRow tool={toolBlock({ file_path: 'docs/plan.md' })} waitingForApproval={false} onOpenShells={() => undefined} />, ui({ openMarkdown }))

    fireEvent.click(screen.getByRole('button', { name: 'Open docs/plan.md in Preview' }))

    expect(openMarkdown).toHaveBeenCalledWith('docs/plan.md')
  })

  it('still opens a .pdf in Preview, and has no button for another file', () => {
    const openPdf = vi.fn()
    const first = renderIn(createMockApi(), <ToolRow tool={toolBlock({ file_path: 'build/main.pdf' })} waitingForApproval={false} onOpenShells={() => undefined} />, ui({ openPdf }))
    fireEvent.click(screen.getByRole('button', { name: 'Open build/main.pdf in Preview' }))
    first.unmount()
    renderIn(createMockApi(), <ToolRow tool={toolBlock({ file_path: 'src/a.ts' })} waitingForApproval={false} onOpenShells={() => undefined} />)

    expect(openPdf).toHaveBeenCalledWith('build/main.pdf')
    expect(screen.queryByRole('button', { name: /Open .* in the/ })).toBeNull()
  })
})

describe('the LaTeX panel', () => {
  it('says there is no TeX with the install hint', async () => {
    renderIn(apiWith(latexState({ tools: { available: false, hint: 'No TeX distribution was found on PATH. Install one.' } })), <LatexPanel sessionId="s1" />)

    expect((await screen.findByTestId('tex-missing')).textContent).toBe('No TeX distribution was found on PATH. Install one.')
    expect(screen.getByTestId<HTMLButtonElement>('latex-build').disabled).toBe(true)
  })

  it('says when the folder has no LaTeX project', async () => {
    renderIn(apiWith(latexState({ project: null, root: null })), <LatexPanel sessionId="s1" />)

    expect((await screen.findByTestId('latex-no-project')).textContent).toContain('\\documentclass')
  })

  it('lists errors and warnings with file and line, collapses boxes, and shows the source line of the one you click', async () => {
    const source = vi.fn(() => Promise.resolve({ path: 'main.tex', line: 17, first: 9, lines: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'oops here'] }))
    const build = LatexBuild.parse({
      ...idle,
      state: 'failed',
      startedAt: 1000,
      finishedAt: 1700,
      root: 'main.tex',
      pdf: { path: 'build/main.pdf', size: 10, mtimeMs: 5 },
      issues: [
        { level: 'warning', message: "Citation `a' on page 1 undefined.", file: 'main.tex', line: 9 },
        { level: 'error', message: 'Undefined control sequence.', file: 'main.tex', line: 17, detail: 'l.17 ... \\undefinedmacro' },
        { level: 'box', message: 'Overfull \\hbox (344.9pt too wide) in paragraph at lines 9--20', file: 'main.tex', line: 9 },
        { level: 'error', message: 'latexmk failed.', file: null, line: null },
      ],
    })
    const quote = vi.fn()
    const openPdf = vi.fn()
    renderIn(apiWith(latexState({ build }), { source }), <LatexPanel sessionId="s1" />, ui({ quote, openPdf }))

    await screen.findByTestId('latex-status')
    expect(screen.getByTestId('latex-status').textContent.trim()).toBe('Build failed in 0.7 s, 2 errors')
    const issues = screen.getAllByTestId('latex-issue').map((row) => [row.getAttribute('data-level'), row.getAttribute('data-file'), row.getAttribute('data-line')])
    expect(issues).toEqual([['error', 'main.tex', '17'], ['error', null, null], ['warning', 'main.tex', '9'], ['box', 'main.tex', '9']])
    expect(screen.getByTestId('latex-boxes').textContent).toContain('1 overfull or underfull box')

    fireEvent.click(screen.getAllByTestId('latex-issue')[0] as HTMLElement)
    await waitFor(() => { expect(source).toHaveBeenCalledWith('s1', 'main.tex', 17) })
    const peek = await screen.findByTestId('source-peek')
    expect(within(peek).getByTestId('source-reference').textContent).toBe('main.tex:17')
    expect(peek.querySelector('[data-line="17"]')?.textContent).toContain('oops here')

    fireEvent.click(within(peek).getByTestId('quote-reference'))
    expect(quote).toHaveBeenCalledWith('main.tex:17 ')
    fireEvent.click(screen.getByTestId('latex-show-pdf'))
    expect(openPdf).toHaveBeenCalledWith('build/main.pdf')
  })

  it('asks for a build with the chosen engine, and locks the engine when the file names one', async () => {
    const build = vi.fn(() => Promise.resolve(latexState()))
    const api = apiWith(latexState(), { build })
    const first = renderIn(api, <LatexPanel sessionId="s1" />)

    fireEvent.change(await screen.findByTestId('latex-engine'), { target: { value: 'xelatex' } })
    expect(build).toHaveBeenCalledWith('s1', { engine: 'xelatex' })
    fireEvent.click(screen.getByTestId('latex-build'))
    expect(build).toHaveBeenLastCalledWith('s1', undefined)
    first.unmount()

    renderIn(apiWith(latexState({ build: { ...idle, engine: 'xelatex', engineSource: 'magic-comment' } })), <LatexPanel sessionId="s1" />)
    expect((await screen.findByTestId<HTMLSelectElement>('latex-engine')).disabled).toBe(true)
  })
})

describe('the Writing settings page', () => {
  const entry: SlotEntryView = { plugin: 'writing', id: 'settings', order: 30, payload: { title: 'Writing', page: { id: 'writing', label: 'Writing', icon: 'pen-line' } } }

  it('shows the five settings and saves a change through the API', async () => {
    const api = createMockApi()
    const update = vi.spyOn(api.writing, 'updateSettings')
    renderIn(api, <SettingsDialog entries={[entry]} route={{ page: 'writing', skill: null }} onClose={() => undefined} />)

    const section = await screen.findByTestId('writing-settings')
    expect(within(section).getByRole('radiogroup', { name: 'Default LaTeX engine' })).toBeDefined()
    fireEvent.click(within(section).getByRole('radio', { name: 'XeLaTeX' }))
    await waitFor(() => { expect(update).toHaveBeenCalledWith({ engine: 'xelatex' }) })
    fireEvent.click(within(section).getByRole('switch', { name: 'Build when files change' }))
    await waitFor(() => { expect(update).toHaveBeenCalledWith({ autoBuild: false }) })
    expect(within(section).getByRole('switch', { name: 'SyncTeX' })).toBeDefined()
    expect(within(section).getByRole('switch', { name: 'Render math in messages' })).toBeDefined()
    expect(within(section).getByLabelText<HTMLInputElement>('Build folder').value).toBe('build')
  })

  it('refuses a build folder that is a path and keeps the old value', async () => {
    const api = createMockApi()
    const update = vi.spyOn(api.writing, 'updateSettings')
    renderIn(api, <SettingsDialog entries={[entry]} route={{ page: 'writing', skill: null }} onClose={() => undefined} />)

    const field = await screen.findByLabelText<HTMLInputElement>('Build folder')
    fireEvent.change(field, { target: { value: '../out' } })
    expect(field.getAttribute('aria-invalid')).toBe('true')
    fireEvent.blur(field)
    expect(update).not.toHaveBeenCalled()
    expect(field.value).toBe('build')

    fireEvent.change(field, { target: { value: 'out' } })
    fireEvent.blur(field)
    await waitFor(() => { expect(update).toHaveBeenCalledWith({ buildDir: 'out' }) })
  })
})

describe('quoting a source line into the composer', () => {
  it('appends the reference to what is typed, with one space between, and takes each quote once', async () => {
    const send = () => Promise.resolve()
    const session = summary('s1', 'Paper', 'idle')
    const view = (quoted: WritingUi['quoted']) => (
      <ApiProvider api={createMockApi()}>
        <WritingUiProvider value={ui({ quoted })}>
          <Composer session={session} usage={null} running={false} onSend={send} onStop={() => undefined} />
        </WritingUiProvider>
      </ApiProvider>
    )
    const first = render(view(null))
    const box = screen.getByLabelText<HTMLTextAreaElement>('Message')
    fireEvent.change(box, { target: { value: 'fix this' } })

    first.rerender(view({ text: 'main.tex:18 ', nonce: 1 }))
    await waitFor(() => { expect(box.value).toBe('fix this main.tex:18 ') })
    first.rerender(view({ text: 'main.tex:18 ', nonce: 1 }))
    first.rerender(view({ text: 'main.tex:9 ', nonce: 2 }))

    await waitFor(() => { expect(box.value).toBe('fix this main.tex:18 main.tex:9 ') })
  })
})
