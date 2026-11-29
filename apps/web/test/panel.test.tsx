import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SessionId } from '@mishu/protocol'
import type { TeamNode } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { SidePanel } from '../src/components/SidePanel.tsx'
import { BUILTIN_PANEL_TABS } from '../src/components/slots.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { eventStream, NOW } from './fixtures.ts'

function stateFrom(bodies: Record<string, unknown>[]): ConversationState {
  const next = eventStream()
  return bodies.reduce<ConversationState>((state, body) => conversationReducer(state, { type: 'event', event: next(body) }), initialConversation)
}

const withShellsAndEdit = stateFrom([
  { kind: 'tool.start', toolCallId: 's1', title: 'Run', toolKind: 'execute', rawInput: { command: 'pnpm vitest run --repeat 200', run_in_background: true } },
  { kind: 'tool.update', toolCallId: 's1', status: 'in_progress', content: [], output: ' … run 63 of 200' },
  { kind: 'tool.start', toolCallId: 's2', title: 'Run', toolKind: 'execute', rawInput: { command: 'pnpm tsc --noEmit', run_in_background: true } },
  { kind: 'tool.end', toolCallId: 's2', ok: true, output: '', fullOutputLength: 0, durationMs: 6000 },
  { kind: 'tool.start', toolCallId: 'e1', title: 'Edit', toolKind: 'edit', rawInput: { file_path: 'src/retry.ts' } },
  { kind: 'tool.update', toolCallId: 'e1', status: 'completed', content: [{ type: 'diff', path: 'src/retry.ts', oldText: 'a\nb', newText: 'a\nc\nd' }] },
])

function panel(activeTab: string, over: Partial<Parameters<typeof SidePanel>[0]> = {}) {
  return render(
    <ApiProvider api={createMockApi()}>
    <SidePanel onOpenSubagent={() => undefined}
      sessionId="main"
      tabs={BUILTIN_PANEL_TABS}
      activeTab={activeTab}
      conversation={withShellsAndEdit}
      agent="claude"
      comms={{ sessionId: 'main', sessions: [], teams: [], messages: [] }}
      now={NOW}
      onSelectTab={() => undefined}
      onClose={() => undefined}
      {...over}
    />
    </ApiProvider>,
  )
}

describe('side panel', () => {
  it('maps the former Shells selection to Work and counts its shells', () => {
    panel('core/shells')
    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Work2', 'Review1', 'Files'])
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
  })

  it('lists background shells alongside tasks and subagents, with the running shell open', () => {
    const next = eventStream(withShellsAndEdit.lastSeq + 1)
    const withWork = [
      { kind: 'plan', entries: [{ content: 'Review the shell output', priority: 'medium', status: 'pending' }] },
      { kind: 'tool.start', toolCallId: 'scan', title: 'Task', toolKind: 'think', rawInput: { subagent_type: 'Explore', description: 'Check logs' } },
    ].reduce((state, body) => conversationReducer(state, { type: 'event', event: next(body) }), withShellsAndEdit)
    panel('core/agents', { conversation: withWork })
    const work = within(screen.getByTestId('agent-work-view'))
    expect(work.getByText('Review the shell output')).toBeTruthy()
    expect(work.getByText('Check logs')).toBeTruthy()
    const rows = screen.getAllByTestId('shell-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]?.textContent).toContain('pnpm vitest run --repeat 200')
    expect(rows[0]?.textContent).toContain('… run 63 of 200')
    expect(rows[1]?.textContent).toContain('pnpm tsc --noEmit')
    expect(rows[1]?.textContent).toContain('done')
    expect(screen.getByTestId('shells-view').textContent).toContain('1 running, 1 exited')
  })

  it('lists project entries without a tool event and loads directories when expanded', async () => {
    panel('core/files', { conversation: initialConversation })
    expect(await screen.findByRole('button', { name: 'README.md' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'retry.ts' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'packages' }))
    fireEvent.click(await screen.findByRole('button', { name: 'client' }))
    fireEvent.click(await screen.findByTitle('packages/client/src'))
    expect(await screen.findByRole('button', { name: 'retry.ts' })).toBeTruthy()
  })

  it('shows only the selected tab label when five tabs would overflow, and names the others by tooltip and aria-label', () => {
    const extra = [
      { plugin: 'demo', id: 'notes', order: 10, payload: { label: 'Notes' } },
      { plugin: 'demo', id: 'plan', order: 11, payload: { label: 'Plan' } },
    ]
    panel('core/review', { tabs: [...BUILTIN_PANEL_TABS, ...extra] })
    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab')
    const labels = tabs.map((tab) => ({ text: tab.querySelector('span')?.textContent, hidden: tab.querySelector('span')?.hidden, title: tab.title, name: tab.getAttribute('aria-label') }))
    expect(labels).toEqual([
      { text: 'Work', hidden: true, title: 'Work', name: 'Work, 2' },
      { text: 'Review', hidden: false, title: 'Review', name: null },
      { text: 'Files', hidden: true, title: 'Files', name: 'Files' },
      { text: 'Notes', hidden: true, title: 'Notes', name: 'Notes' },
      { text: 'Plan', hidden: true, title: 'Plan', name: 'Plan' },
    ])
  })

  it('keeps every label visible with three tabs', () => {
    panel('core/shells')
    const hidden = within(screen.getByRole('tablist')).getAllByRole('tab').map((tab) => tab.querySelector('span')?.hidden)
    expect(hidden).toEqual([false, false, false])
  })

  it('shows a plugin tab that asks for a team only on a session in one', () => {
    const tab = { plugin: 'demo', id: 'run', order: 10, payload: { label: 'Run', visibleFor: 'team' } }
    const alone = panel('core/shells', { tabs: [...BUILTIN_PANEL_TABS, tab] })
    expect(within(screen.getByRole('tablist')).queryByRole('tab', { name: /Run/ })).toBeNull()
    alone.unmount()
    const root = { id: SessionId.parse('main'), agent: 'claude', title: 'Run', status: 'idle', depth: 0, createdAt: '2026-11-23T10:00:00.000Z', children: [{ id: SessionId.parse('role'), agent: 'fake', title: 'Role', status: 'idle', depth: 1, createdAt: '2026-11-23T10:00:01.000Z', children: [] }] } satisfies TeamNode
    panel('core/shells', { tabs: [...BUILTIN_PANEL_TABS, tab], comms: { sessionId: 'main', sessions: [], teams: [root], messages: [] } })
    expect(within(screen.getByRole('tablist')).getByRole('tab', { name: /Run/ })).toBeTruthy()
  })

  it('reports tab clicks and the close button', () => {
    const onSelectTab = vi.fn()
    const onClose = vi.fn()
    panel('core/shells', { onSelectTab, onClose })
    fireEvent.click(screen.getByRole('tab', { name: /Review/ }))
    expect(onSelectTab).toHaveBeenCalledExactlyOnceWith('core/review')
    fireEvent.click(screen.getByRole('button', { name: 'Close side panel' }))
    expect(onClose).toHaveBeenCalledOnce()
  })
})
