import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Conversation } from '../src/components/Conversation.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { eventStream, NOW, summary } from './fixtures.ts'

const renders = vi.hoisted(() => ({ reply: 0, bubble: 0 }))

vi.mock('../src/components/Markdown.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/components/Markdown.tsx')>()
  return { ...actual, Markdown: (props: Parameters<typeof actual.Markdown>[0]) => { renders.reply += 1; return actual.Markdown(props) } }
})
vi.mock('../src/components/MathText.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/components/MathText.tsx')>()
  return { ...actual, MathText: (props: Parameters<typeof actual.MathText>[0]) => { renders.bubble += 1; return actual.MathText(props) } }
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

function shown(state: ConversationState) {
  return (
    <Conversation
      session={summary('main', 'Long one', 'running')}
      state={state}
      childOf={() => undefined}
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
})
