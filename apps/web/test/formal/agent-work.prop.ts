import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { TranscriptEvent } from '@mishu/protocol'
import type { EventDraft } from '@mishu/protocol'
import { UpdateMapper } from '../../../../plugins/acp-runtime/src/mapper.ts'
import { deriveAgentWork } from '../../src/conversation/agent-work.ts'
import { conversationReducer, initialConversation } from '../../src/conversation/reducer.ts'
import { BASE } from './server-log.ts'

type SessionUpdate = Parameters<UpdateMapper['map']>[0]
type Status = 'pending' | 'in_progress' | 'completed'

type Op =
  | { readonly type: 'plan'; readonly statuses: readonly Status[] }
  | { readonly type: 'todo'; readonly statuses: readonly Status[] }
  | { readonly type: 'task'; readonly background: boolean }
  | { readonly type: 'finish'; readonly task: number; readonly ok: boolean }
  | { readonly type: 'child'; readonly task: number }
  | { readonly type: 'handback'; readonly task: number }

interface TurnScript {
  readonly ops: readonly Op[]
  readonly outcome: 'end_turn' | 'cancelled' | 'fail'
}

const statuses = fc.array(fc.constantFrom<Status>('pending', 'in_progress', 'completed'), { minLength: 0, maxLength: 4 })

const op: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ type: fc.constant('plan' as const), statuses }),
  fc.record({ type: fc.constant('todo' as const), statuses }),
  fc.record({ type: fc.constant('task' as const), background: fc.boolean() }),
  fc.record({ type: fc.constant('finish' as const), task: fc.nat({ max: 3 }), ok: fc.boolean() }),
  fc.record({ type: fc.constant('child' as const), task: fc.nat({ max: 3 }) }),
  fc.record({ type: fc.constant('handback' as const), task: fc.nat({ max: 3 }) }),
)

const turns = fc.array(
  fc.record({ ops: fc.array(op, { maxLength: 12 }), outcome: fc.constantFrom('end_turn' as const, 'cancelled' as const, 'fail' as const) }),
  { minLength: 1, maxLength: 3 },
)

const entries = (list: readonly Status[]) => list.map((status, i) => ({ content: `item ${String(i)}`, priority: 'medium' as const, status }))

function build(script: readonly TurnScript[]) {
  const events: TranscriptEvent[] = []
  let clock = 0
  const append = (drafts: readonly EventDraft[]) => {
    for (const draft of drafts) {
      clock++
      events.push(TranscriptEvent.parse({ ...draft, seq: events.length + 1, ts: new Date(BASE + clock * 1000).toISOString() }))
    }
  }
  const mapper = new UpdateMapper(() => clock)
  let tasks = 0
  script.forEach((turn, t) => {
    append([{ kind: 'status', status: { state: 'running' } }])
    const idOf = (n: number) => (tasks === 0 ? undefined : `k${String(n % tasks)}`)
    turn.ops.forEach((step, i) => {
      const updates: SessionUpdate[] = []
      const parentId = 'task' in step ? idOf(step.task) : undefined
      if (step.type === 'plan') updates.push({ sessionUpdate: 'plan', entries: entries(step.statuses) })
      else if (step.type === 'todo') {
        updates.push({ sessionUpdate: 'tool_call', toolCallId: `w${String(t)}.${String(i)}`, title: 'todowrite', kind: 'other', status: 'completed', rawInput: { todos: step.statuses.map((status, n) => ({ content: `item ${String(n)}`, status })) } })
      } else if (step.type === 'task') {
        const id = `k${String(tasks++)}`
        updates.push({ sessionUpdate: 'tool_call', toolCallId: id, title: 'Task', kind: 'think', status: 'pending', rawInput: {} })
        updates.push({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'in_progress', rawInput: { subagent_type: 'Explore', description: `task ${id}`, run_in_background: step.background } })
      } else if (parentId !== undefined && step.type === 'finish') {
        updates.push({ sessionUpdate: 'tool_call_update', toolCallId: parentId, status: step.ok ? 'completed' : 'failed' })
      } else if (parentId !== undefined) {
        const stamp = { _meta: { claudeCode: { parentToolUseId: parentId } } }
        const title = step.type === 'handback' ? 'SubagentHandback' : 'Read a.ts'
        updates.push({ sessionUpdate: 'tool_call', toolCallId: `c${String(t)}.${String(i)}`, title, kind: 'read', status: 'completed', rawInput: step.type === 'handback' ? { message: 'done' } : {}, ...stamp })
      }
      for (const update of updates) append(mapper.map(update))
    })
    if (turn.outcome === 'fail') append(mapper.failTurn('boom', 'agent'))
    else append(mapper.finishTurn(turn.outcome))
  })
  return { state: events.reduce((state, event) => conversationReducer(state, { type: 'event', event }), initialConversation), last: script.at(-1)?.outcome }
}

describe('the agent work views over the real mapper and reducer', () => {
  it('keeps every subagent once, a running one open-ended and a finished one closed, and the task list contiguous', () => {
    fc.assert(
      fc.property(turns, (script) => {
        const { state } = build(script)
        const work = deriveAgentWork(state)
        expect(new Set(work.subagents.map((entry) => entry.id)).size).toBe(work.subagents.length)
        for (const entry of work.subagents) {
          expect(entry.state === 'running').toBe(entry.endedAt === null)
          expect(entry.state === 'running').toBe(entry.durationMs === null)
          expect(entry.steps).toBeGreaterThanOrEqual(0)
        }
        expect(work.tasks?.map((task) => task.index)).toEqual(work.tasks?.map((_, i) => i))
        expect(deriveAgentWork(state)).toEqual(work)
      }),
      { numRuns: 300 },
    )
  })

  it('shows nothing as running or in progress once the last turn was cancelled', () => {
    fc.assert(
      fc.property(turns, (script) => {
        const cancelled = [...script.slice(0, -1), { ...script.at(-1), outcome: 'cancelled' as const } as TurnScript]
        const { state } = build(cancelled)
        const work = deriveAgentWork(state)
        expect(work.subagents.filter((entry) => entry.state === 'running')).toEqual([])
        expect((work.tasks ?? []).filter((task) => task.status === 'in_progress')).toEqual([])
      }),
      { numRuns: 300 },
    )
  })

  it('shows a foreground subagent that is still open when its turn ended normally as done and one that failed as failed', () => {
    fc.assert(
      fc.property(turns, (script) => {
        const ended = [...script.slice(0, -1), { ...script.at(-1), outcome: 'end_turn' as const } as TurnScript]
        const { state } = build(ended)
        const foreground = deriveAgentWork(state).subagents.filter((entry) => !entry.background)
        expect(foreground.every((entry) => entry.state !== 'running')).toBe(true)
      }),
      { numRuns: 300 },
    )
  })
})
