import { describe, expect, it } from 'vitest'
import { SessionId } from '@mishu/protocol'
import type { LiveStatus, TeamNode } from '@mishu/protocol'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import { childLinks, delegationOf, taskElapsedSeconds, taskSummary, teamOf, tasksOf, waitingCount } from '../src/sessions/comms.ts'
import { eventStream, NOW } from './fixtures.ts'

const iso = (agoSeconds: number) => new Date(NOW - agoSeconds * 1000).toISOString()

function node(id: string, status: LiveStatus, over: Partial<TeamNode> = {}): TeamNode {
  return { id: SessionId.parse(id), agent: 'codex', title: `Title ${id}`, status, depth: 1, createdAt: iso(300), children: [], ...over }
}

const lead = node('lead', 'running', {
  agent: 'claude',
  depth: 0,
  children: [
    node('review', 'running', { via: 'handoff', prompt: 'Review the patch' }),
    node('timers', 'idle', { via: 'assign', prompt: 'Find timers', endedAt: iso(240) }),
    node('timers-again', 'failed', { via: 'assign', prompt: 'Find timers' }),
    node('deep', 'needs-permission', { depth: 2, via: 'assign', prompt: 'Inner' }),
  ],
})

describe('delegationOf', () => {
  it.each([
    ['mcp handoff', 'handoff'],
    ['mcp__mishu-agent-comms__assign', 'assign'],
    ['mishu-agent-comms - handoff (MCP)', 'handoff'],
  ])('reads the mode from the tool title %s', (title, via) => {
    expect(delegationOf({ title, rawInput: { agent: 'codex', prompt: 'p' } })).toEqual({ via, prompt: 'p' })
  })

  it('ignores a tool that only has a similar name or lacks the task arguments', () => {
    expect(delegationOf({ title: 'Reassign', rawInput: { agent: 'codex', prompt: 'p' } })).toBeNull()
    expect(delegationOf({ title: 'mcp handoff', rawInput: { command: 'ls' } })).toBeNull()
    expect(delegationOf({ title: 'mcp handoff', rawInput: null })).toBeNull()
  })
})

describe('team helpers', () => {
  it('finds the tree a session belongs to, at any depth, and lists every delegated session below the root', () => {
    const teams = [lead]
    expect(teamOf(teams, 'deep')?.id).toBe('lead')
    expect(teamOf(teams, 'elsewhere')).toBeNull()
    expect(tasksOf(lead).map((task) => task.id)).toEqual(['review', 'timers', 'timers-again', 'deep'])
  })

  it('summarizes states in a fixed order and skips empty ones', () => {
    expect(taskSummary(tasksOf(lead))).toBe('1 running, 1 waiting for approval, 1 failed, 1 done')
    expect(taskSummary([])).toBe('No delegated work yet')
  })

  it('measures a running task from its creation and a finished one up to its end', () => {
    expect(taskElapsedSeconds(node('r', 'running'), NOW)).toBe(300)
    expect(taskElapsedSeconds(node('d', 'idle', { endedAt: iso(240) }), NOW)).toBe(60)
    expect(taskElapsedSeconds(node('x', 'idle'), NOW)).toBeNull()
  })

  it('counts messages still waiting to be delivered', () => {
    const message = (state: 'queued' | 'blocked' | 'delivered', to: string) => ({
      id: `${state}-${to}`, from: SessionId.parse('a'), to: SessionId.parse(to), kind: 'message' as const, text: 't', state, createdAt: iso(1),
    })
    expect(waitingCount([message('queued', 'me'), message('blocked', 'me'), message('delivered', 'me')])).toBe(2)
  })
})

describe('childLinks', () => {
  const next = eventStream()
  const call = (id: string, title: string, rawInput: unknown) => conversationReducer(initialConversation, { type: 'event', event: next({ kind: 'tool.start', toolCallId: id, title, toolKind: 'other', rawInput }) }).blocks[0]

  it('matches each handoff or assign row to the child with the same mode and prompt, one row per child', () => {
    const blocks = [
      call('t0', 'mcp handoff', { agent: 'codex', prompt: 'Find timers' }),
      call('t1', 'mcp assign', { agent: 'codex', prompt: 'Find timers' }),
      call('t2', 'mcp assign', { agent: 'codex', prompt: 'Find timers' }),
      call('t3', 'mcp handoff', { agent: 'codex', prompt: 'Review the patch' }),
      call('t4', 'mcp handoff', { agent: 'codex', prompt: 'Review the patch' }),
      call('t5', 'Read', { file_path: 'a.ts' }),
    ].flatMap((block) => (block === undefined ? [] : [block]))

    expect([...childLinks(blocks, 'lead', [lead])]).toEqual([
      ['t1', 'timers'],
      ['t2', 'timers-again'],
      ['t3', 'review'],
    ])
  })

  it('links nothing when the session is not in a team', () => {
    expect(childLinks([], 'lead', []).size).toBe(0)
  })
})
