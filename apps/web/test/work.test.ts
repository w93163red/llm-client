import { describe, expect, it } from 'vitest'
import { TranscriptEvent } from '@mishu/protocol'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { currentStep, groupHolding, isNarration, segmentBlocks, workStatus, workSummary } from '../src/conversation/work.ts'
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
    if (segment.kind === 'work') return `work[${segment.group.steps.map((step) => (step.type === 'tool' ? step.toolCallId : step.type === 'reasoning' ? `r:${step.messageId}` : step.type === 'assistant' ? `say:${step.messageId}` : 'plan')).join(' ')}]`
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

  it('takes the short text between tool calls into the group and leaves the final answer outside', () => {
    expect(shape(segmentsOf(user('u1'), say('n1', 'Let me check the config.'), tool('t1', 'read'), end('t1'), say('n2', 'Now the tests.'), tool('t2', 'execute'), end('t2'), say('a1', 'All green.')))).toEqual([
      'user:u1', 'say:n1', 'work[t1 say:n2 t2]', 'say:a1',
    ])
  })

  it('ends the group at a long text, a text with a code block or a text of several paragraphs', () => {
    const long = 'x'.repeat(400)
    expect(shape(segmentsOf(user('u1'), tool('t1', 'read'), end('t1'), say('a1', long), tool('t2', 'read'), end('t2'), tool('t3', 'read'), end('t3')))).toEqual(['user:u1', 'work[t1]', 'say:a1', 'work[t2 t3]'])
    expect(shape(segmentsOf(tool('t1', 'read'), end('t1'), say('a1', 'Plan:\n\n1. a\n2. b'), tool('t2', 'read'), end('t2')))).toEqual(['work[t1]', 'say:a1', 'work[t2]'])
    expect(shape(segmentsOf(tool('t1', 'read'), end('t1'), say('a1', '```\ncode\n```'), tool('t2', 'read'), end('t2')))).toEqual(['work[t1]', 'say:a1', 'work[t2]'])
  })

  it('keeps several short texts that sit between the same two steps in order', () => {
    expect(shape(segmentsOf(tool('t1', 'read'), end('t1'), say('n1', 'one'), say('n2', 'two'), tool('t2', 'read'), end('t2')))).toEqual(['work[t1 say:n1 say:n2 t2]'])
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

describe('isNarration', () => {
  it('is a single short paragraph', () => {
    const block = (text: string) => ({ type: 'assistant' as const, messageId: 'm', text, streaming: false })
    expect(isNarration(block('Let me look.'))).toBe(true)
    expect(isNarration(block('x'.repeat(301)))).toBe(false)
    expect(isNarration(block('a\n\nb'))).toBe(false)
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

  it('counts failed tools and finds one waiting for approval', () => {
    const status = workStatus(group(), new Set(['t2']), false)
    expect(status).toEqual({ waiting: true, failed: 1, live: false })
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
  it('finds the group of a tool, a thinking step or an absorbed text by its anchor', () => {
    const segments = segmentsOf(user('u1'), think('r1'), tool('t1', 'read'), end('t1'), say('n1', 'then'), tool('t2', 'read'), end('t2'), say('a1', 'final'))
    expect(groupHolding(segments, 'tool:t2')).toBe('reasoning:r1')
    expect(groupHolding(segments, 'reasoning:r1')).toBe('reasoning:r1')
    expect(groupHolding(segments, 'assistant:n1')).toBe('reasoning:r1')
    expect(groupHolding(segments, 'assistant:a1')).toBeNull()
    expect(groupHolding(segments, 'tool:none')).toBeNull()
  })
})
