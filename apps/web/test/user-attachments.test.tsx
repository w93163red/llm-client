import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import type { PdfViewerHostProps } from '../src/components/PdfViewerHost.tsx'
import { Transcript } from '../src/components/Transcript.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import { WritingUiProvider } from '../src/state/writing.tsx'
import type { WritingUi } from '../src/state/writing.tsx'
import { eventStream, memoryStorage, NOW, pdf, stubObjectUrls } from './fixtures.ts'

vi.mock('../src/components/PdfViewerHost.tsx', () => ({
  PdfViewerHost: (props: PdfViewerHostProps) => <div data-testid="fake-viewer" data-url={props.url} data-source={props.source} />,
}))

const ID = 'c'.repeat(64)
const FILE = { id: ID, mimeType: 'application/pdf', bytes: 1200, name: 'paper.pdf' }

function transcriptOf(bodies: Record<string, unknown>[], ui: Partial<WritingUi> = {}) {
  const next = eventStream()
  const state = bodies.reduce((all, body) => conversationReducer(all, { type: 'event', event: next(body) }), initialConversation)
  const value: WritingUi = { pdf: null, openPdf: () => undefined, openUpload: () => undefined, markdown: null, openMarkdown: () => undefined, quote: () => undefined, quoted: null, ...ui }
  return render(
    <WritingUiProvider value={value}>
      <Transcript onOpenSubagent={() => undefined} state={state} agent="claude" now={NOW} childOf={() => undefined} onOpenShells={() => undefined} />
    </WritingUiProvider>,
  )
}

describe('a user message with a PDF and mentions', () => {
  it('shows a chip for the PDF and one for each mention under the text, and opens the stored PDF from its chip', () => {
    const openUpload = vi.fn()
    transcriptOf([{ kind: 'user', id: 'u1', text: 'read @src/a.ts and @docs/guide.pdf', images: [], files: [FILE], mentions: ['src/a.ts', 'docs/guide.pdf'] }], { openUpload })

    expect(screen.getByTestId('user-bubble').textContent).toBe('read @src/a.ts and @docs/guide.pdf')
    expect(screen.getAllByTestId('pdf-chip').map((chip) => chip.textContent)).toEqual(['paper.pdf'])
    expect(screen.getAllByTestId('mention-chip').map((chip) => chip.textContent)).toEqual(['src/a.ts', 'docs/guide.pdf'])
    fireEvent.click(within(screen.getByTestId('pdf-chip')).getByRole('button'))
    expect(openUpload).toHaveBeenCalledExactlyOnceWith(ID, 'paper.pdf')
  })

  it('opens a mentioned folder PDF in Preview and leaves any other mention as plain text', () => {
    const openPdf = vi.fn()
    transcriptOf([{ kind: 'user', id: 'u1', text: 'x', images: [], mentions: ['src/a.ts', 'Docs/Guide.PDF'] }], { openPdf })

    const [code, doc] = screen.getAllByTestId('mention-chip')
    expect(code?.querySelector('button')).toBeNull()
    fireEvent.click(within(doc as HTMLElement).getByRole('button'))
    expect(openPdf).toHaveBeenCalledExactlyOnceWith('Docs/Guide.PDF')
  })

  it('shows a PDF sent with no text as a chip and no empty bubble, and adds no chip row to a plain message', () => {
    transcriptOf([
      { kind: 'user', id: 'u1', text: '', images: [], files: [FILE] },
      { kind: 'user', id: 'u2', text: 'plain', images: [] },
    ])
    expect(screen.getAllByTestId('user-bubble').map((bubble) => bubble.textContent)).toEqual(['plain'])
    expect(screen.getAllByTestId('user-files')).toHaveLength(1)
  })
})

describe('opening an attached PDF in the app', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage())
    stubObjectUrls()
    window.location.hash = '#/sessions/s-jitter'
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('sends a PDF, shows its chip, and opens it in Preview when the Writing plugin is disabled, named after the upload and without a folder lookup', async () => {
    const api = createMockApi()
    const pdfInfo = vi.spyOn(api.writing, 'pdfInfo')
    render(<App api={api} />)
    await screen.findAllByTestId('session-row')
    const composer = await screen.findByTestId('composer')
    expect(screen.queryByTestId('panel-tab-preview')).toBeNull()

    fireEvent.change(within(composer).getByTestId('attach-input'), { target: { files: [pdf('paper.pdf')] } })
    await waitFor(() => { expect(within(composer).getByTestId('attachment').getAttribute('data-state')).toBe('ready') })
    fireEvent.change(within(composer).getByLabelText('Message'), { target: { value: 'summarize it' } })
    fireEvent.click(within(composer).getByTestId('send-button'))

    const chip = await screen.findByTestId('pdf-chip')
    fireEvent.click(within(chip).getByRole('button'))

    expect((await screen.findByTestId('panel-tab-preview')).getAttribute('aria-selected')).toBe('true')
    const viewer = await screen.findByTestId('fake-viewer')
    expect(viewer.dataset['url']).toMatch(/^blob:fake\/\d+$/)
    const select = screen.getByTestId<HTMLSelectElement>('pdf-file')
    expect(select.selectedOptions[0]?.textContent).toBe('paper.pdf')
    expect(pdfInfo).not.toHaveBeenCalled()
  })
})
