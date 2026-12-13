import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApprovalCard } from '../src/components/ApprovalCard.tsx'
import type { ToolItem } from '../src/conversation/items.ts'
import { viewOfBodies } from './conversation-view.ts'

const view = viewOfBodies([
  { kind: 'user', id: 'u1', text: 'go', images: [] },
  { kind: 'status', status: { state: 'running' } },
  { kind: 'tool.start', toolCallId: 't1', title: 'Run rm', toolKind: 'execute', rawInput: { command: 'rm -rf x' } },
  { kind: 'permission.request', requestId: 'p1', title: 'Run rm -rf x', toolCallId: 't1', options: [{ optionId: 'a', name: 'Allow', kind: 'allow_once' }] },
])

const tool = view.items.find((item): item is ToolItem => item.type === 'tool') as ToolItem
const permission = view.permissions[0] as NonNullable<(typeof view.permissions)[number]>

describe('the approval card', () => {
  it('offers the options of the approval on the tool part, one button each, and answers with the kind', () => {
    const onAnswer = vi.fn(() => Promise.resolve())
    const withDescriptor: ToolItem = {
      ...tool,
      approval: { requestId: 'p1', approved: undefined, reason: undefined, descriptor: { title: 'Run rm -rf x', options: [{ optionId: 'a', name: 'Allow', kind: 'allow_once' }, { optionId: 'r', name: 'Reject always', kind: 'reject_always' }] } },
    }
    render(<ApprovalCard permission={permission} tool={withDescriptor} agent="claude" modeLabel={undefined} onAnswer={onAnswer} onStop={() => undefined} />)

    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Stop', 'Always reject', 'Allow once'])
    fireEvent.click(screen.getByTestId('permission-reject_always'))
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith('reject_always')
  })

  it('falls back to the pending permission for a request with no tool part', () => {
    render(<ApprovalCard permission={permission} tool={undefined} agent="claude" modeLabel="Ask before edits" onAnswer={() => Promise.resolve()} onStop={() => undefined} />)

    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Stop', 'Allow once'])
    expect(screen.getByRole('alertdialog', { name: 'Permission request' }).textContent).toContain('Ask before edits is on')
  })
})
