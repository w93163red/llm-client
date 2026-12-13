import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentInfo, ImageAttachment } from '@mishu/protocol'
import type { SessionView } from '@mishu/protocol'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { Composer } from '../src/components/Composer.tsx'
import type { ComposerProps } from '../src/components/Composer.tsx'
import { Markdown } from '../src/components/Markdown.tsx'
import { Transcript } from '../src/components/Transcript.tsx'
import { ApiProvider } from '../src/state/api-context.tsx'
import { promptOutcome } from '../src/attachments/outcome.ts'
import { viewOfBodies } from './conversation-view.ts'
import { paste, png, ref, stubObjectUrls, summary } from './fixtures.ts'

vi.mock('../src/attachments/normalize.ts', async (importOriginal) => (await import('./fixtures.ts')).withPassThroughNormalize(await importOriginal<typeof import('../src/attachments/normalize.ts')>()))

const agentWith = (id: 'claude' | 'codex' | 'fake', image: boolean | undefined) =>
  AgentInfo.parse({
    id, command: id, args: [], envDropPatterns: [], strictMode: { via: 'agent-config' }, installed: true,
    ...(image === undefined ? {} : { capabilities: { promptCapabilities: { image } } }),
  })

function apiFor(agents: AgentInfo[], over: Partial<Api> = {}): Api {
  return { ...createMockApi(), listAgents: () => Promise.resolve(agents), attachmentUrl: (id) => `/img/${id}`, ...over }
}

function mount(api: Api, session: SessionView, send: ComposerProps['onSend'] = () => Promise.resolve()) {
  const onSend = vi.fn<ComposerProps['onSend']>(send)
  const element = (outcome?: ComposerProps['outcome']) => (
    <ApiProvider api={api}>
      <Composer session={session} usage={null} running={false} onSend={onSend} onStop={() => undefined} {...(outcome ? { outcome } : {})} />
    </ApiProvider>
  )
  const view = render(element())
  return { onSend, rerenderWith: (outcome: ComposerProps['outcome']) => { view.rerender(element(outcome)) } }
}

beforeEach(() => { stubObjectUrls() })
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the attach control', () => {
  it('is enabled when the agent reports image prompts', async () => {
    mount(apiFor([agentWith('claude', true)]), summary('s', 'S', 'idle', { agent: 'claude' }))
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
  })

  it('stays enabled for a PDF but carries the reason images are refused, when the agent says it takes no images or has not said', async () => {
    for (const [image, reason] of [[false, 'Codex does not accept image attachments'], [undefined, 'Codex has not said whether it accepts images']] as const) {
      const view = render(
        <ApiProvider api={apiFor([agentWith('codex', image)])}>
          <Composer session={summary('s', 'S', 'idle', { agent: 'codex' })} usage={null} running={false} onSend={() => Promise.resolve()} onStop={() => undefined} />
        </ApiProvider>,
      )
      await waitFor(() => { expect(screen.getByTestId('attach-button').getAttribute('data-reason')).toBe(reason) })
      expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false)
      expect(screen.getByTestId('attach-button').parentElement?.title).toBe(`Attach a PDF. ${reason}`)
      view.unmount()
    }
  })

  it('says why when an image is pasted or dropped on a composer that takes none, and attaches nothing', async () => {
    const upload = vi.fn<Api['uploadAttachment']>()
    mount(apiFor([agentWith('codex', false)], { uploadAttachment: upload }), summary('s', 'S', 'idle', { agent: 'codex' }))
    await waitFor(() => { expect(screen.getByTestId('attach-button').getAttribute('data-reason')).not.toBeNull() })
    paste([png()])
    expect((await screen.findByTestId('attachment-notice')).textContent).toBe('Codex does not accept image attachments')
    expect(upload).not.toHaveBeenCalled()
    expect(screen.queryByTestId('attachment-tray')).toBeNull()
  })
})

describe('attaching and sending', () => {
  const session = summary('s', 'S', 'idle', { agent: 'claude' })

  it('uploads a pasted image, shows its thumbnail, lets it be removed, and sends only its id', async () => {
    const uploaded = ref('a')
    const uploadAttachment = vi.fn<Api['uploadAttachment']>(() => Promise.resolve(uploaded))
    const { onSend } = mount(apiFor([agentWith('claude', true)], { uploadAttachment }), session)
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })

    paste([png()])
    await waitFor(() => { expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('ready') })
    expect(uploadAttachment).toHaveBeenCalledOnce()
    expect(screen.getByTestId('image-thumb').querySelector('img')?.getAttribute('src')).toBe('blob:fake/1')

    fireEvent.click(screen.getByTestId('attachment-remove'))
    expect(screen.queryByTestId('attachment')).toBeNull()

    paste([png()])
    await waitFor(() => { expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('ready') })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'what is this' } })
    fireEvent.click(screen.getByTestId('send-button'))
    await waitFor(() => { expect(onSend).toHaveBeenCalledExactlyOnceWith('what is this', { images: [uploaded.id], files: [], mentions: [] }, 'now') })
    expect(screen.queryByTestId('attachment')).toBeNull()
  })

  it('sends an image with no text, and waits for an upload to finish before it will send', async () => {
    let finish: (value: ImageAttachment) => void = () => undefined
    const uploadAttachment = vi.fn<Api['uploadAttachment']>(() => new Promise((resolve) => { finish = resolve }))
    const { onSend } = mount(apiFor([agentWith('claude', true)], { uploadAttachment }), session)
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
    fireEvent.drop(screen.getByTestId('composer'), { dataTransfer: { types: ['Files'], files: [png()] } })
    await waitFor(() => { expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('uploading') })
    expect(screen.getByTestId<HTMLButtonElement>('send-button').disabled).toBe(true)
    act(() => { finish(ref('b')) })
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('send-button').disabled).toBe(false) })
    fireEvent.click(screen.getByTestId('send-button'))
    await waitFor(() => { expect(onSend).toHaveBeenCalledExactlyOnceWith('', { images: [ref('b').id], files: [], mentions: [] }, 'now') })
  })

  it('takes images from the file picker', async () => {
    const uploadAttachment = vi.fn<Api['uploadAttachment']>(() => Promise.resolve(ref('c')))
    mount(apiFor([agentWith('claude', true)], { uploadAttachment }), session)
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
    fireEvent.change(screen.getByTestId('attach-input'), { target: { files: [png('a.png'), png('b.png')] } })
    await waitFor(() => { expect(screen.getAllByTestId('attachment')).toHaveLength(2) })
    expect(uploadAttachment).toHaveBeenCalledTimes(2)
  })

  it('refuses a file that is not an image and says so', async () => {
    const uploadAttachment = vi.fn<Api['uploadAttachment']>()
    mount(apiFor([agentWith('claude', true)], { uploadAttachment }), session)
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
    fireEvent.drop(screen.getByTestId('composer'), { dataTransfer: { types: ['Files'], files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] } })
    expect((await screen.findByTestId('attachment-notice')).textContent).toBe('notes.txt is not a png, jpeg, gif, webp or pdf file')
    expect(uploadAttachment).not.toHaveBeenCalled()
  })

  it('keeps a failed upload in the tray with its reason and will not send until it is removed', async () => {
    const uploadAttachment = vi.fn<Api['uploadAttachment']>(() => Promise.reject(new Error('request body is larger than 4194304 bytes')))
    mount(apiFor([agentWith('claude', true)], { uploadAttachment }), session)
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
    paste([png('big.png')])
    await waitFor(() => { expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('failed') })
    expect(screen.getByTestId('attachment-notice').textContent).toBe('big.png: request body is larger than 4194304 bytes')
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'hi' } })
    expect(screen.getByTestId<HTMLButtonElement>('send-button').disabled).toBe(true)
  })
})

describe('when a send does not go through', () => {
  const session = summary('s', 'S', 'idle', { agent: 'claude' })

  async function attachAndType(mounted: ReturnType<typeof mount>) {
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
    paste([png()])
    await waitFor(() => { expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('ready') })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'describe it' } })
    fireEvent.click(screen.getByTestId('send-button'))
    await waitFor(() => { expect(mounted.onSend).toHaveBeenCalledOnce() })
  }

  it('puts the text and the images back when the server refuses the prompt', async () => {
    const mounted = mount(apiFor([agentWith('claude', true)], { uploadAttachment: () => Promise.resolve(ref('d')) }), session, () => Promise.reject(new Error('down')))
    await attachAndType(mounted)
    await waitFor(() => { expect(screen.getByLabelText<HTMLTextAreaElement>('Message').value).toBe('describe it') })
    expect(screen.getAllByTestId('attachment')).toHaveLength(1)
    expect(screen.getByRole('alert', { name: '' }).textContent).toContain('Not sent')
  })

  it('puts the text and the images back, with the agent reason, when the turn is rejected before any output', async () => {
    const mounted = mount(apiFor([agentWith('claude', true)], { uploadAttachment: () => Promise.resolve(ref('e')) }), session)
    await attachAndType(mounted)
    expect(screen.queryByTestId('attachment')).toBeNull()
    expect(screen.getByLabelText<HTMLTextAreaElement>('Message').value).toBe('')

    const state = viewOfBodies([
      { kind: 'user', id: 'u1', text: 'describe it', images: [ref('e')] },
      { kind: 'status', status: { state: 'running' } },
      { kind: 'error', message: 'Invalid request: The current model does not support image input', source: 'prompt' },
      { kind: 'status', status: { state: 'idle', stopReason: 'failed' } },
    ], { synced: false })
    mounted.rerenderWith(promptOutcome(state))

    await waitFor(() => { expect(screen.getByLabelText<HTMLTextAreaElement>('Message').value).toBe('describe it') })
    expect(screen.getAllByTestId('attachment')).toHaveLength(1)
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
      'Not sent: Invalid request: The current model does not support image input. Your message and its attachments are back in the composer.',
    ])
  })

  it('keeps watching when the user message is shown before the turn starts, and restores once the turn is rejected', async () => {
    const mounted = mount(apiFor([agentWith('claude', true)], { uploadAttachment: () => Promise.resolve(ref('1')) }), session)
    await attachAndType(mounted)
    const user = { kind: 'user', id: 'u1', text: 'describe it', images: [ref('1')] }
    mounted.rerenderWith(promptOutcome(viewOfBodies([user], { synced: false })))
    expect(screen.queryByTestId('attachment')).toBeNull()
    mounted.rerenderWith(promptOutcome(viewOfBodies([
      user,
      { kind: 'status', status: { state: 'running' } },
      { kind: 'error', message: 'Invalid request: The current model does not support image input', source: 'prompt' },
      { kind: 'status', status: { state: 'idle', stopReason: 'failed' } },
    ], { synced: false })))
    await waitFor(() => { expect(screen.getByLabelText<HTMLTextAreaElement>('Message').value).toBe('describe it') })
    expect(screen.getAllByTestId('attachment')).toHaveLength(1)
  })

  it('does not restore anything when the turn that follows succeeds', async () => {
    const mounted = mount(apiFor([agentWith('claude', true)], { uploadAttachment: () => Promise.resolve(ref('f')) }), session)
    await attachAndType(mounted)
    const state = viewOfBodies([
      { kind: 'user', id: 'u1', text: 'describe it', images: [ref('f')] },
      { kind: 'status', status: { state: 'running' } },
      { kind: 'assistant', messageId: 'a', text: 'a cat' },
      { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
    ], { synced: false })
    mounted.rerenderWith(promptOutcome(state))
    expect(screen.queryByTestId('attachment')).toBeNull()
    expect(screen.getByLabelText<HTMLTextAreaElement>('Message').value).toBe('')
  })
})

describe('promptOutcome', () => {
  it('reports a rejection only when the failed turn produced nothing after the user message', () => {
    const run = (bodies: Record<string, unknown>[]) => promptOutcome(viewOfBodies(bodies, { synced: false }))
    const user = { kind: 'user', id: 'u1', text: 'x', images: [] }
    const failed = [{ kind: 'error', message: 'nope', source: 'prompt' }, { kind: 'status', status: { state: 'idle', stopReason: 'failed' } }]
    expect(run([user, { kind: 'status', status: { state: 'running' } }, ...failed])).toEqual({ users: 1, turns: 1, rejection: 'nope' })
    expect(run([user, { kind: 'assistant', messageId: 'm', text: 'partial' }, ...failed]).rejection).toBeNull()
  })
})

describe('thumbnails in the transcript', () => {
  it('shows a sent image with its text and opens it full size on click, closing on Escape', () => {
    const state = viewOfBodies([{ kind: 'user', id: 'u1', text: 'look', images: [ref('9')] }], { synced: false })
    render(
      <ApiProvider api={apiFor([], { attachmentUrl: (id) => `/img/${id}` })}>
        <Transcript onOpenSubagent={() => undefined} state={state} agent="claude" childOf={() => undefined} onOpenShells={() => undefined} />
      </ApiProvider>,
    )
    expect(screen.getByTestId('user-bubble').textContent).toBe('look')
    const thumb = screen.getByTestId('image-thumb')
    expect(thumb.querySelector('img')?.getAttribute('src')).toBe(`/img/${ref('9').id}`)
    fireEvent.click(thumb)
    expect(screen.getByTestId('image-viewer-image').getAttribute('src')).toBe(`/img/${ref('9').id}`)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('image-viewer')).toBeNull()
  })

  it('shows an image sent without text as a thumbnail and no empty bubble', () => {
    const state = viewOfBodies([{ kind: 'user', id: 'u1', text: '', images: [ref('8')] }], { synced: false })
    render(<Transcript onOpenSubagent={() => undefined} state={state} agent="claude" childOf={() => undefined} onOpenShells={() => undefined} />)
    expect(screen.queryByTestId('user-bubble')).toBeNull()
    expect(screen.getByTestId('image-thumb').querySelector('img')?.getAttribute('src')).toBe(`/api/attachments/${ref('8').id}`)
  })
})

describe('images in assistant Markdown', () => {
  it('opens a bare image in the shared viewer and returns focus to its button', () => {
    const text = '![A wide screenshot](/wide.png)'
    const { rerender } = render(<Markdown text={text} streaming />)
    const trigger = screen.getByRole('button', { name: 'Open A wide screenshot' })
    expect(trigger.contains(screen.getByRole('img', { name: 'A wide screenshot' }))).toBe(true)

    fireEvent.click(trigger)
    const close = screen.getByRole('button', { name: 'Close image' })
    expect(screen.getByRole('dialog', { name: 'A wide screenshot' })).toBeTruthy()
    expect(screen.getByTestId('image-viewer-image').getAttribute('src')).toBe(new URL('/wide.png', window.location.href).href)
    expect(document.activeElement).toBe(close)

    rerender(<Markdown text={text} streaming={false} />)
    fireEvent.click(close)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open A wide screenshot' }))
  })

  it('opens attachment links in a separate tab and preserves ordinary navigation', () => {
    const attachment = '/api/attachments/' + ref('9').id
    const text = [
      `[Screenshot](${attachment})`,
      `[Full URL](${new URL(attachment, window.location.href).href})`,
      `[External](https://example.test${attachment})`,
      '[Invalid](/api/attachments/missing)',
      '[Session](#/sessions/main)',
      '[Paper](paper.pdf)',
    ].join('\n\n')
    render(<Markdown text={text} streaming={false} />)
    for (const name of ['Screenshot', 'Full URL']) {
      const link = screen.getByRole('link', { name })
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    }
    for (const name of ['External', 'Invalid', 'Session', 'Paper']) {
      expect(screen.getByRole('link', { name }).getAttribute('target')).toBeNull()
    }
  })

  it('keeps a linked image as a link and names the control for an image with empty alt text', () => {
    render(<Markdown text={'[![Linked screenshot](/wide.png)](/source)\n\n![](/tall.png)'} streaming={false} />)
    const link = screen.getByRole('link', { name: 'Linked screenshot' })
    expect(link.getAttribute('href')).toBe('/source')
    expect(link.querySelector('button')).toBeNull()
    expect(screen.getByRole('button', { name: 'Open image' })).toBeTruthy()
  })
})
