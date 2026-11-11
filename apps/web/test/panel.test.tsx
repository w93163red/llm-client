// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMockApi } from '../src/api/mock.ts'
import { SidePanel } from '../src/components/SidePanel.tsx'
import { FALLBACK_PANEL_TABS } from '../src/components/slots.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { eventStream, NOW, summary } from './fixtures.ts'

afterEach(cleanup)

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
    <SidePanel
      api={createMockApi()}
      tabs={FALLBACK_PANEL_TABS}
      subagents={[]}
      activeTab={activeTab}
      conversation={withShellsAndEdit}
      agent="claude"
      now={NOW}
      onSelectTab={() => undefined}
      onCloseSubagent={() => undefined}
      onClose={() => undefined}
      {...over}
    />,
  )
}

describe('side panel', () => {
  it('shows one chip tab per slot entry with counts taken from the transcript', () => {
    panel('core/shells')
    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Shells2', 'Review1', 'Files'])
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
  })

  it('lists background shells with the running one open and its output', () => {
    panel('core/shells')
    const rows = screen.getAllByTestId('shell-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]?.textContent).toContain('pnpm vitest run --repeat 200')
    expect(rows[0]?.textContent).toContain('… run 63 of 200')
    expect(rows[1]?.textContent).toContain('pnpm tsc --noEmit')
    expect(rows[1]?.textContent).toContain('done')
    expect(screen.getByTestId('shells-view').textContent).toContain('1 running, 1 exited')
  })

  it('shows the edited file as a diff in Review and the touched path in Files', () => {
    const review = panel('core/review')
    expect(screen.getByTestId('review-view').textContent).toContain('1 file changed')
    expect(screen.getByTestId('review-view').textContent).toContain('+2')
    review.unmount()
    panel('core/files')
    expect(screen.getByTestId('files-view').textContent).toContain('src/retry.ts')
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

  it('renders a subagent tab with its title and a close button', () => {
    const onCloseSubagent = vi.fn()
    panel('core/shells', { subagents: [summary('c1', 'Review the retry patch', 'running', { agent: 'codex', parent: 'main' })], onCloseSubagent })
    expect(screen.getByTestId('panel-tab-subagent').textContent).toContain('Review the retry patch')
    fireEvent.click(screen.getByRole('button', { name: 'Close Review the retry patch' }))
    expect(onCloseSubagent).toHaveBeenCalledExactlyOnceWith('c1')
  })
})
