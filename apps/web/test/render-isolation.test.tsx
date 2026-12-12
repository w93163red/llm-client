import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Conversation } from '../src/components/Conversation.tsx'
import type { ConversationProps } from '../src/components/Conversation.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { eventStream, NOW, summary } from './fixtures.ts'

const renders = vi.hoisted(() => ({ reply: 0, bubble: 0, tool: 0, subagent: 0 }))

vi.mock('../src/components/Markdown.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/components/Markdown.tsx')>()
  return { ...actual, Markdown: (props: Parameters<typeof actual.Markdown>[0]) => { renders.reply += 1; return actual.Markdown(props) } }
})
vi.mock('../src/components/MathText.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/components/MathText.tsx')>()
  return { ...actual, MathText: (props: Parameters<typeof actual.MathText>[0]) => { renders.bubble += 1; return actual.MathText(props) } }
})

vi.mock('../src/components/ToolRow.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/components/ToolRow.tsx')>()
  return { ...actual, ToolRow: (props: Parameters<typeof actual.ToolRow>[0]) => { renders.tool += 1; return actual.ToolRow(props) } }
})

vi.mock('../src/components/SubagentStep.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/components/SubagentStep.tsx')>()
  return { ...actual, SubagentStep: (props: Parameters<typeof actual.SubagentStep>[0]) => { renders.subagent += 1; return actual.SubagentStep(props) } }
})

const TURNS = 12

function longSession(extra: Record<string, unknown>[] = []): ConversationState {
  const next = eventStream()
  const bodies: Record<string, unknown>[] = []
  for (let i = 0; i < TURNS; i++) {
    bodies.push({ kind: 'user', id: `u${String(i)}`, text: `question ${String(i)}`, images: [] })
    bodies.push({ kind: 'assistant', messageId: `a${String(i)}`, text: `answer ${String(i)}` })
  }
  const state = [...bodies, ...extra].reduce<ConversationState>((current, body) => conversationReducer(current, { type: 'event', event: next(body) }), initialConversation)
  return conversationReducer(state, { type: 'synced' })
}

function shown(state: ConversationState, childOf: ConversationProps['childOf'] = () => undefined) {
  return (
    <Conversation
      session={summary('main', 'Long one', 'running')}
      state={state}
      childOf={childOf}
      onOpenShells={() => undefined}
      onOpenSubagent={() => undefined}
      onSend={() => Promise.resolve()}
      onStop={() => undefined}
      onAnswer={() => Promise.resolve()}
    />
  )
}

beforeEach(() => {
  renders.reply = 0
  renders.bubble = 0
  renders.tool = 0
  renders.subagent = 0
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('what a long transcript renders while something else changes', () => {
  it('renders no transcript row when a character is typed into the composer', () => {
    render(shown(longSession()))
    const [replies, bubbles] = [renders.reply, renders.bubble]
    expect(replies).toBeGreaterThanOrEqual(TURNS)
    const box = screen.getByRole('combobox', { name: 'Message' })
    for (const typed of ['h', 'he', 'hel', 'hell', 'hello']) fireEvent.change(box, { target: { value: typed } })
    expect((box as HTMLTextAreaElement).value).toBe('hello')
    expect([renders.reply, renders.bubble]).toEqual([replies, bubbles])
  })

  it('renders no transcript row on a clock tick, and still counts the working time up', () => {
    render(shown(longSession([{ kind: 'status', status: { state: 'running' } }])))
    const [replies, bubbles] = [renders.reply, renders.bubble]
    const before = screen.getByTestId('working-row').textContent
    act(() => { vi.advanceTimersByTime(5000) })
    expect(screen.getByTestId('working-row').textContent).not.toBe(before)
    expect([renders.reply, renders.bubble]).toEqual([replies, bubbles])
  })

  it('renders only the reply that grew when the agent streams another delta', () => {
    const base = longSession([{ kind: 'status', status: { state: 'running' } }, { kind: 'assistant.delta', messageId: 'live', text: 'one' }])
    const { rerender } = render(shown(base))
    const [replies, bubbles] = [renders.reply, renders.bubble]
    const grown = conversationReducer(base, { type: 'event', event: eventStream(1000)({ kind: 'assistant.delta', messageId: 'live', text: ' two' }) })
    rerender(shown(grown))
    expect(screen.getAllByTestId('assistant-text').at(-1)?.textContent).toContain('one two')
    expect([renders.reply - replies, renders.bubble - bubbles]).toEqual([1, 0])
  })

  const toolSession = (extra: Record<string, unknown>[] = []) => longSession([
    ...[1, 2, 3].flatMap((n) => [
      { kind: 'tool.start', toolCallId: `t${String(n)}`, toolKind: 'read', title: `Read file ${String(n)}`, rawInput: {} },
      { kind: 'tool.end', toolCallId: `t${String(n)}`, ok: true, output: '', fullOutputLength: 0, durationMs: 5 },
      { kind: 'assistant', messageId: `after${String(n)}`, text: `done ${String(n)}` },
    ]),
    ...extra,
  ])

  it('renders no tool row when the session list hands the transcript an equivalent childOf', () => {
    const base = toolSession()
    const { rerender } = render(shown(base))
    const tools = renders.tool
    expect(tools).toBeGreaterThan(0)
    rerender(shown(base, () => undefined))
    expect(renders.tool).toBe(tools)
  })

  it('renders only the tool row whose child link changed', () => {
    const base = toolSession()
    const link = { id: 'child', title: 'Child', agent: 'claude' } as const
    const { rerender } = render(shown(base, (id) => (id === 't2' ? link : undefined)))
    const tools = renders.tool
    rerender(shown(base, (id) => (id === 't2' ? { ...link } : undefined)))
    expect(renders.tool).toBe(tools)
    rerender(shown(base, (id) => (id === 't2' ? { ...link, title: 'Renamed' } : undefined)))
    expect(renders.tool - tools).toBe(1)
  })

  it('renders only the tool row that starts waiting for approval', () => {
    const base = toolSession()
    const { rerender } = render(shown(base))
    const tools = renders.tool
    const asking = conversationReducer(base, { type: 'event', event: eventStream(2000)({ kind: 'permission.request', requestId: 'p1', title: 'Read', toolCallId: 't2', options: [{ optionId: 'o', name: 'Allow', kind: 'allow_once' }] }) })
    rerender(shown(asking))
    expect(renders.tool - tools).toBe(1)
  })

  it('renders only the subagent row whose entry changed when the entries are derived again', () => {
    const task = (id: string) => ({ kind: 'tool.start', toolCallId: id, title: 'Task', toolKind: 'think', rawInput: { subagent_type: 'Explore', description: `Job ${id}`, run_in_background: false } })
    const closed = (id: string) => ({ kind: 'tool.update', toolCallId: id, status: 'completed', content: [], subagent: { durationMs: 3000, tokens: 10, report: 'ok' } })
    const base = longSession([task('k1'), closed('k1'), { kind: 'assistant', messageId: 'between', text: 'between' }, task('k2'), closed('k2')])
    const { rerender } = render(shown(base))
    const rows = renders.subagent
    expect(rows).toBeGreaterThanOrEqual(2)
    const more = conversationReducer(base, { type: 'event', event: eventStream(3000)({ kind: 'assistant', messageId: 'later', text: 'later' }) })
    rerender(shown(more))
    expect(renders.subagent).toBe(rows)
  })
})
