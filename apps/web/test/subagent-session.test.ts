import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TranscriptEvent } from '@mishu/protocol'
import { deriveAgentWork } from '../src/conversation/agent-work.ts'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { subagentOwner, subagentSession } from '../src/conversation/subagent-session.ts'
import { segmentBlocks, workStatus } from '../src/conversation/work.ts'

const TS = '2026-11-20T10:00:00.000Z'

function replay(...bodies: Record<string, unknown>[]): ConversationState {
  return bodies.reduce<ConversationState>((state, body, seq) => conversationReducer(state, { type: 'event', event: TranscriptEvent.parse({ seq, ts: TS, ...body }) }), initialConversation)
}

function realSession(): ConversationState {
  const lines = readFileSync(new URL('fixtures/subagent-session.events.jsonl', import.meta.url), 'utf8').trim().split('\n')
  return lines.reduce<ConversationState>((state, line) => conversationReducer(state, { type: 'event', event: TranscriptEvent.parse(JSON.parse(line)) }), initialConversation)
}

const TASK = 'toolu_013emLN1cQWKTgJyekk9sh8i'
const NESTED = 'toolu_01JG4DycwFzWAwh1uNDvDsH9'
const FAILED_STEP = 'toolu_017kXgPak7H2ukDXTX4ZrfLF'

const task = (id: string, input: Record<string, unknown> = { subagent_type: 'Explore', description: 'Find the routes', prompt: 'Find every route.' }) => ({ kind: 'tool.start', toolCallId: id, title: 'Task', toolKind: 'think', rawInput: input })
const inside = (parentToolCallId: string, body: Record<string, unknown>) => ({ ...body, parentToolCallId })
const tool = (toolCallId: string, toolKind = 'read', title = toolKind) => ({ kind: 'tool.start', toolCallId, title, toolKind, rawInput: {} })
const end = (toolCallId: string, ok = true) => ({ kind: 'tool.end', toolCallId, ok, output: '', fullOutputLength: 0, durationMs: 5 })
const say = (messageId: string, text: string) => ({ kind: 'assistant', messageId, text })

function view(state: ConversationState, id: string) {
  const session = subagentSession(state, deriveAgentWork(state), id)
  if (session === null) throw new Error('no session')
  return session
}

describe('the real Claude Code session with a background subagent', () => {
  const state = realSession()
  const segments = segmentBlocks(state.blocks)

  it('has a failed step inside the subagent, which is where the red parent group came from', () => {
    const step = state.blocks.find((block) => block.type === 'tool' && block.toolCallId === FAILED_STEP)
    expect(step).toMatchObject({ status: 'failed', parent: TASK })
  })

  it('shows the subagent as one row of its own and no group of the parent holds a failure', () => {
    const own = segments.filter((segment) => segment.kind === 'work' && segment.group.key === `tool:${TASK}`)
    expect(own).toHaveLength(1)
    for (const segment of segments) {
      if (segment.kind === 'work') expect(workStatus(segment.group, new Set(), false)).toMatchObject({ failed: 0, waiting: false })
    }
  })

  it('opens the subagent session with its prompt, its own steps and its report', () => {
    const { entry, state: inner } = view(state, TASK)
    expect(entry).toMatchObject({ label: 'pstack:poteto-agent', state: 'done', background: true })
    expect(inner.blocks[0]).toMatchObject({ type: 'user', id: `prompt:${TASK}` })
    expect(inner.blocks[0]?.type === 'user' ? inner.blocks[0].text : '').toContain('worker.md')
    expect(inner.blocks.at(-1)).toMatchObject({ type: 'assistant', streaming: false })
    expect(inner.blocks.some((block) => block.type === 'tool' && block.toolCallId === FAILED_STEP)).toBe(true)
    expect(inner.blocks.some((block) => block.type === 'tool' && block.title === 'SubagentHandback')).toBe(false)
    expect(segmentBlocks(inner.blocks).map((segment) => (segment.kind === 'work' ? segment.group.key : segment.block.type))).toContain(`tool:${NESTED}`)
    expect(entry.steps).toBe(inner.blocks.filter((block) => block.type === 'tool').length)
  })

  it('leaves the steps of the subagent out of the parent timeline', () => {
    const parentTools = segments.flatMap((segment) => (segment.kind === 'work' ? segment.group.steps : [])).filter((step) => step.type === 'tool')
    expect(parentTools.some((step) => step.toolCallId === FAILED_STEP)).toBe(false)
  })

  it('names the subagent that holds a step, for a search hit', () => {
    expect(subagentOwner(state.blocks, `tool:${FAILED_STEP}`)).toBe(TASK)
    expect(subagentOwner(state.blocks, `tool:${TASK}`)).toBeNull()
    expect(subagentOwner(state.blocks, 'tool:nothing')).toBeNull()
  })
})

describe('subagentSession', () => {
  it('is the prompt, the own steps with no parent, then the report from the hand-back', () => {
    const state = replay(
      { kind: 'status', status: { state: 'running' } },
      task('k1'),
      inside('k1', tool('c1')), inside('k1', end('c1')),
      inside('k1', say('m1', 'Found it.')),
      inside('k1', { ...tool('h1', 'other', 'SubagentHandback'), rawInput: { message: 'Routes are in router.ts.' } }),
    )
    const { entry, state: inner } = view(state, 'k1')
    expect(entry.report).toBe('Routes are in router.ts.')
    expect(inner.blocks.map((block) => (block.type === 'user' ? `user:${block.text}` : block.type === 'assistant' ? `say:${block.text}` : block.type))).toEqual(['user:Find every route.', 'tool', 'say:Found it.', 'say:Routes are in router.ts.'])
    expect(inner.run.state).toBe('running')
  })

  it('falls back to the description when the Task input has no prompt, and shows no prompt when there is neither', () => {
    expect(view(replay(task('k1', { subagent_type: 'Explore', description: 'Find the routes' })), 'k1').state.blocks[0]).toMatchObject({ type: 'user', text: 'Find the routes' })
    expect(view(replay(task('k1', { subagent_type: 'Explore' })), 'k1').state.blocks).toEqual([])
  })

  it('takes the result of a foreground Task as the report, reading the text out of a JSON array', () => {
    const state = replay(task('k1'), { kind: 'tool.end', toolCallId: 'k1', ok: true, output: JSON.stringify([{ type: 'text', text: 'Three routes.' }]), fullOutputLength: 1, durationMs: 10 })
    expect(view(state, 'k1').state.blocks.at(-1)).toMatchObject({ type: 'assistant', text: 'Three routes.' })
  })

  it('does not take the launch notice of a background Task for its report', () => {
    const state = replay(task('k1', { subagent_type: 'Explore', description: 'Watch', run_in_background: true }), { kind: 'tool.end', toolCallId: 'k1', ok: true, output: 'Async agent launched', fullOutputLength: 1, durationMs: 10 })
    expect(view(state, 'k1').state.blocks.some((block) => block.type === 'assistant')).toBe(false)
  })

  it('keeps a subagent of a subagent as a row, with its own steps behind it, and holds only the permissions of its own steps', () => {
    const request = (requestId: string, toolCallId: string) => ({ kind: 'permission.request', requestId, title: 'Run', toolCallId, options: [{ optionId: 'o', name: 'Allow', kind: 'allow_once' }] })
    const state = replay(task('k1'), task('k9'), inside('k1', task('k2')), inside('k2', tool('c1', 'execute')), inside('k9', tool('c2', 'execute')), request('p1', 'c1'), request('p2', 'c2'))
    const outer = view(state, 'k1')
    expect(outer.state.blocks.map((block) => (block.type === 'tool' ? block.toolCallId : block.type))).toEqual(['user', 'k2', 'c1'])
    expect(segmentBlocks(outer.state.blocks).map((segment) => (segment.kind === 'work' ? segment.group.key : segment.block.type))).toEqual(['user', 'tool:k2'])
    expect(outer.state.permissions.map((permission) => permission.requestId)).toEqual(['p1'])
    expect(view(state, 'k2').entry.steps).toBe(1)
  })

  it('is none for a Task that is not in the session, or a Codex subagent that has no session of its own', () => {
    const codex = replay({ kind: 'tool.start', toolCallId: 'a1', title: 'Start subagent a', toolKind: 'other', rawInput: { agentThreadId: 'th1', activityKind: 'started' } })
    expect(subagentSession(codex, deriveAgentWork(codex), 'a1')).toBeNull()
    expect(subagentSession(codex, deriveAgentWork(codex), 'none')).toBeNull()
  })
})
