import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentInfo } from '@mishu/protocol'
import type { SessionView } from '@mishu/protocol'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { promptOutcome } from '../src/attachments/outcome.ts'
import { Composer } from '../src/components/Composer.tsx'
import type { ComposerProps } from '../src/components/Composer.tsx'
import { NewSession } from '../src/components/NewSession.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { eventStream, paste, pdf, png, ref, storedPdf, stubObjectUrls, summary } from './fixtures.ts'

vi.mock('../src/attachments/normalize.ts', async (importOriginal) => (await import('./fixtures.ts')).withPassThroughNormalize(await importOriginal<typeof import('../src/attachments/normalize.ts')>()))

const agentWith = (id: 'claude' | 'codex', image: boolean | undefined) =>
  AgentInfo.parse({
    id, command: id, args: [], envDropPatterns: [], strictMode: { via: 'agent-config' }, installed: true,
    ...(image === undefined ? {} : { capabilities: { promptCapabilities: { image } } }),
  })

const session: SessionView = summary('s', 'S', 'idle', { agent: 'codex' })

function mountComposer(over: Partial<Api>, send: ComposerProps['onSend'] = () => Promise.resolve(), agents = [agentWith('codex', false)]) {
  const api: Api = { ...createMockApi(), listAgents: () => Promise.resolve(agents), ...over }
  const onSend = vi.fn<ComposerProps['onSend']>(send)
  const element = (outcome?: ComposerProps['outcome']) => (
    <ApiProvider api={api}>
      <Composer session={session} usage={null} running={false} onSend={onSend} onStop={() => undefined} {...(outcome ? { outcome } : {})} />
    </ApiProvider>
  )
  const view = render(element())
  return { onSend, rerenderWith: (outcome: ComposerProps['outcome']) => { view.rerender(element(outcome)) } }
}

const readyChip = () => waitFor(() => { expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('ready') })

beforeEach(() => { stubObjectUrls() })
afterEach(() => { vi.unstubAllGlobals() })

describe('attaching a PDF', () => {
  it('works on an agent that takes no images: uploads the file as it is, shows a file chip, and sends its id and name', async () => {
    const uploadAttachment = vi.fn<Api['uploadAttachment']>(() => Promise.resolve(storedPdf('a')))
    const { onSend } = mountComposer({ uploadAttachment })
    await waitFor(() => { expect(screen.getByTestId('attach-button').getAttribute('data-reason')).not.toBeNull() })
    expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false)

    const file = pdf('paper.pdf')
    fireEvent.change(screen.getByTestId('attach-input'), { target: { files: [file] } })
    await readyChip()
    expect(uploadAttachment).toHaveBeenCalledExactlyOnceWith(file)
    const chip = screen.getByTestId('attachment')
    expect(chip.getAttribute('data-kind')).toBe('pdf')
    expect(chip.querySelector('img')).toBeNull()
    expect(screen.getByTestId('attachment-name').textContent).toBe('paper.pdf')
    expect(chip.textContent).toContain('8 B')

    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'summarize it' } })
    fireEvent.click(screen.getByTestId('send-button'))
    await waitFor(() => { expect(onSend).toHaveBeenCalledExactlyOnceWith('summarize it', { images: [], files: [{ id: storedPdf('a').id, name: 'paper.pdf' }], mentions: [] }) })
    expect(screen.queryByTestId('attachment')).toBeNull()
  })

  it('sends a PDF with no text at all', async () => {
    const { onSend } = mountComposer({ uploadAttachment: () => Promise.resolve(storedPdf('b')) })
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
    expect(screen.getByTestId<HTMLButtonElement>('send-button').disabled).toBe(true)
    fireEvent.drop(screen.getByTestId('composer'), { dataTransfer: { types: ['Files'], files: [pdf()] } })
    await readyChip()
    fireEvent.click(screen.getByTestId('send-button'))
    await waitFor(() => { expect(onSend).toHaveBeenCalledExactlyOnceWith('', { images: [], files: [{ id: storedPdf('b').id, name: 'paper.pdf' }], mentions: [] }) })
  })

  it('takes a pasted PDF', async () => {
    const uploadAttachment = vi.fn<Api['uploadAttachment']>(() => Promise.resolve(storedPdf('c')))
    mountComposer({ uploadAttachment })
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
    paste([pdf('pasted.pdf')])
    await readyChip()
    expect(uploadAttachment).toHaveBeenCalledOnce()
  })

  it('uploads a PDF whose file has no type as application/pdf, decided by its extension', async () => {
    const uploadAttachment = vi.fn<Api['uploadAttachment']>(() => Promise.resolve(storedPdf('d')))
    mountComposer({ uploadAttachment })
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
    fireEvent.change(screen.getByTestId('attach-input'), { target: { files: [pdf('scan.pdf', '')] } })
    await readyChip()
    expect(uploadAttachment.mock.calls[0]?.[0].type).toBe('application/pdf')
  })

  it('refuses a PDF over the cap before it uploads anything, and says how large the cap is', async () => {
    const uploadAttachment = vi.fn<Api['uploadAttachment']>()
    mountComposer({ uploadAttachment })
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
    const huge = pdf('huge.pdf')
    Object.defineProperty(huge, 'size', { value: 26 * 1024 * 1024 })
    fireEvent.change(screen.getByTestId('attach-input'), { target: { files: [huge] } })
    expect((await screen.findByTestId('attachment-notice')).textContent).toBe('huge.pdf is larger than 25 MB')
    expect(uploadAttachment).not.toHaveBeenCalled()
    expect(screen.queryByTestId('attachment')).toBeNull()
  })

  it('removes the chip with its button, and the PDF is not sent', async () => {
    const { onSend } = mountComposer({ uploadAttachment: () => Promise.resolve(storedPdf('e')) })
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
    paste([pdf()])
    await readyChip()
    fireEvent.click(screen.getByLabelText('Remove paper.pdf'))
    expect(screen.queryByTestId('attachment')).toBeNull()
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'hello' } })
    fireEvent.click(screen.getByTestId('send-button'))
    await waitFor(() => { expect(onSend).toHaveBeenCalledExactlyOnceWith('hello', { images: [], files: [], mentions: [] }) })
  })

  it('takes the PDF of a mixed drop on an agent without images, and says why the image was left out', async () => {
    const uploadAttachment = vi.fn<Api['uploadAttachment']>(() => Promise.resolve(storedPdf('f')))
    mountComposer({ uploadAttachment })
    await waitFor(() => { expect(screen.getByTestId('attach-button').getAttribute('data-reason')).not.toBeNull() })
    fireEvent.drop(screen.getByTestId('composer'), { dataTransfer: { types: ['Files'], files: [png(), pdf()] } })
    await readyChip()
    expect(screen.getAllByTestId('attachment')).toHaveLength(1)
    expect(uploadAttachment).toHaveBeenCalledOnce()
    expect(screen.getByTestId('attachment-notice').textContent).toBe('Codex does not accept image attachments')
  })

  it('keeps an image and a PDF in the same tray and sends each under its own key', async () => {
    const uploadAttachment = vi.fn<Api['uploadAttachment']>((blob) => Promise.resolve(blob.type === 'application/pdf' ? storedPdf('1') : ref('2')))
    const { onSend } = mountComposer({ uploadAttachment }, () => Promise.resolve(), [agentWith('codex', true)])
    await waitFor(() => { expect(screen.getByTestId('attach-button').getAttribute('data-reason')).toBeNull() })
    fireEvent.drop(screen.getByTestId('composer'), { dataTransfer: { types: ['Files'], files: [png(), pdf('notes.pdf')] } })
    await waitFor(() => { expect(screen.getAllByTestId('attachment').map((chip) => chip.getAttribute('data-state'))).toEqual(['ready', 'ready']) })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'both' } })
    fireEvent.click(screen.getByTestId('send-button'))
    await waitFor(() => { expect(onSend).toHaveBeenCalledExactlyOnceWith('both', { images: [ref('2').id], files: [{ id: storedPdf('1').id, name: 'notes.pdf' }], mentions: [] }) })
  })

  it('shows what a drop takes in the overlay', async () => {
    mountComposer({}, () => Promise.resolve(), [agentWith('codex', true)])
    await waitFor(() => { expect(screen.getByTestId('attach-button').getAttribute('data-reason')).toBeNull() })
    fireEvent.dragEnter(screen.getByTestId('composer'), { dataTransfer: { types: ['Files'] } })
    expect(screen.getByTestId('drop-overlay').textContent).toBe('Drop images or a PDF to attach them')
  })

  it('puts the PDF chip back with the text when the turn is rejected', async () => {
    const mounted = mountComposer({ uploadAttachment: () => Promise.resolve(storedPdf('9')) })
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
    paste([pdf()])
    await readyChip()
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'read it' } })
    fireEvent.click(screen.getByTestId('send-button'))
    await waitFor(() => { expect(mounted.onSend).toHaveBeenCalledOnce() })
    expect(screen.queryByTestId('attachment')).toBeNull()

    const next = eventStream()
    const state = [
      { kind: 'user', id: 'u1', text: 'read it', images: [] },
      { kind: 'status', status: { state: 'running' } },
      { kind: 'error', message: 'cannot open the file', source: 'prompt' },
      { kind: 'status', status: { state: 'idle', stopReason: 'failed' } },
    ].reduce((all, body) => conversationReducer(all, { type: 'event', event: next(body) }), initialConversation)
    mounted.rerenderWith(promptOutcome(state))

    await waitFor(() => { expect(screen.getByTestId('attachment').getAttribute('data-kind')).toBe('pdf') })
    expect(screen.getByLabelText<HTMLTextAreaElement>('Message').value).toBe('read it')
  })
})

describe('attaching a PDF on the welcome screen', () => {
  it('sends the PDF with the first prompt of the new session', async () => {
    const created = summary('s9', 'New session', 'idle')
    const prompt = vi.fn<Api['prompt']>(() => Promise.resolve())
    const onCreated = vi.fn()
    const api: Api = { ...createMockApi(), listAgents: () => Promise.resolve([agentWith('codex', false)]), createSession: () => Promise.resolve(created), prompt, uploadAttachment: () => Promise.resolve(storedPdf('8')) }
    render(
      <ApiProvider api={api}>
        <NewSession api={api} sessions={[]} onCreated={onCreated} onOpenSession={() => undefined} />
      </ApiProvider>,
    )
    await screen.findByText('Codex')
    fireEvent.change(screen.getByLabelText('Folder'), { target: { value: '/work/app' } })
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
    paste([pdf('spec.pdf')])
    await readyChip()
    expect(screen.getByTestId<HTMLButtonElement>('start-button').disabled).toBe(false)
    fireEvent.click(screen.getByTestId('start-button'))
    await waitFor(() => { expect(onCreated).toHaveBeenCalledOnce() })
    expect(prompt).toHaveBeenCalledExactlyOnceWith('s9', '', { images: [], files: [{ id: storedPdf('8').id, name: 'spec.pdf' }], mentions: [] })
  })
})
