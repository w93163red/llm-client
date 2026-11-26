import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PdfFile } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import type { Api } from '../src/api/client.ts'
import type { PdfViewerHostProps } from '../src/components/PdfViewerHost.tsx'
import { PdfPanel } from '../src/components/PdfPanel.tsx'
import { pdfPathOf } from '../src/conversation/derive.ts'
import type { ToolBlock } from '../src/conversation/reducer.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { WritingSettingsProvider, WritingUiProvider } from '../src/state/writing.tsx'
import type { WritingUi } from '../src/state/writing.tsx'

const hosts: PdfViewerHostProps[] = []

vi.mock('../src/components/PdfViewerHost.tsx', () => ({
  PdfViewerHost: (props: PdfViewerHostProps) => {
    hosts.push(props)
    return (
      <button type="button" data-testid="fake-viewer" data-url={props.url} onClick={() => { props.handlers.onPoint({ page: 1, x: 150, y: 300 }) }}>
        viewer
      </button>
    )
  },
}))

beforeEach(() => {
  hosts.length = 0
  vi.useFakeTimers({ shouldAdvanceTime: true })
})
afterEach(() => {
  vi.useRealTimers()
})

const file = (path: string, mtimeMs = 1): PdfFile => ({ path, size: 100, mtimeMs })

interface Disk {
  files: PdfFile[]
}

function apiOver(disk: Disk, extra: Partial<Api['writing']> = {}): Api {
  const api = createMockApi()
  return {
    ...api,
    writing: {
      ...api.writing,
      pdfs: () => Promise.resolve({ files: disk.files, truncated: false }),
      pdfInfo: (_id, path) => {
        const found = disk.files.find((entry) => entry.path === path)
        return found === undefined ? Promise.reject(new Error('gone')) : Promise.resolve(found)
      },
      ...extra,
    },
  }
}

function panel(api: Api, value: Partial<WritingUi> = {}) {
  const ui: WritingUi = { pdf: null, openPdf: () => undefined, openUpload: () => undefined, markdown: null, openMarkdown: () => undefined, quote: () => undefined, quoted: null, ...value }
  return render(
    <ApiProvider api={api}>
      <WritingSettingsProvider>
        <WritingUiProvider value={ui}>
          <PdfPanel sessionId="s1" />
        </WritingUiProvider>
      </WritingSettingsProvider>
    </ApiProvider>,
  )
}

const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

describe('the PDF panel', () => {
  it('says there is no PDF yet when the folder has none', async () => {
    panel(apiOver({ files: [] }))

    expect((await screen.findByTestId('pdf-empty')).textContent).toContain('No PDF in this folder yet')
  })

  it('opens the newest PDF of the folder first and offers the others', async () => {
    panel(apiOver({ files: [file('build/main.pdf', 9), file('notes.pdf', 3)] }))

    const viewer = await screen.findByTestId('fake-viewer')
    expect(viewer.dataset['url']).toBe('/api/sessions/s1/pdf?path=build%2Fmain.pdf&v=9')
    const options = [...screen.getByTestId<HTMLSelectElement>('pdf-file').options].map((option) => option.value)
    expect(options).toEqual(['build/main.pdf', 'notes.pdf'])
  })

  it('shows the PDF the transcript asked for, even one the list does not know', async () => {
    panel(apiOver({ files: [file('notes.pdf')] }), { pdf: { kind: 'folder', path: 'deep/er/paper.pdf' } })

    await waitFor(() => { expect(screen.queryByTestId('pdf-empty')).not.toBeNull() })
    expect(screen.getByTestId('pdf-empty').textContent).toContain('deep/er/paper.pdf')
  })

  it('shows an uploaded PDF from its stored URL, without watching the folder, and lists it by the name the user gave', async () => {
    const pdfInfo = vi.fn<Api['writing']['pdfInfo']>()
    const base = apiOver({ files: [file('notes.pdf')] }, { pdfInfo })
    const api: Api = { ...base, attachmentUrl: (id) => `/stored/${id}` }
    panel(api, { pdf: { kind: 'upload', id: 'f'.repeat(64), name: 'Attached paper.pdf' } })

    const viewer = await screen.findByTestId('fake-viewer')
    expect(viewer.dataset['url']).toBe(`/stored/${'f'.repeat(64)}`)
    await waitFor(() => { expect(screen.getByTestId<HTMLSelectElement>('pdf-file').options).toHaveLength(2) })
    const select = screen.getByTestId<HTMLSelectElement>('pdf-file')
    expect([...select.options].map((option) => option.textContent)).toEqual(['Attached paper.pdf', 'notes.pdf'])
    expect(select.selectedOptions[0]?.textContent).toBe('Attached paper.pdf')
    await tick(3000)
    expect(pdfInfo).not.toHaveBeenCalled()
  })

  it('opens a folder PDF when it is picked from the list while an upload is showing, and the upload again when it is picked back', async () => {
    const openPdf = vi.fn()
    const openUpload = vi.fn()
    const id = 'e'.repeat(64)
    panel(apiOver({ files: [file('notes.pdf')] }), { pdf: { kind: 'upload', id, name: 'Attached.pdf' }, openPdf, openUpload })
    await waitFor(() => { expect(screen.getByTestId<HTMLSelectElement>('pdf-file').options).toHaveLength(2) })
    fireEvent.change(screen.getByTestId('pdf-file'), { target: { value: 'notes.pdf' } })
    expect(openPdf).toHaveBeenCalledExactlyOnceWith('notes.pdf')
    fireEvent.change(screen.getByTestId('pdf-file'), { target: { value: `upload:${id}` } })
    expect(openUpload).toHaveBeenCalledExactlyOnceWith(id, 'Attached.pdf')
  })

  it('reloads when the file changes on disk, but only once the change is stable, and the first load does not wait', async () => {
    const disk: Disk = { files: [file('main.pdf', 1)] }
    panel(apiOver(disk))
    await screen.findByTestId('fake-viewer')
    expect(hosts.at(-1)?.url).toContain('v=1')

    disk.files = [file('main.pdf', 2)]
    await tick(1300)
    expect(hosts.at(-1)?.url).toContain('v=1')
    await tick(1300)
    await waitFor(() => { expect(hosts.at(-1)?.url).toContain('v=2') })
    expect(new Set(hosts.map((host) => host.source)).size).toBe(1)
  })

  it('names the source line under a double-click, and sends it to the composer', async () => {
    const synctex = vi.fn(() => Promise.resolve({ path: 'main.tex', line: 11, column: null }))
    const quote = vi.fn()
    panel(apiOver({ files: [file('build/main.pdf')] }, { synctex }), { quote })

    fireEvent.click(await screen.findByTestId('fake-viewer'))

    await waitFor(() => { expect(screen.getByTestId('synctex-reference').textContent).toBe('main.tex:11') })
    expect(synctex).toHaveBeenCalledWith('s1', { page: 1, x: 150, y: 300, pdf: 'build/main.pdf' })
    fireEvent.click(screen.getByTestId('synctex-quote'))
    expect(quote).toHaveBeenCalledWith('main.tex:11 ')
  })

  it('says so when SyncTeX finds no line, and shows the reason when it fails', async () => {
    const synctex = vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('SyncTeX is switched off in the Writing settings'))
    panel(apiOver({ files: [file('main.pdf')] }, { synctex }))
    const viewer = await screen.findByTestId('fake-viewer')

    fireEvent.click(viewer)
    await waitFor(() => { expect(screen.getByTestId('synctex-none').textContent).toContain('No source line') })
    fireEvent.click(viewer)
    await waitFor(() => { expect(screen.getByTestId('synctex-none').textContent).toBe('SyncTeX is switched off in the Writing settings') })
  })
})

const tool = (rawInput: unknown, output = ''): ToolBlock => ({ type: 'tool', toolCallId: 't', title: 'x', toolKind: 'execute', status: 'completed', rawInput, content: [], output, terminal: null, durationMs: null, startedAt: '2026-11-13T00:00:00.000Z' })

describe('finding a PDF in a tool row', () => {
  it('takes the path of a read of a .pdf, a PDF named in a command, and the file LaTeX says it wrote', () => {
    expect(pdfPathOf({ ...tool({ file_path: 'docs/paper.pdf' }), toolKind: 'read' })).toBe('docs/paper.pdf')
    expect(pdfPathOf(tool({ command: 'pdftotext build/main.pdf -' }))).toBe('build/main.pdf')
    expect(pdfPathOf(tool({ command: 'latexmk main.tex' }, 'Output written on build/main.pdf (1 page, 81214 bytes).'))).toBe('build/main.pdf')
  })

  it('finds none in a tool row about something else', () => {
    expect(pdfPathOf(tool({ command: 'ls -la' }))).toBeNull()
    expect(pdfPathOf({ ...tool({ file_path: 'src/index.ts' }), toolKind: 'read' })).toBeNull()
    expect(pdfPathOf(tool({ command: 'echo notapdf.pdfx' }))).toBeNull()
  })
})
