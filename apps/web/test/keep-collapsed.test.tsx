import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { Transcript } from '../src/components/Transcript.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { setOpen, peekOpen } from '../src/state/disclosure.tsx'
import { eventStream } from './fixtures.ts'

const PATH = 'src/a.ts'

function replay(...bodies: Record<string, unknown>[]): ConversationState {
  const next = eventStream()
  const state = bodies.reduce<ConversationState>((acc, body) => conversationReducer(acc, { type: 'event', event: next(body) }), initialConversation)
  return conversationReducer(state, { type: 'synced' })
}

const edit = [
  { kind: 'user', id: 'u1', text: 'fix it', images: [] },
  { kind: 'status', status: { state: 'running' } },
  { kind: 'tool.start', toolCallId: 'e1', title: 'Edit', toolKind: 'edit', rawInput: { file_path: PATH } },
  { kind: 'tool.update', toolCallId: 'e1', status: 'completed', content: [{ type: 'diff', path: PATH, oldText: 'a', newText: 'b' }] },
  { kind: 'tool.end', toolCallId: 'e1', ok: true, output: '', fullOutputLength: 0, durationMs: 5 },
  { kind: 'assistant', messageId: 'a1', text: 'Done.' },
  { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
]

const read = (id: string) => [
  { kind: 'tool.start', toolCallId: id, title: 'Read', toolKind: 'read', rawInput: { path: `${id}.ts` } },
  { kind: 'tool.end', toolCallId: id, ok: true, output: '', fullOutputLength: 0, durationMs: 5 },
]
const work = [
  { kind: 'user', id: 'u1', text: 'look', images: [] },
  { kind: 'status', status: { state: 'running' } },
  { kind: 'reasoning.delta', messageId: 'r1', text: 'x'.repeat(200) },
  ...read('t1'),
  ...read('t2'),
  { kind: 'assistant', messageId: 'a1', text: 'Seen.' },
  { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
]

const props = { agent: 'claude', now: 0, onOpenShells: () => undefined, onOpenSubagent: () => undefined } as const

function show(state: ConversationState, sessionId: string) {
  return <Transcript {...props} state={state} sessionId={sessionId} key={sessionId} />
}

let runs = 0
let ns = ''
beforeEach(() => { ns = `run${String(++runs)}-` })

describe('disclosures keep the choice the user made in each session', () => {
  it('keeps a collapsed diff collapsed after switching sessions and back', () => {
    const state = replay(...edit)
    const { rerender, unmount } = render(show(state, `${ns}A`))
    const row = () => screen.getByTestId('tool-row')
    const toggle = () => within(row()).getAllByRole('button')[0] as HTMLElement
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggle())
    expect(toggle().getAttribute('aria-expanded')).toBe('false')

    rerender(show(state, `${ns}B`))
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    rerender(show(state, `${ns}A`))
    expect(toggle().getAttribute('aria-expanded')).toBe('false')

    unmount()
    render(show(state, `${ns}A`))
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
  })

  it('keeps an opened work group and reasoning row open after the transcript is remounted', () => {
    const state = replay(...work)
    const { unmount } = render(show(state, `${ns}A`))
    fireEvent.click(within(screen.getByTestId('work-group')).getAllByRole('button')[0] as HTMLElement)
    fireEvent.click(within(screen.getByTestId('reasoning-row')).getAllByRole('button')[0] as HTMLElement)
    unmount()

    render(show(state, `${ns}A`))
    expect(within(screen.getByTestId('work-group')).getAllByRole('button')[0]?.getAttribute('aria-expanded')).toBe('true')
    expect(within(screen.getByTestId('reasoning-row')).getAllByRole('button')[0]?.getAttribute('aria-expanded')).toBe('true')
  })

  it('keeps a closed work group closed and does not leak the choice into another session', () => {
    const state = replay(...work)
    const { rerender } = render(show(state, `${ns}A`))
    const header = () => within(screen.getByTestId('work-group')).getAllByRole('button')[0] as HTMLElement
    fireEvent.click(header())
    rerender(show(state, `${ns}B`))
    expect(header().getAttribute('aria-expanded')).toBe('false')
    rerender(show(state, `${ns}A`))
    expect(header().getAttribute('aria-expanded')).toBe('true')
  })
})

describe('a plan row', () => {
  it('stays open after the transcript is remounted', () => {
    const state = replay({ kind: 'status', status: { state: 'running' } }, { kind: 'plan', entries: [{ content: 'Do it', priority: 'high', status: 'pending' }] })
    const { unmount } = render(show(state, `${ns}A`))
    fireEvent.click(within(screen.getByTestId('plan-row')).getAllByRole('button')[0] as HTMLElement)
    unmount()
    render(show(state, `${ns}A`))
    expect(within(screen.getByTestId('plan-row')).getAllByRole('button')[0]?.getAttribute('aria-expanded')).toBe('true')
  })
})

describe('the disclosure store', () => {
  it('drops the oldest sessions past its limit', () => {
    for (let i = 0; i < 60; i++) setOpen(`s${String(i)}`, 'k', true)
    expect(peekOpen('s0', 'k')).toBeUndefined()
    expect(peekOpen('s59', 'k')).toBe(true)
  })
})
