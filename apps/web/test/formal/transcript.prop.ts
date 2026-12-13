import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { isRunning, tools } from '../../src/conversation/derive.ts'
import type { ConversationView } from '../../src/conversation/items.ts'
import { withReviews } from '../../src/conversation/reviews.ts'
import { segmentItems } from '../../src/conversation/work.ts'
import type { Leaf, WorkStep } from '../../src/conversation/work.ts'
import type { ReviewLogEntry } from '../../src/api/skill-review.ts'
import { TranscriptEvent } from '@mishu/protocol'
import type { EventDraft } from '@mishu/protocol'
import { framedTurns } from '../../../../plugins/acp-runtime/src/import.ts'
import { knownHistory, UpdateMapper } from '../../../../plugins/acp-runtime/src/mapper.ts'
import { viewOf } from '../conversation-view.ts'
import { BASE, delivered, narrate, scriptArbitrary, serverLog, updateOf } from './server-log.ts'
import type { Script, Shape } from './server-log.ts'

const RUNS = 400

const fold = (events: readonly TranscriptEvent[]): ConversationView => viewOf(events)

function* leaves(steps: readonly WorkStep[]): Generator<Leaf> {
  for (const step of steps) {
    if (step.type === 'subagent') {
      yield step.task
      yield* leaves(step.steps)
    } else yield step
  }
}

function said(script: Script, kind: 'message' | 'thought'): string[] {
  const texts = new Map<string, string>()
  for (const turn of script.turns) {
    for (const step of delivered(turn)) {
      if (step.type === 'chunk' && step.kind === kind) texts.set(step.key, (texts.get(step.key) ?? '') + step.text)
    }
  }
  return [...texts.values()].sort()
}

function shown(state: ConversationView, type: 'assistant' | 'reasoning'): string[] {
  const joined = new Map<string, string>()
  for (const item of state.items) if (item.type === type) joined.set(item.messageId, (joined.get(item.messageId) ?? '') + item.text)
  return [...joined.values()].sort()
}

const shapes: readonly { readonly name: string; readonly shape: Shape }[] = [
  { name: 'messages with ids, across server restarts and session/load replays', shape: { messageIds: true, thoughts: 'none', interleaveMessages: false, restarts: true } },
  { name: 'messages with ids, interleaved with each other', shape: { messageIds: true, thoughts: 'none', interleaveMessages: true, restarts: false } },
  { name: 'messages without ids, across server restarts and session/load replays', shape: { messageIds: false, thoughts: 'none', interleaveMessages: false, restarts: true } },
  { name: 'thoughts with ids, no restart', shape: { messageIds: true, thoughts: 'with-ids', interleaveMessages: false, restarts: false } },
  { name: 'thoughts with ids, across server restarts and session/load replays', shape: { messageIds: true, thoughts: 'with-ids', interleaveMessages: false, restarts: true } },
  { name: 'thoughts without ids, no restart', shape: { messageIds: true, thoughts: 'anonymous', interleaveMessages: false, restarts: false } },
]

describe.each(shapes)('transcript integrity: $name', ({ shape }) => {
  it('shows each agent message and thought exactly once, its chunks joined in order, and each prompt and tool call once', () => {
    fc.assert(
      fc.property(scriptArbitrary(shape), (script) => {
        const { events } = serverLog(script)
        const sayings = { assistant: said(script, 'message'), reasoning: said(script, 'thought') }
        for (const [index, event] of events.entries()) {
          const view = fold(events.slice(0, index + 1))
          const garbled = (['assistant', 'reasoning'] as const).flatMap((type) => shown(view, type).filter((text) => !sayings[type].some((said) => said.startsWith(text))))
          expect(garbled, `after #${String(event.seq)} a block shows text the agent never said in that order; server log:\n${narrate(events)}`).toEqual([])
        }
        const state = fold(events)
        const story = `server log:\n${narrate(events)}`
        expect(shown(state, 'assistant'), story).toEqual(said(script, 'message'))
        expect(shown(state, 'reasoning'), story).toEqual(said(script, 'thought'))
        expect(state.items.flatMap((b) => (b.type === 'user' ? [b.text] : [])), story).toEqual(script.turns.map((turn) => turn.prompt))
        const called = new Set(script.turns.flatMap((turn) => delivered(turn).flatMap((step) => (step.type === 'tool' ? [step.toolCallId] : []))))
        expect(tools(state.items).map((tool) => tool.toolCallId).sort(), story).toEqual([...called].sort())
      }),
      { numRuns: RUNS },
    )
  })
})

const everyShape: Shape = { messageIds: true, thoughts: 'with-ids', interleaveMessages: true, restarts: true }

describe('turn end', () => {
  it('leaves no tool row pending or in progress once a turn has ended, by end_turn, cancelled or failure', () => {
    fc.assert(
      fc.property(scriptArbitrary(everyShape), (script) => {
        const { events, turnEnds } = serverLog(script)
        for (const end of turnEnds) {
          const state = fold(events.slice(0, end))
          const running = tools(state.items).filter(isRunning).map((tool) => `${tool.toolCallId} ${tool.status}`)
          expect(running, `after #${String(end)}, server log:\n${narrate(events.slice(0, end))}`).toEqual([])
        }
      }),
      { numRuns: RUNS },
    )
  })

  it('shows the run idle, with the outcome of its turn, and nothing streaming once a turn has ended, by end_turn, cancelled or failure', () => {
    fc.assert(
      fc.property(scriptArbitrary(everyShape), (script) => {
        const { events, turnEnds } = serverLog(script)
        for (const [turn, end] of turnEnds.entries()) {
          const outcome = script.turns[turn]?.outcome
          const state = fold(events.slice(0, end))
          const streaming = state.items.flatMap((b) => ((b.type === 'assistant' || b.type === 'reasoning') && b.streaming ? [b.messageId] : []))
          const story = `after #${String(end)}, server log:\n${narrate(events.slice(0, end))}`
          expect(state.run, story).toEqual({ state: 'idle', stopReason: outcome === 'fail' ? 'failed' : outcome })
          expect(streaming, story).toEqual([])
        }
      }),
      { numRuns: RUNS },
    )
  })
})

describe('stop while the agent is still streaming', () => {
  it('shows the run idle and cancelled at the closing event, with nothing streaming, and none of what the agent said after the stop', () => {
    fc.assert(
      fc.property(scriptArbitrary(everyShape), (script) => {
        const { events, turnEnds } = serverLog(script)
        const state = fold(events)
        const shownText = state.items.flatMap((b) => (b.type === 'assistant' || b.type === 'reasoning' ? [b.text] : []))
        const shownTools = new Set(tools(state.items).map((tool) => tool.toolCallId))
        for (const [t, turn] of script.turns.entries()) {
          const late = turn.steps.slice(turn.stopAfter)
          if (late.length === 0) continue
          const end = turnEnds[t] ?? 0
          const atClose = fold(events.slice(0, end))
          const streaming = atClose.items.flatMap((b) => ((b.type === 'assistant' || b.type === 'reasoning') && b.streaming ? [b.messageId] : []))
          const story = `stopped turn ${String(t)} after ${String(turn.stopAfter)} of ${String(turn.steps.length)} updates, server log:\n${narrate(events)}`
          expect(atClose.run, story).toEqual({ state: 'idle', stopReason: 'cancelled' })
          expect(streaming, story).toEqual([])
          const kept = new Set(delivered(turn).flatMap((step) => (step.type === 'chunk' ? [step.text] : [])))
          for (const step of late) {
            if (step.type === 'chunk' && !kept.has(step.text)) {
              expect(shownText.filter((text) => text.includes(step.text)), `late chunk ${JSON.stringify(step.text)} is shown; ${story}`).toEqual([])
            }
          }
          const keptTools = new Set(delivered(turn).flatMap((step) => (step.type === 'tool' ? [step.toolCallId] : [])))
          for (const step of late) {
            if (step.type === 'tool' && !keptTools.has(step.toolCallId)) expect(shownTools.has(step.toolCallId), `late tool ${step.toolCallId} is shown; ${story}`).toBe(false)
          }
        }
      }),
      { numRuns: RUNS },
    )
  })
})

const reviewEntry = fc.nat({ max: 40 }).map((second): ReviewLogEntry => ({
  id: `review-${String(second)}`,
  at: new Date(BASE + second * 1000).toISOString(),
  session: 's1',
  agent: 'claude',
  title: 'Skill review',
  toolCalls: 0,
  style: 'inline',
  outcome: { kind: 'nothing', skills: [] },
  line: `review at ${String(second)}`,
  reply: '',
}))

describe('review timeline', () => {
  it('keeps every transcript block in order and places every review entry exactly once', () => {
    fc.assert(
      fc.property(scriptArbitrary(everyShape), fc.array(reviewEntry, { maxLength: 4 }), (script, entries) => {
        const state = fold(serverLog(script).events)
        const timeline = withReviews(state.items, state.turnEnds, entries)
        expect(timeline.filter((item) => item.type !== 'review')).toEqual(state.items)
        expect(timeline.flatMap((item) => (item.type === 'review' ? [item.entry] : [])).sort((a, b) => a.at.localeCompare(b.at))).toEqual(
          [...entries].sort((a, b) => a.at.localeCompare(b.at)),
        )
      }),
      { numRuns: RUNS },
    )
  })
})

describe('work grouping', () => {
  it('places every block of the timeline exactly once and in order, whatever the stream holds', () => {
    fc.assert(
      fc.property(scriptArbitrary(everyShape), (script) => {
        const state = fold(serverLog(script).events)
        const segments = segmentItems(withReviews(state.items, state.turnEnds, []))
        const flat: unknown[] = segments.flatMap((segment): unknown[] => (segment.kind === 'item' ? [segment.item] : [...leaves(segment.group.steps)]))
        expect(flat).toEqual(state.items)
        for (const segment of segments) if (segment.kind === 'work') expect(segment.group.steps.length).toBeGreaterThan(0)
      }),
      { numRuns: RUNS },
    )
  })
})

const TS = '2026-11-11T00:00:00.000Z'

describe('a branched session', () => {
  it('shows the carried turns once, then the branch marker once, then the new turns once, and attaches a checkpoint to its user message only', () => {
    fc.assert(
      fc.property(scriptArbitrary(everyShape), fc.array(fc.string({ minLength: 1, maxLength: 12 }), { minLength: 0, maxLength: 4 }), (script, fresh) => {
        const source = serverLog(script).events
        const carried = source.map((event, index) => ({ ...event, seq: index + 1, carried: true as const }))
        const firstUser = carried.find((event) => event.kind === 'user')
        const marker = { kind: 'branch' as const, seq: carried.length + 1, ts: TS, from: 'source', fromTitle: 'Source', beforeUserId: 'replaced', context: 'forked' as const, filesRestored: false }
        const later = fresh.flatMap((text, index) => [
          { kind: 'user' as const, id: `fresh-u-${String(index)}`, text, images: [], seq: 0, ts: TS },
          { kind: 'checkpoint' as const, userId: `fresh-u-${String(index)}`, snapshot: `snap-${String(index)}`, seq: 0, ts: TS },
          { kind: 'assistant' as const, messageId: `fresh-m-${String(index)}`, text: `reply ${text}`, seq: 0, ts: TS },
        ])
        const events = [...carried, marker, ...later].map((event, index) => ({ ...event, seq: index + 1 }))
        const state = fold(events)
        const story = `branched log:\n${narrate(events)}`
        const branches = state.items.flatMap((block, index) => (block.type === 'branch' ? [index] : []))
        expect(branches, story).toHaveLength(1)
        const before = state.items.slice(0, branches[0])
        expect(before.flatMap((b) => (b.type === 'user' ? [b.text] : [])), story).toEqual(script.turns.map((turn) => turn.prompt))
        expect(state.items.slice((branches[0] ?? 0) + 1).flatMap((b) => (b.type === 'user' ? [b.text] : [])), story).toEqual(fresh)
        const snapshots = state.items.flatMap((b) => (b.type === 'user' && b.snapshot === true ? [b.id] : []))
        expect(snapshots, story).toEqual(fresh.map((_, index) => `fresh-u-${String(index)}`))
        expect(firstUser === undefined || state.items.some((b) => b.type === 'user' && b.id === firstUser.id && b.snapshot !== true), story).toBe(true)
      }),
      { numRuns: RUNS },
    )
  })
})

const NOTHING_KNOWN = knownHistory([])

function replayOf(script: Script, known: ReturnType<typeof knownHistory>): EventDraft[] {
  const mapper = new UpdateMapper(() => 0)
  mapper.startReplay(known)
  const drafts: EventDraft[] = []
  script.turns.forEach((turn, t) => {
    drafts.push(...mapper.map({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: turn.prompt }, messageId: `u-${String(t)}` }))
    for (const step of delivered(turn)) drafts.push(...mapper.map(updateOf(step, script.shape)))
  })
  drafts.push(...mapper.endReplay())
  return drafts
}

describe('an imported session', () => {
  const imported = { messageIds: true, thoughts: 'with-ids', interleaveMessages: true, restarts: false } as const
  const anonymous = { messageIds: false, thoughts: 'anonymous', interleaveMessages: false, restarts: false } as const

  it.each([imported, anonymous])('shows the replayed history once and in order, every turn closed, then the marker; reopening it adds nothing', (shape) => {
    fc.assert(
      fc.property(scriptArbitrary(shape), (script) => {
        const drafts = [...framedTurns(replayOf(script, NOTHING_KNOWN)), { kind: 'imported' as const, agent: 'fake' as const, messages: script.turns.length }]
        const events = drafts.map((draft, index) => TranscriptEvent.parse({ ...draft, seq: index + 1, ts: new Date(BASE + index * 1000).toISOString() }))
        const state = fold(events)
        const story = `imported log:\n${narrate(events)}`
        expect(state.items.flatMap((b) => (b.type === 'user' ? [b.text] : [])), story).toEqual(script.turns.map((turn) => turn.prompt))
        expect(state.run, story).toEqual({ state: 'idle', stopReason: 'end_turn' })
        expect(state.turnEnds, story).toHaveLength(script.turns.length)
        expect(state.items.at(-1)?.type, story).toBe('imported')
        expect(tools(state.items).every((tool) => tool.status === 'completed' || tool.status === 'failed'), story).toBe(true)
        expect(shown(state, 'assistant'), story).toEqual(said(script, 'message'))
        expect(replayOf(script, knownHistory(events)), story).toEqual([])
      }),
      { numRuns: RUNS },
    )
  })
})
