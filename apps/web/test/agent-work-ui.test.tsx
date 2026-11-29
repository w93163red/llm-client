import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SessionId } from '@mishu/protocol'
import type { TeamNode } from '@mishu/protocol'
import { AgentWorkStrip } from '../src/components/AgentWorkStrip.tsx'
import { SidePanel } from '../src/components/SidePanel.tsx'
import { BUILTIN_PANEL_TABS } from '../src/components/slots.tsx'
import { deriveAgentWork } from '../src/conversation/agent-work.ts'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { eventStream, NOW } from './fixtures.ts'

function stateFrom(bodies: Record<string, unknown>[]): ConversationState {
  const next = eventStream()
  return bodies.reduce<ConversationState>((state, body) => conversationReducer(state, { type: 'event', event: next(body) }), initialConversation)
}

const task = (id: string, input: Record<string, unknown>) => ({ kind: 'tool.start', toolCallId: id, title: 'Task', toolKind: 'think', rawInput: input })
const plan = (statuses: string[]) => ({ kind: 'plan', entries: statuses.map((status, i) => ({ content: `Item ${String(i)}`, priority: 'medium', status })) })

const busy = stateFrom([
  { kind: 'status', status: { state: 'running' } },
  plan(['completed', 'in_progress', 'pending']),
  task('k1', { subagent_type: 'Explore', description: 'Find the routes', run_in_background: false }),
  { kind: 'tool.update', toolCallId: 'k1', status: 'completed', content: [], subagent: { durationMs: 3000, tokens: 12400, report: 'Routes are in routes.ts.' } },
  task('k2', { subagent_type: 'general-purpose', description: 'Watch the build', run_in_background: true }),
  { kind: 'tool.end', toolCallId: 'k2', ok: true, output: '', fullOutputLength: 0, durationMs: 100 },
  { kind: 'tool.start', toolCallId: 'c1', title: 'Read a.ts', toolKind: 'read', rawInput: {}, parentToolCallId: 'k2' },
])

function panel(conversation: ConversationState, over: Partial<Parameters<typeof SidePanel>[0]> = {}) {
  return render(
    <SidePanel
      onOpenSubagent={() => undefined}
      sessionId="main"
      tabs={BUILTIN_PANEL_TABS}
      activeTab="core/agents"
      conversation={conversation}
      agent="claude"
      comms={{ sessionId: 'main', sessions: [], teams: [], messages: [] }}
      now={NOW}
      onSelectTab={() => undefined}
      onClose={() => undefined}
      {...over}
    />,
  )
}

describe('the Work tab', () => {
  it('leads with Work even when the session has no tasks, subagents or shells', () => {
    panel(stateFrom([{ kind: 'status', status: { state: 'running' } }]), { activeTab: 'core/shells' })
    expect(within(screen.getByRole('tablist')).getByRole('tab', { name: 'Work' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('No background shells')).toBeTruthy()
  })

  it('leads the tabs and counts the running subagents', () => {
    panel(busy)
    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab')
    expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual(['Work, 1', 'Review', 'Files'])
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
  })

  it('counts the open items when no subagent is running', () => {
    panel(stateFrom([plan(['completed', 'in_progress', 'pending'])]))
    expect(screen.getByRole('tab', { name: 'Work, 2' }).textContent).toBe('2')
  })

  it('lists the task list with one state per item', () => {
    panel(busy)
    expect(screen.getByTestId('agent-work-view').textContent).toContain('1 of 3 done')
    const items = screen.getAllByTestId('task-item')
    expect(items.map((item) => [item.textContent, item.getAttribute('data-status')])).toEqual([['Item 0', 'completed'], ['Item 1', 'in_progress'], ['Item 2', 'pending']])
    expect(within(items[1] as HTMLElement).getByRole('img').getAttribute('aria-label')).toBe('In progress')
  })

  it('lists the subagents with their type, state, steps, tokens and result, the background one running', () => {
    panel(busy)
    const rows = screen.getAllByTestId('subagent-row')
    expect(rows.map((row) => [row.getAttribute('data-state'), row.getAttribute('data-background')])).toEqual([['running', 'true'], ['done', 'false']])
    expect(rows[1]?.textContent).toContain('ExploreFind the routes')
    expect(rows[1]?.textContent).toContain('12.4k tokens')
    expect(rows[1]?.textContent).toContain('Routes are in routes.ts.')
    expect(rows[1]?.textContent).toContain('3s')
    expect(rows[0]?.textContent).toContain('background')
    expect(rows[0]?.textContent).toContain('1 step')
    expect(screen.getByTestId('agent-work-view').textContent).toContain('1 running, 1 done')
  })

  it('keeps the original order within the running and finished groups', () => {
    panel(stateFrom([
      task('finish-1', { subagent_type: 'Explore' }),
      task('run-1', { subagent_type: 'Explore' }),
      task('finish-2', { subagent_type: 'Explore' }),
      task('run-2', { subagent_type: 'Explore' }),
      { kind: 'tool.update', toolCallId: 'finish-1', status: 'completed', content: [] },
      { kind: 'tool.update', toolCallId: 'finish-2', status: 'completed', content: [] },
    ]))
    expect(screen.getAllByTestId('subagent-row').map((row) => row.getAttribute('data-subagent-id'))).toEqual(['run-1', 'run-2', 'finish-1', 'finish-2'])
  })

  it('shows a stopped subagent and item as stopped', () => {
    const stopped = stateFrom([
      { kind: 'status', status: { state: 'running' } },
      plan(['in_progress']),
      task('k1', { subagent_type: 'Explore', description: 'Find' }),
      { kind: 'tool.end', toolCallId: 'k1', ok: false, output: '', fullOutputLength: 0, durationMs: 100 },
      { kind: 'status', status: { state: 'idle', stopReason: 'cancelled' } },
    ])
    panel(stopped)
    expect(screen.getByTestId('task-item').getAttribute('data-status')).toBe('stopped')
    expect(screen.getByTestId('subagent-row').getAttribute('data-state')).toBe('stopped')
    expect(screen.getByTestId('agent-work-view').textContent).toContain('1 stopped')
  })

  it('opens the subagent session when its row is clicked, and does not scroll the transcript', () => {
    const onOpenSubagent = vi.fn()
    panel(busy, { onOpenSubagent })
    fireEvent.click(screen.getByRole('button', { name: /Watch the build/ }))
    expect(onOpenSubagent).toHaveBeenCalledExactlyOnceWith('k2')
  })

  it('opens the child thread from a Codex Work row', () => {
    const codex = stateFrom([{ kind: 'tool.start', toolCallId: 'a1', title: 'Start subagent a', toolKind: 'other', rawInput: { agentThreadId: 'th1', activityKind: 'started' } }])
    const onOpenSubagent = vi.fn()
    panel(codex, { onOpenSubagent })
    fireEvent.click(screen.getByTestId('subagent-row'))
    expect(onOpenSubagent).toHaveBeenCalledExactlyOnceWith('a1')
  })

  it('lists the sessions this one delegated to, next to its own subagents', () => {
    const root = {
      id: SessionId.parse('main'), agent: 'claude', title: 'Main', status: 'idle', depth: 0, createdAt: '2026-11-23T10:00:00.000Z',
      children: [{ id: SessionId.parse('role'), agent: 'codex', title: 'Review the patch', status: 'running', depth: 1, via: 'handoff', createdAt: '2026-11-23T10:00:01.000Z', children: [] }],
    } satisfies TeamNode
    panel(busy, { comms: { sessionId: 'main', sessions: [], teams: [root], messages: [] } })
    const rows = screen.getAllByTestId('delegated-row')
    expect(rows.map((row) => [row.textContent, row.getAttribute('href')])).toEqual([[expect.stringContaining('Review the patch') as unknown, '#/sessions/role']])
    expect(screen.getByRole('tab', { name: 'Work, 2' }).textContent).toBe('2')
  })

  it('shows a session that only delegated, with no agent-native work', () => {
    const root = {
      id: SessionId.parse('main'), agent: 'claude', title: 'Main', status: 'idle', depth: 0, createdAt: '2026-11-23T10:00:00.000Z',
      children: [{ id: SessionId.parse('role'), agent: 'codex', title: 'Review', status: 'idle', depth: 1, createdAt: '2026-11-23T10:00:01.000Z', children: [] }],
    } satisfies TeamNode
    panel(stateFrom([]), { comms: { sessionId: 'main', sessions: [], teams: [root], messages: [] } })
    expect(screen.queryByTestId('task-list')).toBeNull()
    expect(screen.getAllByTestId('delegated-row')).toHaveLength(1)
  })
})

describe('the work strip', () => {
  it('names the current task and only counts the tasks left', () => {
    render(<AgentWorkStrip work={deriveAgentWork(busy)} onOpen={() => undefined} />)
    expect(screen.getByTestId('work-strip').textContent).toBe('Current: Item 12 left')
  })

  it('reads Plan with pending items and stays hidden for subagents alone', () => {
    const { unmount } = render(<AgentWorkStrip work={deriveAgentWork(stateFrom([plan(['pending', 'pending'])]))} onOpen={() => undefined} />)
    expect(screen.getByTestId('work-strip').textContent).toBe('Plan2 left')
    unmount()
    render(<AgentWorkStrip work={deriveAgentWork(stateFrom([task('k1', { subagent_type: 'Explore', description: 'x' })]))} onOpen={() => undefined} />)
    expect(screen.queryByTestId('work-strip')).toBeNull()
  })

  it('is gone when everything is done, and opens the tab when clicked', () => {
    const { container, unmount } = render(<AgentWorkStrip work={deriveAgentWork(stateFrom([plan(['completed'])]))} onOpen={() => undefined} />)
    expect(container.textContent).toBe('')
    unmount()
    const onOpen = vi.fn()
    render(<AgentWorkStrip work={deriveAgentWork(busy)} onOpen={onOpen} />)
    fireEvent.click(screen.getByTestId('work-strip'))
    expect(onOpen).toHaveBeenCalledOnce()
  })
})
