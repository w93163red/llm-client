import { describe, expect, it } from 'vitest'
import { TranscriptEvent } from '@mishu/protocol'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { currentStep, groupHolding, segmentBlocks, subagentLabel, workStatus, workSummary } from '../src/conversation/work.ts'
import type { Segment, WorkGroup } from '../src/conversation/work.ts'

const TS = '2026-11-20T10:00:00.000Z'

function replay(...bodies: Record<string, unknown>[]): ConversationState {
  return bodies.reduce<ConversationState>((state, body, seq) => conversationReducer(state, { type: 'event', event: TranscriptEvent.parse({ seq, ts: TS, ...body }) }), initialConversation)
}

const user = (id: string) => ({ kind: 'user', id, text: `ask ${id}`, images: [] })
const say = (messageId: string, text: string) => ({ kind: 'assistant', messageId, text })
const think = (messageId: string) => ({ kind: 'reasoning.delta', messageId, text: 'hm' })
const tool = (toolCallId: string, toolKind: string, rawInput: unknown = {}) => ({ kind: 'tool.start', toolCallId, title: toolKind, toolKind, rawInput })
const end = (toolCallId: string, ok = true) => ({ kind: 'tool.end', toolCallId, ok, output: '', fullOutputLength: 0, durationMs: 5 })

function shape(segments: readonly Segment[]): string[] {
  return segments.map((segment) => {
    if (segment.kind === 'work') return `work[${segment.group.steps.map((step) => (step.type === 'subagent' ? step.task.toolCallId : step.type === 'tool' ? step.toolCallId : step.type === 'reasoning' ? `r:${step.messageId}` : 'plan')).join(' ')}]`
    return segment.block.type === 'assistant' ? `say:${segment.block.messageId}` : segment.block.type === 'user' ? `user:${segment.block.id}` : segment.block.type
  })
}

const segmentsOf = (...bodies: Record<string, unknown>[]) => segmentBlocks(replay(...bodies).blocks)
const groupOf = (...bodies: Record<string, unknown>[]): WorkGroup => {
  const found = segmentsOf(...bodies).find((segment) => segment.kind === 'work')
  if (found?.kind !== 'work') throw new Error('no group')
  return found.group
}

describe('segmentBlocks', () => {
  it('puts the thinking and tool calls after a user message into one group', () => {
    expect(shape(segmentsOf(user('u1'), think('r1'), tool('t1', 'read'), end('t1'), tool('t2', 'execute'), end('t2'), say('a1', 'Done.')))).toEqual(['user:u1', 'work[r:r1 t1 t2]', 'say:a1'])
  })

  it('keeps short replies in their original order around tool calls', () => {
    expect(shape(segmentsOf(user('u1'), say('n1', 'Let me check the config.'), tool('t1', 'read'), end('t1'), say('n2', 'Now the tests.'), tool('t2', 'execute'), end('t2'), say('a1', 'All green.')))).toEqual([
      'user:u1', 'say:n1', 'work[t1]', 'say:n2', 'work[t2]', 'say:a1',
    ])
  })

  it('ends the group at a long text, a text with a code block or a text of several paragraphs', () => {
    const long = 'x'.repeat(400)
    expect(shape(segmentsOf(user('u1'), tool('t1', 'read'), end('t1'), say('a1', long), tool('t2', 'read'), end('t2'), tool('t3', 'read'), end('t3')))).toEqual(['user:u1', 'work[t1]', 'say:a1', 'work[t2 t3]'])
    expect(shape(segmentsOf(tool('t1', 'read'), end('t1'), say('a1', 'Plan:\n\n1. a\n2. b'), tool('t2', 'read'), end('t2')))).toEqual(['work[t1]', 'say:a1', 'work[t2]'])
    expect(shape(segmentsOf(tool('t1', 'read'), end('t1'), say('a1', '```\ncode\n```'), tool('t2', 'read'), end('t2')))).toEqual(['work[t1]', 'say:a1', 'work[t2]'])
  })

  it('keeps several short texts that sit between the same two steps in order', () => {
    expect(shape(segmentsOf(tool('t1', 'read'), end('t1'), say('n1', 'one'), say('n2', 'two'), tool('t2', 'read'), end('t2')))).toEqual(['work[t1]', 'say:n1', 'say:n2', 'work[t2]'])
  })

  it('never carries a group over a user message, so each turn has its own', () => {
    expect(shape(segmentsOf(user('u1'), tool('t1', 'read'), end('t1'), say('n1', 'ok'), user('u2'), tool('t2', 'read'), end('t2')))).toEqual(['user:u1', 'work[t1]', 'say:n1', 'user:u2', 'work[t2]'])
  })

  it('ends the group at an error', () => {
    expect(shape(segmentsOf(tool('t1', 'read'), end('t1'), { kind: 'error', message: 'boom', source: 'agent' }, tool('t2', 'read'), end('t2')))).toEqual(['work[t1]', 'error', 'work[t2]'])
  })

  it('keeps a delegation tool out of a group, so its child link stays on the page', () => {
    const assign = tool('t2', 'other', { agent: 'codex', prompt: 'look' })
    const segments = segmentsOf(tool('t1', 'read'), end('t1'), { ...assign, title: 'mishu assign' }, end('t2'), tool('t3', 'read'), end('t3'))
    expect(shape(segments)).toEqual(['work[t1]', 'work[t2]', 'work[t3]'])
  })

  it('names a group by its first step, so the key holds while later steps stream in', () => {
    const early = groupOf(think('r1'), tool('t1', 'read'))
    const later = groupOf(think('r1'), tool('t1', 'read'), end('t1'), tool('t2', 'read'))
    expect(early.key).toBe('reasoning:r1')
    expect(later.key).toBe(early.key)
  })
})

describe('workSummary', () => {
  it('counts each kind in the order it first appears', () => {
    const group = groupOf(think('r1'), tool('t1', 'read'), end('t1'), tool('t2', 'execute'), end('t2'), tool('t3', 'read'), end('t3'), tool('t4', 'edit'), end('t4'), tool('t5', 'search'), end('t5'), tool('t6', 'fetch'), end('t6'), tool('t7', 'other'), end('t7'))
    expect(workSummary(group)).toBe('Thought, read 2 files, ran 1 command, edited 1 file, ran 1 search, fetched 1 page, used 1 tool')
  })

  it('merges thinking, plans, and uses plurals', () => {
    const group = groupOf(think('r1'), tool('t1', 'execute'), end('t1'), think('r2'), tool('t2', 'execute'), end('t2'), { kind: 'plan', entries: [{ content: 'a', priority: 'high', status: 'pending' }] })
    expect(workSummary(group)).toBe('Thought, ran 2 commands, updated the plan')
  })
})

describe('workStatus', () => {
  const group = () => groupOf(tool('t1', 'read'), end('t1', false), tool('t2', 'execute'))

  it('finds a tool waiting for approval and flags no failure while a later tool is still running', () => {
    const status = workStatus(group(), new Set(['t2']), false)
    expect(status).toEqual({ waiting: true, failed: false, live: false })
  })

  it('flags the group as failed only when its last tool failed', () => {
    expect(workStatus(groupOf(tool('t1', 'read'), end('t1', false), tool('t2', 'read'), end('t2')), new Set(), false).failed).toBe(false)
    expect(workStatus(groupOf(tool('t1', 'read'), end('t1'), tool('t2', 'read'), end('t2', false)), new Set(), false).failed).toBe(true)
    expect(workStatus(groupOf(tool('t1', 'read'), end('t1', false), think('r1')), new Set(), false).failed).toBe(true)
  })

  it('is live only while the run is active and a step runs or thinks', () => {
    expect(workStatus(group(), new Set(), true).live).toBe(true)
    expect(workStatus(group(), new Set(), false).live).toBe(false)
    expect(workStatus(groupOf(tool('t1', 'read'), end('t1'), tool('t2', 'read'), end('t2')), new Set(), true).live).toBe(false)
  })

  it('does not count a shell left running in the background as live work', () => {
    const background = groupOf(tool('t1', 'execute', { command: 'npm run dev', run_in_background: true }), tool('t2', 'read'), end('t2'))
    expect(workStatus(background, new Set(), true).live).toBe(false)
  })
})

describe('currentStep', () => {
  it('names the last step with its command or path', () => {
    expect(currentStep(groupOf(tool('t1', 'read', { path: 'a.ts' }), tool('t2', 'execute', { command: 'npm test' })))).toBe('execute npm test')
    expect(currentStep(groupOf(tool('t1', 'read'), end('t1'), think('r1')))).toBe('Thinking')
  })
})

describe('groupHolding', () => {
  it('finds process anchors in their groups and leaves reply anchors outside', () => {
    const segments = segmentsOf(user('u1'), think('r1'), tool('t1', 'read'), end('t1'), say('n1', 'then'), tool('t2', 'read'), end('t2'), say('a1', 'final'))
    expect(groupHolding(segments, 'tool:t2')).toBe('tool:t2')
    expect(groupHolding(segments, 'reasoning:r1')).toBe('reasoning:r1')
    expect(groupHolding(segments, 'assistant:n1')).toBeNull()
    expect(groupHolding(segments, 'assistant:a1')).toBeNull()
    expect(groupHolding(segments, 'tool:none')).toBeNull()
  })
})

const task = (toolCallId: string, input: Record<string, unknown> = { subagent_type: 'Explore', description: 'Find the routes' }) => ({ kind: 'tool.start', toolCallId, title: 'Task', toolKind: 'think', rawInput: input })
const inside = (parentToolCallId: string, body: Record<string, unknown>) => ({ ...body, parentToolCallId })

describe('subagent nesting', () => {
  const run = [
    user('u1'),
    task('k1'),
    inside('k1', tool('c1', 'read')), inside('k1', { ...think('cr1') }),
    inside('k1', end('c1')),
    inside('k1', say('cm1', 'Found it in router.ts. '.repeat(30))),
    end('k1'),
    say('a1', 'Done.'),
  ]
  const stepsOf = (group: WorkGroup | undefined) => {
    const step = group?.steps[0]
    return step?.type === 'subagent' ? step.steps.map((s) => (s.type === 'tool' ? s.toolCallId : s.type)) : []
  }
  const groupAt = (segments: readonly Segment[], index: number) => { const segment = segments[index]; return segment?.kind === 'work' ? segment.group : undefined }

  it('keeps the steps of a subagent with its Task step, and its long text out of the parent timeline', () => {
    const segments = segmentsOf(...run)
    expect(shape(segments)).toEqual(['user:u1', 'work[k1]', 'say:a1'])
    expect(groupAt(segments, 1)?.steps[0]?.type).toBe('subagent')
    expect(stepsOf(groupAt(segments, 1))).toEqual(['c1', 'reasoning', 'assistant'])
  })

  it('puts a Task row in a group of its own, between the parent steps around it', () => {
    expect(shape(segmentsOf(user('u1'), tool('t1', 'read'), end('t1'), task('k1'), inside('k1', tool('c1', 'read')), tool('t2', 'read'), end('t2'), tool('t3', 'read'), end('t3')))).toEqual(['user:u1', 'work[t1]', 'work[k1]', 'work[t2 t3]'])
  })

  it('gives parallel subagents each their own steps, whatever the order they arrived in', () => {
    const segments = segmentsOf(user('u1'), task('k1'), task('k2'), inside('k2', tool('c2', 'execute')), inside('k1', tool('c1', 'read')), inside('k2', tool('c3', 'execute')), inside('k1', tool('c4', 'read')))
    expect(shape(segments)).toEqual(['user:u1', 'work[k1]', 'work[k2]'])
    expect(stepsOf(groupAt(segments, 1))).toEqual(['c1', 'c4'])
    expect(stepsOf(groupAt(segments, 2))).toEqual(['c2', 'c3'])
  })

  it('nests a subagent inside a subagent', () => {
    const segments = segmentsOf(task('k1'), inside('k1', task('k2')), inside('k2', tool('c1', 'read')))
    const outer = groupAt(segments, 0)?.steps[0]
    const middle = outer?.type === 'subagent' ? outer.steps[0] : undefined
    expect(middle?.type === 'subagent' ? middle.steps.map((s) => s.type) : []).toEqual(['tool'])
  })

  it('keeps a step with an unknown parent in the parent timeline, as an old log without parents reads', () => {
    expect(shape(segmentsOf(inside('gone', tool('c1', 'read')), end('c1'), tool('c2', 'read'), end('c2')))).toEqual(['work[c1 c2]'])
  })

  it('keeps a step that names itself as its parent in the timeline instead of dropping it', () => {
    expect(shape(segmentsOf(inside('t1', tool('t1', 'read')), end('t1'), tool('t2', 'read'), end('t2')))).toEqual(['work[t1 t2]'])
  })

  it('treats a Task row without steps yet as a subagent, and one with steps as one even when its name is unknown', () => {
    expect(shape(segmentsOf(task('k1'), tool('t1', 'read')))).toEqual(['work[k1]', 'work[t1]'])
    expect(shape(segmentsOf({ ...tool('k1', 'other'), title: 'Delegate' }, inside('k1', tool('c1', 'read'))))).toEqual(['work[k1]'])
  })

  it('counts a subagent in no group summary, since its row stands alone', () => {
    const group = groupOf(tool('t1', 'read'), end('t1'), task('k1'), inside('k1', tool('c1', 'execute')))
    expect(workSummary(group)).toBe('Read 1 file')
  })

  it('does not see the waiting, failed or running steps inside a subagent from a group of the parent', () => {
    const segments = segmentsOf(tool('t1', 'read'), end('t1'), task('k1'), inside('k1', tool('c1', 'read')), inside('k1', end('c1', false)), inside('k1', tool('c2', 'execute')), tool('t2', 'read'), end('t2'))
    const parent = groupAt(segments, 0)
    expect(parent === undefined ? null : workStatus(parent, new Set(['c2']), true)).toEqual({ waiting: false, failed: false, live: false })
  })

  it('finds a Task row in no group, since it stays on the page, and a step inside it in none either', () => {
    const segments = segmentsOf(user('u1'), task('k1'), inside('k1', tool('c1', 'read')), end('c1'), end('k1'))
    expect(groupHolding(segments, 'tool:c1')).toBeNull()
    expect(groupHolding(segments, 'tool:k1')).toBeNull()
  })
})

describe('workSummary for the subagent tools of Codex and Claude Code', () => {
  it('counts a Codex subagent once, by its start, and leaves out the wait and complete rows and a subagent hand-back', () => {
    const activity = (id: string, kind: string, title: string) => ({ kind: 'tool.start', toolCallId: id, title, toolKind: 'other', rawInput: { agentPath: '/root/a', activityKind: kind } })
    const group = groupOf(activity('a1', 'started', 'Start subagent a'), activity('a2', 'completed', 'Complete subagent a'), tool('t1', 'read'), { ...tool('h1', 'other'), title: 'SubagentHandback' })
    expect(workSummary(group)).toBe('Ran 1 subagent, read 1 file')
  })
})

describe('the subagent row of OpenCode', () => {
  it('is a subagent step named by its agent, and takes the steps its child session sent', () => {
    const open = { kind: 'tool.start', toolCallId: 'call_a', title: 'subagent', toolKind: 'think', rawInput: { agent: 'general', description: 'Read hello' } }
    const segments = segmentsOf(open, inside('call_a', tool('ses_B:c1', 'read')), tool('t9', 'read'))
    expect(shape(segments)).toEqual(['work[call_a]', 'work[t9]'])
    const first = segments[0]
    const step = first?.kind === 'work' ? first.group.steps[0] : undefined
    expect(step?.type === 'subagent' ? subagentLabel(step.task) : '').toBe('general')
  })
})

describe('subagent rows as the agents send them', () => {
  it('knows a Claude Code Task row by its name before its input or any step has arrived', () => {
    expect(shape(segmentsOf({ kind: 'tool.start', toolCallId: 'k1', title: 'Task', toolKind: 'think', rawInput: {} }, tool('t1', 'read')))).toEqual(['work[k1]', 'work[t1]'])
  })

  it('knows an OpenCode subagent row by its name before its child session has sent a step', () => {
    expect(shape(segmentsOf({ kind: 'tool.start', toolCallId: 'k1', title: 'subagent', toolKind: 'think', rawInput: {} }, tool('t1', 'read')))).toEqual(['work[k1]', 'work[t1]'])
  })

  it('does not take a plain thinking tool for a subagent', () => {
    expect(groupOf({ ...tool('k1', 'think'), title: 'Plan' }, tool('t1', 'read')).steps.map((step) => step.type)).toEqual(['tool', 'tool'])
  })

  it('is live while a thought streams, with no tool running', () => {
    expect(workStatus(groupOf(think('r1'), tool('t1', 'read'), end('t1')), new Set(), true).live).toBe(true)
  })

  it('counts a failed or running Task row itself, though it has no steps', () => {
    expect(workStatus(groupOf(task('k1'), end('k1', false)), new Set(), false).failed).toBe(true)
    expect(workStatus(groupOf(task('k1'), tool('t1', 'read')), new Set(['k1']), false).waiting).toBe(true)
  })
})
