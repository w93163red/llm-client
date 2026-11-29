import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MarkdownFile } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import type { Api } from '../src/api/client.ts'
import { MarkdownPanel } from '../src/components/MarkdownPanel.tsx'
import { SidePanel } from '../src/components/SidePanel.tsx'
import { initialConversation } from '../src/conversation/reducer.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { WritingSettingsProvider, WritingUiProvider } from '../src/state/writing.tsx'
import type { WritingUi } from '../src/state/writing.tsx'

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
})
afterEach(() => {
  vi.useRealTimers()
})

interface Disk {
  files: Record<string, { text: string; mtimeMs: number }>
  broken: Set<string>
  reads: { path: string; known: string | undefined }[]
}

const disk = (files: Record<string, string>): Disk => ({
  files: Object.fromEntries(Object.entries(files).map(([path, text]) => [path, { text, mtimeMs: 1 }])),
  broken: new Set(),
  reads: [],
})

const edit = (state: Disk, path: string, text: string): void => {
  state.files[path] = { text, mtimeMs: (state.files[path]?.mtimeMs ?? 0) + 1 }
}

function apiOver(state: Disk): Api {
  const api = createMockApi()
  const listed = (): MarkdownFile[] =>
    Object.entries(state.files)
      .map(([path, file]) => ({ path, size: file.text.length, mtimeMs: file.mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
  return {
    ...api,
    writing: {
      ...api.writing,
      markdowns: () => Promise.resolve({ files: listed(), truncated: false }),
      markdown: (_id, path, known) => {
        state.reads.push({ path, known })
        const found = state.files[path.replace(/^\/project\//, '')]
        if (found === undefined || state.broken.has(path.replace(/^\/project\//, ''))) return Promise.reject(new Error('no such file'))
        const stamp = `${String(found.text.length)}:${String(found.mtimeMs)}`
        return Promise.resolve({ path: path.replace(/^\/project\//, ''), size: found.text.length, mtimeMs: found.mtimeMs, text: known === stamp ? null : found.text })
      },
    },
  }
}

function panel(api: Api, value: Partial<WritingUi> = {}) {
  const ui: WritingUi = { pdf: null, openPdf: () => undefined, openUpload: () => undefined, markdown: null, openMarkdown: () => undefined, quote: () => undefined, quoted: null, ...value }
  const view = (next: WritingUi) => (
    <ApiProvider api={api}>
      <WritingSettingsProvider>
        <WritingUiProvider value={next}>
          <MarkdownPanel sessionId="s1" />
        </WritingUiProvider>
      </WritingSettingsProvider>
    </ApiProvider>
  )
  const rendered = render(view(ui))
  return { ...rendered, show: (path: string) => { rendered.rerender(view({ ...ui, markdown: path })) } }
}

const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

const GUIDE = [
  '# Guide',
  '',
  '| a | b |',
  '| - | - |',
  '| 1 | 2 |',
  '',
  '```ts',
  'const x = 1',
  '```',
  '',
  'Math $x^2$ and ![chart](img/chart.png) and [next](next.md#part) and [site](https://example.com).',
  '',
  '## Part',
  '',
  '[jump](#part)',
].join('\n')

describe('the Markdown panel', () => {
  it('says there is no Markdown file yet when the folder has none', async () => {
    panel(apiOver(disk({})))

    await tick(10)

    expect(screen.getByTestId('markdown-empty').textContent).toContain('No Markdown file in this folder yet')
  })

  it('shows the newest file with its headings, table and code, and the image from the media route', async () => {
    panel(apiOver(disk({ 'docs/guide.md': GUIDE })))

    await tick(10)

    const doc = screen.getByTestId('markdown-doc')
    expect(doc.querySelector('h1')?.textContent).toBe('Guide')
    expect(doc.querySelector('table td')?.textContent).toBe('1')
    expect(doc.querySelector('pre code')?.textContent).toBe('const x = 1\n')
    expect(doc.querySelector('img')?.getAttribute('src')).toBe('/api/sessions/s1/media?path=docs%2Fimg%2Fchart.png')
    expect(screen.getByTestId<HTMLSelectElement>('markdown-file').value).toBe('docs/guide.md')
  })

  it('draws math in the document the way chat does', async () => {
    panel(apiOver(disk({ 'a.md': 'Area $\\pi r^2$ here' })))

    await tick(10)
    await vi.waitFor(() => { expect(document.querySelector('.katex')).not.toBeNull() })

    expect(screen.getByTestId('markdown-doc').querySelector('annotation')?.textContent).toBe('\\pi r^2')
  })

  it('shows the file it was asked to open, not the newest', async () => {
    panel(apiOver(disk({ 'new.md': '# New', 'old.md': '# Old' })), { markdown: 'old.md' })

    await tick(10)

    expect(screen.getByTestId('markdown-doc').querySelector('h1')?.textContent).toBe('Old')
  })

  it('names a file opened by its absolute path with the path the server resolved, and loads its images from there', async () => {
    panel(apiOver(disk({ 'docs/a.md': '![pic](img/p.png)' })), { markdown: '/project/docs/a.md' })

    await tick(10)

    expect(screen.getByTestId<HTMLSelectElement>('markdown-file').value).toBe('docs/a.md')
    expect(screen.getByTestId('markdown-doc').querySelector('img')?.getAttribute('src')).toBe('/api/sessions/s1/media?path=docs%2Fimg%2Fp.png')
  })

  it('shows the file asked for even when it is not in the list', async () => {
    panel(apiOver(disk({ 'a.md': '# A' })), { markdown: 'ignored/b.md' })

    await tick(10)

    expect(screen.getByTestId('markdown-problem').textContent).toContain('ignored/b.md could not be shown')
    expect(screen.getByTestId<HTMLSelectElement>('markdown-file').value).toBe('ignored/b.md')
  })

  it('updates when the file changes on disk, and asks for the text only when it changed', async () => {
    const state = disk({ 'a.md': '# One' })
    panel(apiOver(state))
    await tick(10)

    await tick(1000)
    await tick(1000)
    const quiet = state.reads.filter((read) => read.known !== undefined)
    edit(state, 'a.md', '# Two')
    await tick(1100)

    expect(quiet.length).toBeGreaterThanOrEqual(2)
    expect(screen.getByTestId('markdown-doc').querySelector('h1')?.textContent).toBe('Two')
  })

  it('keeps the scroll position when the file changes on disk', async () => {
    const state = disk({ 'a.md': `# One\n\n${'text\n\n'.repeat(40)}end` })
    panel(apiOver(state))
    await tick(10)
    const page = screen.getByTestId('markdown-page')
    page.scrollTop = 240
    fireEvent.scroll(page)

    edit(state, 'a.md', `# Two\n\n${'text\n\n'.repeat(40)}end`)
    await tick(1100)

    expect(screen.getByTestId('markdown-doc').querySelector('h1')?.textContent).toBe('Two')
    expect(page.scrollTop).toBe(240)
  })

  it('brings back the scroll position of a file when you come back to it', async () => {
    const state = disk({ 'a.md': '# A', 'b.md': '# B' })
    const view = panel(apiOver(state), { markdown: 'a.md' })
    await tick(10)
    const page = screen.getByTestId('markdown-page')
    page.scrollTop = 180
    fireEvent.scroll(page)

    view.show('b.md')
    await tick(10)
    page.scrollTop = 0
    view.show('a.md')
    await tick(10)

    expect(page.scrollTop).toBe(180)
  })

  it('keeps the last version with a notice when the file cannot be read, and recovers', async () => {
    const state = disk({ 'a.md': '# Kept' })
    panel(apiOver(state))
    await tick(10)

    state.broken.add('a.md')
    await tick(1100)
    const during = screen.getByTestId('markdown-problem').textContent
    state.broken.delete('a.md')
    await tick(1100)

    expect(during).toContain('Showing the last version')
    expect(screen.queryByTestId('markdown-problem')).toBeNull()
    expect(screen.getByTestId('markdown-doc').querySelector('h1')?.textContent).toBe('Kept')
  })

  it('opens a relative link to another Markdown file in the tab, resolved from this file', async () => {
    const openMarkdown = vi.fn()
    panel(apiOver(disk({ 'docs/guide.md': GUIDE, 'docs/next.md': '# Next' })), { markdown: 'docs/guide.md', openMarkdown })
    await tick(10)

    fireEvent.click(screen.getByText('next'))

    expect(openMarkdown).toHaveBeenCalledWith('docs/next.md')
  })

  it('opens a link to the web in a new tab and does not take the click itself', async () => {
    const openMarkdown = vi.fn()
    panel(apiOver(disk({ 'a.md': GUIDE })), { openMarkdown })
    await tick(10)

    const site = screen.getByText('site')
    const proceeded = fireEvent.click(site)

    expect(site.getAttribute('target')).toBe('_blank')
    expect(site.getAttribute('rel')).toBe('noopener noreferrer')
    expect(proceeded).toBe(true)
    expect(openMarkdown).not.toHaveBeenCalled()
  })

  it('scrolls to the heading a link to #part names and never changes the address of the page', async () => {
    const scrollIntoView = vi.fn()
    Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scrollIntoView, configurable: true, writable: true })
    try {
      panel(apiOver(disk({ 'a.md': GUIDE })))
      await tick(10)

      const proceeded = fireEvent.click(screen.getByText('jump'))

      expect(proceeded).toBe(false)
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByText('Part'))
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  })

  it('opens a .md code span in the tab and a .pdf code span in the PDF tab', async () => {
    const openMarkdown = vi.fn()
    const openPdf = vi.fn()
    panel(apiOver(disk({ 'a.md': 'See `docs/plan.md` and `build/main.pdf`.' })), { openMarkdown, openPdf })
    await tick(10)

    fireEvent.click(screen.getByText('docs/plan.md'))
    fireEvent.click(screen.getByText('build/main.pdf'))

    expect(openMarkdown).toHaveBeenCalledWith('docs/plan.md')
    expect(openPdf).toHaveBeenCalledWith('build/main.pdf')
  })

  it('shows raw HTML in the file as text, so no script or handler can run', async () => {
    panel(apiOver(disk({ 'a.md': '<script>window.hacked = 1</script>\n\n<img src=x onerror="window.hacked = 2">\n\ntext' })))

    await tick(10)

    const doc = screen.getByTestId('markdown-doc')
    expect(doc.querySelector('script')).toBeNull()
    expect(doc.querySelector('img')).toBeNull()
    expect(doc.textContent).toContain('<script>')
  })

  it('keeps the file it first showed when another file becomes newer', async () => {
    const state = disk({ 'a.md': '# A', 'b.md': '# B' })
    edit(state, 'b.md', '# B')
    panel(apiOver(state))
    await tick(10)

    edit(state, 'a.md', '# A newer')
    edit(state, 'a.md', '# A newer')
    edit(state, 'a.md', '# A newer')
    await tick(4500)

    expect(screen.getByTestId<HTMLSelectElement>('markdown-file').value).toBe('b.md')
    expect(screen.getByTestId('markdown-doc').querySelector('h1')?.textContent).toBe('B')
  })

  it('renders Markdown under the single Preview tab', async () => {
    const api = apiOver(disk({ 'a.md': '# From the tab' }))
    render(
      <ApiProvider api={api}>
        <WritingSettingsProvider>
          <WritingUiProvider value={{ pdf: null, openPdf: () => undefined, openUpload: () => undefined, markdown: null, openMarkdown: () => undefined, quote: () => undefined, quoted: null, previewMode: 'markdown', writingAvailable: true }}>
            <SidePanel onOpenSubagent={() => undefined}
              sessionId="s1"
              tabs={[{ plugin: 'writing', id: 'preview', order: 4, payload: { label: 'Preview' } }]}
              activeTab="writing/preview"
              conversation={initialConversation}
              agent="claude"
              comms={{ sessionId: 's1', sessions: [], teams: [], messages: [] }}
              now={0}
              onSelectTab={() => undefined}
              onClose={() => undefined}
            />
          </WritingUiProvider>
        </WritingSettingsProvider>
      </ApiProvider>,
    )
    await tick(10)

    expect(screen.getByRole('tab', { name: 'Preview', selected: true }).textContent).toBe('')
    expect(screen.getByTestId('markdown-doc').querySelector('h1')?.textContent).toBe('From the tab')
  })

  it('says the file is not shown, with the reason, when it cannot be read from the start', async () => {
    const state = disk({ 'a.md': '# A' })
    state.broken.add('a.md')
    panel(apiOver(state))
    await tick(10)

    expect(screen.getByTestId('markdown-problem').textContent).toBe('a.md could not be shown: no such file')
    expect(screen.queryByTestId('markdown-doc')).toBeNull()
  })
})
