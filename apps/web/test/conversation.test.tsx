import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_ATTACHMENTS } from '../src/attachments/prompt.ts'
import { Conversation } from '../src/components/Conversation.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { eventStream, NOW, summary } from './fixtures.ts'

function stateFrom(bodies: Record<string, unknown>[]): ConversationState {
  const next = eventStream()
  return bodies.reduce<ConversationState>((state, body) => conversationReducer(state, { type: 'event', event: next(body) }), initialConversation)
}

const EDIT_PATH = 'packages/client/test/retry.test.ts'

const waitingForEdit = [
  { kind: 'status', status: { state: 'running' } },
  { kind: 'tool.start', toolCallId: 't1', title: 'Edit', toolKind: 'edit', rawInput: { file_path: EDIT_PATH } },
  {
    kind: 'tool.update',
    toolCallId: 't1',
    status: 'pending',
    content: [{ type: 'diff', path: EDIT_PATH, oldText: 'vi.advanceTimersByTime(460);', newText: 'await vi.runAllTimersAsync();' }],
  },
  {
    kind: 'permission.request',
    requestId: 'perm-1',
    title: `Edit ${EDIT_PATH}`,
    toolCallId: 't1',
    options: [
      { optionId: 'a', name: 'Reject', kind: 'reject_once' },
      { optionId: 'b', name: 'Allow once', kind: 'allow_once' },
      { optionId: 'c', name: 'Always allow', kind: 'allow_always' },
    ],
  },
]

function view(state: ConversationState, handlers: Partial<{ onAnswer: (id: string, kind: string) => Promise<void>; onSend: (text: string) => Promise<void>; onStop: () => void }> = {}) {
  return render(
    <Conversation onOpenSubagent={() => undefined}
      session={summary('main', 'Fix flaky retry test', 'needs-permission')}
      state={state}
      childOf={() => undefined}
      onOpenShells={() => undefined}
      onSend={handlers.onSend ?? (() => Promise.resolve())}
      onStop={handlers.onStop ?? (() => undefined)}
      onAnswer={handlers.onAnswer ?? (() => Promise.resolve())}
    />,
  )
}

describe('the work strip', () => {
  const planning = stateFrom([{ kind: 'status', status: { state: 'running' } }, { kind: 'plan', entries: [{ content: 'Read the config', priority: 'medium', status: 'in_progress' }] }])

  it('shows above the composer while the agent has an item open, and opens the Work tab', () => {
    const onOpenWork = vi.fn()
    render(
      <Conversation onOpenSubagent={() => undefined} session={summary('main', 'Fix', 'running')} state={planning} childOf={() => undefined} onOpenShells={() => undefined} onOpenWork={onOpenWork} onSend={() => Promise.resolve()} onStop={() => undefined} onAnswer={() => Promise.resolve()} />,
    )
    fireEvent.click(screen.getByTestId('work-strip'))
    expect(screen.getByTestId('work-strip').textContent).toContain('Current: Read the config')
    expect(onOpenWork).toHaveBeenCalledOnce()
  })

  it('is not shown without a way to open the tab', () => {
    view(planning)
    expect(screen.queryByTestId('work-strip')).toBeNull()
  })
})

describe('approval card', () => {
  it('replaces the composer while a request is pending and shows the diff and the three answers', () => {
    view(stateFrom(waitingForEdit))
    const card = screen.getByRole('alertdialog', { name: 'Permission request' })
    expect(card.textContent).toContain(`Edit ${EDIT_PATH}`)
    expect(card.textContent).toContain('+1 −1')
    expect(card.textContent).toContain('await vi.runAllTimersAsync();')
    expect(screen.getAllByRole('button').filter((b) => card.contains(b)).map((b) => b.textContent)).toEqual(['Stop', 'Reject', 'Allow once', 'Always allow'])
    expect(screen.queryByTestId('composer')).toBeNull()
    expect(screen.getByTestId('tool-row').textContent).toContain('waiting for approval')
  })

  it('answers by option kind: Allow once sends allow_once for the pending request', () => {
    const onAnswer = vi.fn(() => Promise.resolve())
    view(stateFrom(waitingForEdit), { onAnswer })
    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }))
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith('perm-1', 'allow_once')
  })

  it('stops the turn from the card, so Stop stays reachable while the composer is hidden', () => {
    const onStop = vi.fn()
    view(stateFrom(waitingForEdit), { onStop })
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(onStop).toHaveBeenCalledOnce()
  })

  it('maps Reject to reject_once and Always allow to allow_always', () => {
    const onAnswer = vi.fn(() => Promise.resolve())
    const { unmount } = view(stateFrom(waitingForEdit), { onAnswer })
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    expect(onAnswer).toHaveBeenLastCalledWith('perm-1', 'reject_once')
    unmount()
    view(stateFrom(waitingForEdit), { onAnswer })
    fireEvent.click(screen.getByRole('button', { name: 'Always allow' }))
    expect(onAnswer).toHaveBeenLastCalledWith('perm-1', 'allow_always')
  })

  it('brings the composer back once the request is resolved', () => {
    const resolved = [...waitingForEdit, { kind: 'permission.resolved', requestId: 'perm-1', outcome: { outcome: 'selected', kind: 'allow_once' } }]
    view(stateFrom(resolved))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByTestId('composer')).toBeTruthy()
  })
})

describe('transcript', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }) })
  afterEach(() => { vi.useRealTimers() })

  it('renders markdown from streamed deltas and a working row with the elapsed time and shells', () => {
    const state = stateFrom([
      { kind: 'user', id: 'u1', text: 'Fix it', images: [] },
      { kind: 'status', status: { state: 'running' } },
      { kind: 'tool.start', toolCallId: 's1', title: 'Run', toolKind: 'execute', rawInput: { command: 'pnpm test', run_in_background: true } },
      { kind: 'assistant.delta', messageId: 'a', text: '**Root cause.** The `jitter` ' },
      { kind: 'assistant.delta', messageId: 'a', text: 'is random.' },
    ])
    const { container } = view(state)
    expect(screen.getByTestId('user-bubble').textContent).toBe('Fix it')
    expect(container.querySelector('[data-testid="assistant-text"] strong')?.textContent).toBe('Root cause.')
    expect(container.querySelector('[data-testid="assistant-text"] code')?.textContent).toBe('jitter')
    expect(screen.getByTestId('working-row').textContent).toBe('Claude Code is working, 1m 12s1 shell in background')
  })

  it('shows one tool row per call with its summary and diff counts', () => {
    const state = stateFrom([
      { kind: 'tool.start', toolCallId: 't1', title: 'Read', toolKind: 'read', rawInput: { file_path: 'a.ts' } },
      { kind: 'tool.end', toolCallId: 't1', ok: true, output: '84 lines', fullOutputLength: 8, durationMs: 3 },
      { kind: 'tool.update', toolCallId: 't1', status: 'completed', content: [] },
    ])
    view(state)
    const rows = screen.getAllByTestId('tool-row')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.textContent).toBe('Reada.ts84 lines')
  })

  it('labels a turn that ended in failure and shows its error, with the composer ready and no working row', () => {
    view(stateFrom([
      { kind: 'user', id: 'u1', text: 'please fail', images: [] },
      { kind: 'status', status: { state: 'running' } },
      { kind: 'error', message: 'Internal error: scripted failure', source: 'prompt' },
      { kind: 'status', status: { state: 'idle', stopReason: 'failed' } },
    ]))
    expect(screen.getByRole('alert').textContent).toBe('Turn failed. Internal error: scripted failure')
    expect(screen.queryByTestId('working-row')).toBeNull()
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy()
  })

  it('shows an error that did not end the turn without the failure label', () => {
    view(stateFrom([
      { kind: 'status', status: { state: 'running' } },
      { kind: 'error', message: 'tool crashed', source: 'agent' },
      { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
    ]))
    expect(screen.getByRole('alert').textContent).toBe('tool crashed')
  })

  it('gives a long tool title its full text as a tooltip', () => {
    const title = 'Write /Users/ling/code/llm-client/apps/web/src/components/very/long/directory/name/ToolRowWithAnExtremelyLongFileName.tsx'
    view(stateFrom([{ kind: 'tool.start', toolCallId: 't1', title, toolKind: 'edit', rawInput: { file_path: '/Users/ling/x.tsx' } }]))
    expect(screen.getByText(title).getAttribute('title')).toBe(title)
  })
})

describe('composer', () => {
  it('sends the typed message on Enter and clears the box', () => {
    const onSend = vi.fn(() => Promise.resolve())
    view(stateFrom([]), { onSend })
    const box = screen.getByRole('combobox', { name: 'Message' })
    fireEvent.change(box, { target: { value: 'hello there' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledExactlyOnceWith('hello there', NO_ATTACHMENTS, 'now')
    expect((box as HTMLTextAreaElement).value).toBe('')
  })

  it('offers Stop while running with an empty box and calls onStop', () => {
    const onStop = vi.fn()
    view(stateFrom([{ kind: 'status', status: { state: 'running' } }]), { onStop })
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(onStop).toHaveBeenCalledOnce()
  })

  it('puts the text back and says so when the send fails', async () => {
    view(stateFrom([]), { onSend: () => Promise.reject(new Error('down')) })
    const box = screen.getByRole('combobox', { name: 'Message' })
    fireEvent.change(box, { target: { value: 'keep me' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect((await screen.findByRole('alert')).textContent).toBe('Not sent: down. Your text is back in the box.')
    expect((box as HTMLTextAreaElement).value).toBe('keep me')
  })
})
