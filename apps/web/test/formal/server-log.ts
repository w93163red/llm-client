import fc from 'fast-check'
import { TranscriptEvent } from '@mishu/protocol'
import type { EventDraft } from '@mishu/protocol'
import { knownHistory, UpdateMapper } from '../../../../plugins/acp-runtime/src/mapper.ts'
import { conversationReducer, initialConversation } from '../../src/conversation/reducer.ts'
import type { ConversationState } from '../../src/conversation/reducer.ts'

export type SessionUpdate = Parameters<UpdateMapper['map']>[0]
type ToolStatus = 'pending' | 'in_progress' | 'completed' | 'failed'

export type Step =
  | { readonly type: 'chunk'; readonly kind: 'message' | 'thought'; readonly key: string; readonly text: string }
  | { readonly type: 'tool'; readonly via: 'tool_call' | 'tool_call_update'; readonly toolCallId: string; readonly status: ToolStatus }

export interface Turn {
  readonly prompt: string
  readonly steps: readonly Step[]
  readonly outcome: 'end_turn' | 'cancelled' | 'fail'
  readonly stopAfter: number
  readonly restartBefore: boolean
}

export function delivered(turn: Turn): readonly Step[] {
  return turn.steps.slice(0, turn.stopAfter)
}

export interface Shape {
  readonly messageIds: boolean
  readonly thoughts: 'none' | 'with-ids' | 'anonymous'
  readonly interleaveMessages: boolean
  readonly restarts: boolean
}

export interface Script {
  readonly shape: Shape
  readonly turns: readonly Turn[]
}

export interface ServerLog {
  readonly events: readonly TranscriptEvent[]
  readonly turnEnds: readonly number[]
}

function merge<T>(lanes: readonly (readonly T[])[], picks: readonly number[]): T[] {
  const queues = lanes.filter((lane) => lane.length > 0).map((lane) => [...lane])
  const out: T[] = []
  let n = 0
  while (queues.length > 0) {
    const index = (picks[n] ?? 0) % queues.length
    n++
    const queue = queues[index] ?? []
    const item = queue.shift()
    if (item !== undefined) out.push(item)
    if (queue.length === 0) queues.splice(index, 1)
  }
  return out
}

function chunks(kind: 'message' | 'thought', key: string): fc.Arbitrary<Step[]> {
  return fc
    .integer({ min: 1, max: 3 })
    .map((count) => Array.from({ length: count }, (_, i): Step => ({ type: 'chunk', kind, key, text: `${key}#${String(i)} ` })))
}

function lanesOf(kind: 'message' | 'thought', prefix: string, max: number): fc.Arbitrary<Step[][]> {
  return fc
    .integer({ min: 0, max })
    .chain((count) => fc.tuple(...Array.from({ length: count }, (_, i) => chunks(kind, `${prefix}${String(i)}`))))
}

function toolLane(toolCallId: string): fc.Arbitrary<Step[]> {
  return fc.array(
    fc.record({
      via: fc.constantFrom('tool_call' as const, 'tool_call_update' as const),
      status: fc.constantFrom<ToolStatus>('pending', 'in_progress', 'completed', 'failed'),
    }),
    { minLength: 1, maxLength: 3 },
  ).map((updates) => updates.map(({ via, status }): Step => ({ type: 'tool', via, toolCallId, status })))
}

function turnArbitrary(t: number, shape: Shape): fc.Arbitrary<Turn> {
  const thoughtMax = shape.thoughts === 'none' ? 0 : shape.thoughts === 'with-ids' ? 2 : 1
  return fc
    .record({
      messages: lanesOf('message', `m${String(t)}.`, shape.messageIds ? 2 : 1),
      thoughts: lanesOf('thought', `r${String(t)}.`, thoughtMax),
      tools: fc.integer({ min: 0, max: 2 }).chain((count) => fc.tuple(...Array.from({ length: count }, (_, j) => toolLane(`c${String(t)}.${String(j)}`)))),
      picks: fc.array(fc.nat({ max: 7 }), { maxLength: 30 }),
      outcome: fc.constantFrom('end_turn' as const, 'cancelled' as const, 'fail' as const),
      stopPick: fc.nat({ max: 40 }),
      restartBefore: shape.restarts && t > 0 ? fc.boolean() : fc.constant(false),
    })
    .map(({ messages, thoughts, tools, picks, outcome, stopPick, restartBefore }) => {
      const messageLanes = shape.interleaveMessages ? messages : [messages.flat()]
      const steps = merge([...messageLanes, ...thoughts, ...tools], picks)
      const stopAfter = outcome === 'cancelled' ? stopPick % (steps.length + 1) : steps.length
      return { prompt: `prompt ${String(t)}`, steps, outcome, stopAfter, restartBefore }
    })
}

export function scriptArbitrary(shape: Shape): fc.Arbitrary<Script> {
  return fc
    .integer({ min: 1, max: 4 })
    .chain((count) => fc.tuple(...Array.from({ length: count }, (_, t) => turnArbitrary(t, shape))))
    .map((turns) => ({ shape, turns }))
}

export function updateOf(step: Step, shape: Shape): SessionUpdate {
  if (step.type === 'tool') {
    return step.via === 'tool_call'
      ? { sessionUpdate: 'tool_call', toolCallId: step.toolCallId, title: step.toolCallId, kind: 'read', status: step.status }
      : { sessionUpdate: 'tool_call_update', toolCallId: step.toolCallId, status: step.status }
  }
  const named = step.kind === 'message' ? shape.messageIds : shape.thoughts === 'with-ids'
  return {
    sessionUpdate: step.kind === 'message' ? 'agent_message_chunk' : 'agent_thought_chunk',
    content: { type: 'text', text: step.text },
    ...(named ? { messageId: step.key } : {}),
  }
}

export const BASE = Date.parse('2026-11-11T00:00:00.000Z')

export function serverLog(script: Script): ServerLog {
  const { shape } = script
  const events: TranscriptEvent[] = []
  const turnEnds: number[] = []
  let clock = 0
  const append = (drafts: readonly EventDraft[]) => {
    for (const draft of drafts) {
      clock++
      events.push(TranscriptEvent.parse({ ...draft, seq: events.length + 1, ts: new Date(BASE + clock * 1000).toISOString() }))
    }
  }
  let mapper = new UpdateMapper(() => clock)
  script.turns.forEach((turn, t) => {
    if (turn.restartBefore) {
      mapper = new UpdateMapper(() => clock)
      mapper.startReplay(knownHistory(events))
      for (const past of script.turns.slice(0, t)) {
        append(mapper.map({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: past.prompt }, ...(shape.messageIds ? { messageId: `u-${past.prompt}` } : {}) }))
        for (const step of delivered(past)) append(mapper.map(updateOf(step, shape)))
      }
      append(mapper.endReplay())
    }
    append([{ kind: 'user', id: `user-${String(t)}`, text: turn.prompt, images: [] }, { kind: 'status', status: { state: 'running' } }])
    for (const step of delivered(turn)) append(mapper.map(updateOf(step, shape)))
    append(turn.outcome === 'fail' ? mapper.failTurn('scripted failure', 'prompt') : mapper.finishTurn(turn.outcome))
    turnEnds.push(events.length)
  })
  return { events, turnEnds }
}

export function fold(events: readonly TranscriptEvent[]): ConversationState {
  return events.reduce<ConversationState>((state, event) => conversationReducer(state, { type: 'event', event }), initialConversation)
}

function describeEvent(event: TranscriptEvent): string {
  switch (event.kind) {
    case 'assistant.delta':
    case 'assistant':
    case 'reasoning.delta':
      return `${event.messageId} ${JSON.stringify(event.text)}`
    case 'tool.start':
      return event.toolCallId
    case 'tool.update':
      return `${event.toolCallId} ${event.status}`
    case 'tool.end':
      return `${event.toolCallId} ok=${String(event.ok)}`
    case 'status':
      return event.status.state === 'idle' ? `idle ${event.status.stopReason}` : 'running'
    case 'user':
      return JSON.stringify(event.text)
    case 'error':
      return JSON.stringify(event.message)
    default:
      return ''
  }
}

export function narrate(events: readonly TranscriptEvent[]): string {
  return events.map((event) => `  #${String(event.seq)} ${event.kind} ${describeEvent(event)}`).join('\n')
}
