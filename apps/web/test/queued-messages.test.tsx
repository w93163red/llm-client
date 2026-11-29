import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UnsentMessage } from '@mishu/protocol'
import { ApiRequestError } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import type { MockClock } from '../src/api/mock.ts'
import { Composer } from '../src/components/Composer.tsx'
import type { ComposerProps } from '../src/components/Composer.tsx'
import { ApiProvider } from '../src/state/api-context.tsx'
import { summary } from './fixtures.ts'

const queued = (id: string, text: string, over: Partial<UnsentMessage> = {}): UnsentMessage => UnsentMessage.parse({ id, text, images: [], at: '2026-11-26T10:00:00.000Z', ...over })

function composer(messages: readonly UnsentMessage[], over: Partial<ComposerProps> = {}, paused = false) {
  const onEditQueued = vi.fn<NonNullable<ComposerProps['onEditQueued']>>(() => Promise.resolve())
  const onRemoveQueued = vi.fn<NonNullable<ComposerProps['onRemoveQueued']>>(() => Promise.resolve())
  const onResumeQueue = vi.fn<NonNullable<ComposerProps['onResumeQueue']>>(() => Promise.resolve())
  const onSend = vi.fn<ComposerProps['onSend']>(() => Promise.resolve())
  render(
    <ApiProvider api={createMockApi()}>
      <Composer
        session={{ ...summary('s', 'S', paused ? 'idle' : 'running'), unsent: [...messages], ...(paused ? { queuePaused: true } : {}) }}
        usage={null}
        running={!paused}
        onSend={onSend}
        onStop={() => undefined}
        onEditQueued={onEditQueued}
        onRemoveQueued={onRemoveQueued}
        onResumeQueue={onResumeQueue}
        {...over}
      />
    </ApiProvider>,
  )
  return { onEditQueued, onRemoveQueued, onResumeQueue, onSend }
}

describe('the composer while the agent runs', () => {
  it('sends the typed text on Enter, says it will queue, and keeps Stop for an empty box', () => {
    const { onSend } = composer([])
    const box = screen.getByRole<HTMLTextAreaElement>('combobox', { name: 'Message' })
    expect(box.placeholder).toBe('Queue a message for after this turn…')
    expect(screen.getByTestId('stop-button')).toBeTruthy()

    fireEvent.change(box, { target: { value: 'next thing' } })

    expect(screen.getByTestId('send-button').getAttribute('title')).toBe('Queue for after this turn (Enter)')
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledOnce()
    expect(box.value).toBe('')
  })

  it("shows the server's reason when a send fails", async () => {
    composer([], { onSend: () => Promise.reject(new ApiRequestError('the agent has not yet finished stopping the previous turn; try again in a moment', 409, 'conflict')) })
    const box = screen.getByRole<HTMLTextAreaElement>('combobox', { name: 'Message' })
    fireEvent.change(box, { target: { value: 'keep me' } })
    fireEvent.keyDown(box, { key: 'Enter' })

    expect((await screen.findByRole('alert')).textContent).toBe('Not sent: the agent has not yet finished stopping the previous turn; try again in a moment. Your text is back in the box.')
    expect(box.value).toBe('keep me')
  })
})

describe('the queued messages above the composer', () => {
  it('lists the messages in order with a count, and shows nothing when the queue is empty', () => {
    composer([queued('a', 'first one'), queued('b', 'second one')])
    expect(screen.getAllByTestId('queued-text').map((node) => node.textContent)).toEqual(['first one', 'second one'])
    expect(screen.getByTestId('queued-messages').textContent).toContain('(2)')
  })

  it('renders no queue for an empty list', () => {
    composer([])
    expect(screen.queryByTestId('queued-messages')).toBeNull()
  })

  it('edits a message in place, saves with Enter and closes the editor', async () => {
    const { onEditQueued } = composer([queued('a', 'first one'), queued('b', 'second one')])
    fireEvent.click(screen.getAllByTestId('queued-edit')[1] as HTMLElement)
    const input = screen.getByTestId<HTMLTextAreaElement>('queued-edit-input')
    expect(input.value).toBe('second one')

    fireEvent.change(input, { target: { value: 'second, changed' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => { expect(screen.queryByTestId('queued-edit-input')).toBeNull() })
    expect(onEditQueued).toHaveBeenCalledExactlyOnceWith('b', 'second, changed')
  })

  it('cancels an edit with Escape without sending anything', () => {
    const { onEditQueued } = composer([queued('a', 'first one')])
    fireEvent.click(screen.getByTestId('queued-edit'))
    fireEvent.keyDown(screen.getByTestId('queued-edit-input'), { key: 'Escape' })
    expect(screen.queryByTestId('queued-edit-input')).toBeNull()
    expect(onEditQueued).not.toHaveBeenCalled()
  })

  it('removes a message', () => {
    const { onRemoveQueued } = composer([queued('a', 'first one'), queued('b', 'second one')])
    fireEvent.click(screen.getAllByTestId('queued-remove')[0] as HTMLElement)
    expect(onRemoveQueued).toHaveBeenCalledExactlyOnceWith('a')
  })

  it("shows the server's reason when the message was already sent, and keeps the editor open", async () => {
    composer([queued('a', 'first one')], { onEditQueued: () => Promise.reject(new ApiRequestError('that message is no longer queued: it was already sent or removed', 404, 'not-found')) })
    fireEvent.click(screen.getByTestId('queued-edit'))
    fireEvent.click(screen.getByTestId('queued-save'))

    expect((await screen.findByTestId('queued-problem')).textContent).toBe('that message is no longer queued: it was already sent or removed')
    expect(screen.getByTestId('queued-edit-input')).toBeTruthy()
  })

  it('counts attachments on a message that has them, and names an attachment-only message', () => {
    composer([queued('a', 'look', { images: [{ id: 'a'.repeat(64), mimeType: 'image/png', bytes: 7 }] }), queued('b', '', { images: [{ id: 'b'.repeat(64), mimeType: 'image/png', bytes: 7 }] })])
    const rows = screen.getAllByTestId('queued-message').map((row) => row.textContent)
    expect(rows[0]).toContain('1 attachment')
    expect(rows[1]).toContain('1 attachment')
  })
})

describe('the paused queue after Stop', () => {
  it('says the queue is paused and that nothing is sent until the user resumes, with Edit, Remove and Resume queue', () => {
    const { onResumeQueue } = composer([queued('a', 'first one'), queued('b', 'second one')], {}, true)
    const group = screen.getByTestId('queued-messages')
    expect(group.getAttribute('data-paused')).toBe('true')
    expect(group.textContent).toContain('Queue paused after Stop (2). Nothing is sent until you resume it.')
    expect(screen.getAllByTestId('queued-edit')).toHaveLength(2)
    expect(screen.getAllByTestId('queued-remove')).toHaveLength(2)

    fireEvent.click(screen.getByTestId('queued-resume'))

    expect(onResumeQueue).toHaveBeenCalledOnce()
  })

  it('offers to send a prepared draft before any message has been sent', () => {
    const { onResumeQueue } = composer([queued('a', 'Research brief', { draft: true })], {}, true)
    expect(screen.getByRole('group', { name: 'Draft message' }).textContent).toContain('Draft ready to send.')
    expect(onResumeQueue).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Send draft' }))
    expect(onResumeQueue).toHaveBeenCalledOnce()
  })

  it('shows no Resume button for a queue that is not paused', () => {
    composer([queued('a', 'first one')])
    expect(screen.queryByTestId('queued-resume')).toBeNull()
    expect(screen.getByTestId('queued-messages').getAttribute('data-paused')).toBe('false')
  })

  it("shows the server's reason when Resume fails", async () => {
    composer([queued('a', 'first one')], { onResumeQueue: () => Promise.reject(new ApiRequestError('no message is waiting in the queue', 404, 'not-found')) }, true)
    fireEvent.click(screen.getByTestId('queued-resume'))
    expect((await screen.findByTestId('queued-problem')).textContent).toBe('no message is waiting in the queue')
  })

  it('still sends a message typed while the queue is paused at once', () => {
    const { onSend } = composer([queued('a', 'older')], {}, true)
    const box = screen.getByRole<HTMLTextAreaElement>('combobox', { name: 'Message' })
    expect(box.placeholder).toBe('Ask anything…')
    fireEvent.change(box, { target: { value: 'new text' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledOnce()
  })
})

describe('the mock backend', () => {
  function manualClock() {
    let now = 1_700_000_000_000
    const queue: { at: number; task: () => void }[] = []
    const clock: MockClock = { now: () => now, later: (ms, task) => { queue.push({ at: now + ms, task }) } }
    const advance = (ms: number) => {
      const end = now + ms
      for (;;) {
        queue.sort((a, b) => a.at - b.at)
        const next = queue[0]
        if (next === undefined || next.at > end) break
        queue.shift()
        now = next.at
        next.task()
      }
      now = end
    }
    return { clock, advance }
  }

  it('queues a prompt sent during a run, lets it be edited and removed, and delivers it after the turn', async () => {
    const { clock, advance } = manualClock()
    const api = createMockApi(clock)
    const created = await api.createSession({ agent: 'claude', cwd: '/work' })
    await api.prompt(created.id, 'one')
    await api.prompt(created.id, 'two', undefined, 'queue')
    await api.prompt(created.id, 'three', undefined, 'queue')

    const waiting = (await api.listSessions()).find((s) => s.id === created.id)?.unsent ?? []
    expect(waiting.map((m) => m.text)).toEqual(['two', 'three'])
    await api.editQueued(created.id, waiting[0]?.id ?? '', 'two, edited')
    await api.removeQueued(created.id, waiting[1]?.id ?? '')
    await expect(api.removeQueued(created.id, waiting[1]?.id ?? '')).rejects.toMatchObject({ status: 404 })

    const texts: string[] = []
    api.openEvents(created.id, { onEvent: (event) => { if (event.kind === 'user') texts.push(event.text) }, onReset: () => undefined, onSynced: () => undefined, onProblem: () => undefined, onCursor: () => undefined })
    advance(20_000)
    expect(texts).toEqual(['one', 'two, edited'])
    const sent = (await api.listSessions()).find((s) => s.id === created.id)
    expect(sent?.unsent).toEqual([])
  })

  it('pauses the queue at Stop, sends nothing until it is resumed, then sends the queue', async () => {
    const { clock, advance } = manualClock()
    const api = createMockApi(clock)
    const created = await api.createSession({ agent: 'claude', cwd: '/work' })
    await api.prompt(created.id, 'one')
    await api.prompt(created.id, 'two', undefined, 'queue')
    const texts: string[] = []
    api.openEvents(created.id, { onEvent: (event) => { if (event.kind === 'user') texts.push(event.text) }, onReset: () => undefined, onSynced: () => undefined, onProblem: () => undefined, onCursor: () => undefined })

    await api.cancel(created.id)
    advance(20_000)

    const paused = (await api.listSessions()).find((s) => s.id === created.id)
    expect(paused).toMatchObject({ queuePaused: true, unsent: [{ text: 'two' }] })
    expect(texts).toEqual(['one'])
    await api.resumeQueue(created.id)
    advance(20_000)
    expect(texts).toEqual(['one', 'two'])
    expect((await api.listSessions()).find((s) => s.id === created.id)?.unsent).toEqual([])
    await expect(api.resumeQueue(created.id)).rejects.toMatchObject({ status: 404 })
  })
})
