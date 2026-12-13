import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { MARK_CLOSE, MARK_OPEN, TranscriptEvent } from '@mishu/protocol'
import type { SearchResponse } from '@mishu/protocol'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { MessageActionsProvider } from '../src/state/message-actions.tsx'
import { App } from '../src/components/App.tsx'
import { SubagentSession } from '../src/components/SubagentSession.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { summary } from './fixtures.ts'

const TS = '2026-11-10T11:58:48.000Z'
const scrolled: Element[] = []
const jumped = (): Element[] => scrolled.filter((element) => element.closest('[data-slot="command"]') === null)

const task = { kind: 'tool.start', toolCallId: 'k1', title: 'Task', toolKind: 'think', rawInput: { subagent_type: 'Explore', description: 'Find the routes', prompt: 'Find every route in the app.' } }
const inside = (body: Record<string, unknown>) => ({ ...body, parentToolCallId: 'k1' })
const tool = (toolCallId: string, title: string, toolKind = 'read') => ({ kind: 'tool.start', toolCallId, title, toolKind, rawInput: {} })
const end = (toolCallId: string, ok = true) => ({ kind: 'tool.end', toolCallId, ok, output: '', fullOutputLength: 0, durationMs: 5 })

const RUN = [
  { kind: 'user', id: 'u1', text: 'Find the routes', images: [] },
  { kind: 'status', status: { state: 'running' } },
  tool('t1', 'Read a.ts'), end('t1'), tool('t2', 'Read b.ts'), end('t2'),
  task,
  inside(tool('c1', 'Read routes.ts')), inside(end('c1')),
  inside(tool('c2', 'Run false', 'execute')), inside(end('c2', false)),
  inside({ kind: 'assistant', messageId: 'cm1', text: 'Three routes.' }),
  inside({ ...tool('h1', 'SubagentHandback', 'other'), rawInput: { message: 'Routes are in routes.ts.' } }),
  end('k1'),
  { kind: 'assistant', messageId: 'a1', text: 'The subagent is done.' },
  { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
]

function stateOf(bodies: Record<string, unknown>[], synced = true): ConversationState {
  const state = bodies.reduce<ConversationState>((current, body, seq) => conversationReducer(current, { type: 'event', event: TranscriptEvent.parse({ seq, ts: TS, ...body }) }), initialConversation)
  return synced ? conversationReducer(state, { type: 'synced' }) : state
}

const session = summary('s1', 'Fix the routes', 'idle')

function open(state: ConversationState, { wrap = (children: ReactNode) => children, ...over }: Partial<Parameters<typeof SubagentSession>[0]> & { wrap?: (children: ReactNode) => ReactNode } = {}) {
  return render(
    wrap(<SubagentSession
      session={session}
      parentTitle="Fix the routes"
      state={state}
      subagentId="k1"
      onOpenSubagent={() => undefined}
      onOpenShells={() => undefined}
      onAnswer={() => Promise.resolve()}
      onStop={() => undefined}
      {...over}
    />),
  )
}

beforeEach(() => {
  window.location.hash = ''
  scrolled.length = 0
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this)
  }
})

describe('the subagent session view', () => {
  it('names the subagent in a header with its type, description and state, and links back to the parent session', () => {
    open(stateOf(RUN))
    const header = screen.getByTestId('subagent-header')
    expect(within(header).getByTestId('subagent-label').textContent).toBe('Explore')
    expect(within(header).getByTestId('subagent-description').textContent).toBe('Find the routes')
    expect(within(header).getByTestId('subagent-header-state').textContent).toBe('done')
    const back = screen.getByTestId('subagent-back')
    expect(back.getAttribute('href')).toBe('#/sessions/s1')
    expect(back.textContent).toBe('Fix the routes')
  })

  it('opens with the prompt, then its steps grouped as in a session, then its report', () => {
    open(stateOf(RUN))
    expect(screen.getByTestId('user-bubble').textContent).toBe('Find every route in the app.')
    const group = screen.getByTestId('work-group')
    expect(within(group).getByRole('button', { expanded: false })).toBeTruthy()
    expect(group.textContent).toContain('failed')
    fireEvent.click(within(group).getByRole('button', { expanded: false }))
    expect(screen.getAllByTestId('assistant-text').map((text) => text.textContent.trim())).toEqual(['Three routes.', 'Routes are in routes.ts.'])
    expect(screen.queryByText('The subagent is done.')).toBeNull()
    expect(screen.queryByText('Read a.ts')).toBeNull()
  })

  it('offers no edit, rewind or retry on its prompt and report, even inside a session that has them', () => {
    const actions = { session, sessions: [session], blocked: undefined, editing: null, copy: () => undefined, startEdit: () => undefined, cancelEdit: () => undefined, submitEdit: () => Promise.resolve(), rewind: () => undefined, retry: () => undefined, open: () => undefined, preview: () => Promise.resolve({ context: 'forked' as const, files: { state: 'unchanged' as const } }), undoFiles: () => Promise.resolve() }
    open(stateOf(RUN), { wrap: (children) => <MessageActionsProvider value={actions}>{children}</MessageActionsProvider> })
    expect(screen.queryByTestId('user-bar')).toBeNull()
    expect(screen.queryByTestId('reply-bar')).toBeNull()
    expect(screen.queryByTestId('msg-edit')).toBeNull()
  })

  it('has no composer, and says the run belongs to the parent session', () => {
    open(stateOf(RUN))
    expect(screen.queryByTestId('composer')).toBeNull()
    expect(screen.getByTestId('subagent-note')).toBeTruthy()
  })

  it('follows the subagent live: running while it works, with a step arriving after the first render', () => {
    const { rerender } = open(stateOf(RUN.slice(0, 7)))
    expect(screen.getByTestId('subagent-header-state').textContent).toBe('running')
    expect(screen.getByTestId('working-row')).toBeTruthy()
    rerender(
      <SubagentSession session={session} parentTitle="Fix the routes" state={stateOf(RUN.slice(0, 10))} subagentId="k1" onOpenSubagent={() => undefined} onOpenShells={() => undefined} onAnswer={() => Promise.resolve()} onStop={() => undefined} />,
    )
    expect(screen.getByTestId('subagent-header').textContent).toContain('2 steps')
  })

  it('shows the approval card for a step of the subagent that waits', () => {
    const request = { kind: 'permission.request', requestId: 'p1', title: 'Run rm', toolCallId: 'c3', options: [{ optionId: 'o', name: 'Allow', kind: 'allow_once' }] }
    open(stateOf([...RUN.slice(0, 7), inside(tool('c3', 'Run rm', 'execute')), request]))
    expect(screen.getByTestId('approval-card')).toBeTruthy()
    expect(screen.queryByTestId('subagent-note')).toBeNull()
  })

  it('says so, with the way back, when the subagent is not in the session', () => {
    open(stateOf(RUN), { subagentId: 'gone' })
    expect(screen.getByTestId('subagent-missing').textContent).toContain('not in the session')
    expect(screen.getByTestId('subagent-back')).toBeTruthy()
  })

  it('says it is loading before the session has synced', () => {
    open(stateOf([], false), { subagentId: 'k1' })
    expect(screen.getByTestId('subagent-missing').textContent).toContain('Loading')
  })
})

function appApi(search?: Api['search']): Api {
  const base = createMockApi()
  return {
    ...base,
    ...(search === undefined ? {} : { search }),
    openEvents(_id, handlers) {
      RUN.forEach((body, index) => { handlers.onEvent(TranscriptEvent.parse({ seq: index, ts: TS, ...body })) })
      handlers.onSynced()
      return () => undefined
    },
  }
}

describe('the subagent session in the app', () => {
  it('opens a recorded Codex child thread from the transcript and displays its own reply', async () => {
    const api = appApi()
    const childReply = TranscriptEvent.parse({ seq: 1, ts: TS, kind: 'assistant', messageId: 'child-message', text: 'I found the missing route.' })
    window.location.hash = '#/sessions/s-tracing'
    render(<App api={{
      ...api,
      openEvents(_id, handlers) {
        handlers.onEvent(TranscriptEvent.parse({ seq: 1, ts: TS, kind: 'tool.start', toolCallId: 'spawn-1', title: 'Start subagent explorer', toolKind: 'other', rawInput: { activityKind: 'started', agentThreadId: 'thread-1' } }))
        handlers.onSynced()
        return () => undefined
      },
      request(path) {
        expect(path).toBe('/api/sessions/s-tracing/subagents/spawn-1/events')
        return Promise.resolve({ events: [childReply] })
      },
    }} />)
    fireEvent.click(await screen.findByTestId('subagent-step'))
    expect(await screen.findByText('I found the missing route.')).toBeTruthy()
    expect(window.location.hash).toBe('#/sessions/s-tracing/subagent/spawn-1')
  })

  it('opens from its row in the transcript, shows the view, and goes back to the parent session', async () => {
    window.location.hash = '#/sessions/s-tracing'
    render(<App api={appApi()} />)
    fireEvent.click(await screen.findByTestId('subagent-step'))

    await waitFor(() => { expect(window.location.hash).toBe('#/sessions/s-tracing/subagent/k1') })
    expect(screen.getByTestId('subagent-header')).toBeTruthy()
    expect(screen.getByTestId('user-bubble').textContent).toBe('Find every route in the app.')

    fireEvent.click(screen.getByTestId('subagent-back'))
    await waitFor(() => { expect(window.location.hash).toBe('#/sessions/s-tracing') })
    expect(await screen.findByTestId('subagent-step')).toBeTruthy()
    expect(screen.queryByTestId('subagent-header')).toBeNull()
  })

  it('keeps the parent group collapsed and not red while a step of the subagent failed', async () => {
    window.location.hash = '#/sessions/s-tracing'
    render(<App api={appApi()} />)
    await screen.findByTestId('subagent-step')
    const group = screen.getByTestId('work-group')
    expect(within(group).getAllByRole('button')[0]?.getAttribute('aria-expanded')).toBe('false')
    expect(group.textContent).not.toContain('failed')
  })

  it('opens from the Work tab instead of scrolling the transcript', async () => {
    window.location.hash = '#/sessions/s-tracing'
    render(<App api={appApi()} />)
    await screen.findByTestId('subagent-step')
    fireEvent.click(await screen.findByRole('tab', { name: /Work/ }))
    fireEvent.click(await screen.findByTestId('subagent-row'))

    await waitFor(() => { expect(window.location.hash).toBe('#/sessions/s-tracing/subagent/k1') })
    expect(scrolled).toEqual([])
  })

  it('opens the subagent at the step a search hit names, and does not pull the user back after they leave', async () => {
    const hit: SearchResponse = {
      indexing: false,
      groups: [{ sessionId: 's-tracing', title: 'Tracing', titleSnippet: null, hits: [{ seq: 7, kind: 'tool', ts: TS, anchor: 'tool:c1', snippet: `Read ${MARK_OPEN}routes${MARK_CLOSE}.ts` }] }],
    }
    window.location.hash = '#/sessions/s-tracing'
    render(<App api={appApi(() => Promise.resolve(hit))} />)
    await screen.findByTestId('subagent-step')

    act(() => { fireEvent.keyDown(window, { key: 'k', metaKey: true }) })
    fireEvent.change(screen.getByTestId('search-input'), { target: { value: 'routes' } })
    const result = await screen.findByTestId('search-result')
    await waitFor(() => { expect(result.getAttribute('aria-selected')).toBe('true') })
    fireEvent.keyDown(screen.getByTestId('search-input'), { key: 'Enter' })

    await waitFor(() => { expect(window.location.hash).toBe('#/sessions/s-tracing/subagent/k1') })
    await waitFor(() => { expect(jumped().at(-1)?.getAttribute('data-anchor')).toBe('tool:c1') })

    fireEvent.click(screen.getByTestId('subagent-back'))
    await waitFor(() => { expect(window.location.hash).toBe('#/sessions/s-tracing') })
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(window.location.hash).toBe('#/sessions/s-tracing')
  })

  it('does not scroll to the old search hit when the subagent is opened again from its row', async () => {
    const hit: SearchResponse = {
      indexing: false,
      groups: [{ sessionId: 's-tracing', title: 'Tracing', titleSnippet: null, hits: [{ seq: 7, kind: 'tool', ts: TS, anchor: 'tool:c1', snippet: `Read ${MARK_OPEN}routes${MARK_CLOSE}.ts` }] }],
    }
    window.location.hash = '#/sessions/s-tracing'
    render(<App api={appApi(() => Promise.resolve(hit))} />)
    await screen.findByTestId('subagent-step')
    act(() => { fireEvent.keyDown(window, { key: 'k', metaKey: true }) })
    fireEvent.change(screen.getByTestId('search-input'), { target: { value: 'routes' } })
    const result = await screen.findByTestId('search-result')
    await waitFor(() => { expect(result.getAttribute('aria-selected')).toBe('true') })
    fireEvent.keyDown(screen.getByTestId('search-input'), { key: 'Enter' })
    await waitFor(() => { expect(window.location.hash).toBe('#/sessions/s-tracing/subagent/k1') })
    fireEvent.click(screen.getByTestId('subagent-back'))
    const row = await screen.findByTestId('subagent-step')
    const before = jumped().length
    fireEvent.click(row)
    await screen.findByTestId('subagent-header')
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(jumped().slice(before).filter((element) => element.getAttribute('data-anchor') === 'tool:c1')).toEqual([])
  })
})
