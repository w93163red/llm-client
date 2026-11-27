import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { TranscriptEvent } from '@mishu/protocol'
import { Transcript } from '../src/components/Transcript.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'

const TS = '2026-11-20T10:00:00.000Z'
const scrolled: Element[] = []

beforeEach(() => {
  scrolled.length = 0
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this) }
})

function replay(...bodies: Record<string, unknown>[]): ConversationState {
  const state = bodies.reduce<ConversationState>((acc, body, seq) => conversationReducer(acc, { type: 'event', event: TranscriptEvent.parse({ seq, ts: TS, ...body }) }), initialConversation)
  return conversationReducer(state, { type: 'synced' })
}

const user = { kind: 'user', id: 'u1', text: 'fix it', images: [] }
const running = { kind: 'status', status: { state: 'running' } }
const idle = { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } }
const think = { kind: 'reasoning.delta', messageId: 'r1', text: 'Looking at the config first.' }
const say = (messageId: string, text: string) => ({ kind: 'assistant', messageId, text })
const read = (id: string, path: string) => ({ kind: 'tool.start', toolCallId: id, title: 'Read', toolKind: 'read', rawInput: { path } })
const run = (id: string, command: string) => ({ kind: 'tool.start', toolCallId: id, title: 'Run', toolKind: 'execute', rawInput: { command } })
const done = (id: string, ok = true) => ({ kind: 'tool.end', toolCallId: id, ok, output: '', fullOutputLength: 0, durationMs: 5 })

const props = { agent: 'claude', now: 0, onOpenShells: () => undefined } as const
const header = () => within(screen.getByTestId('work-group')).getAllByRole('button')[0] as HTMLElement
const TURN = [user, running, think, say('n1', 'Let me read the config.'), read('t1', 'a.ts'), done('t1'), run('t2', 'npm test'), done('t2'), say('a1', 'All green.'), idle]

describe('a turn of work in the transcript', () => {
  it('shows one collapsed group with a summary header, then the final answer', () => {
    render(<Transcript {...props} state={replay(...TURN)} />)

    expect(screen.getAllByTestId('work-group')).toHaveLength(1)
    expect(header().textContent).toContain('Thought, read 1 file, ran 1 command')
    expect(header().getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryAllByTestId('tool-row')).toHaveLength(0)
    expect(screen.queryAllByTestId('reasoning-row')).toHaveLength(0)
    expect(screen.getAllByTestId('assistant-text').map((text) => text.textContent.trim())).toEqual(['All green.'])
  })

  it('expands to the existing rows, the short text among them, and collapses again', () => {
    render(<Transcript {...props} state={replay(...TURN)} />)

    fireEvent.click(header())
    expect(screen.getAllByTestId('tool-row')).toHaveLength(2)
    expect(screen.getAllByTestId('reasoning-row')).toHaveLength(1)
    expect(screen.getAllByTestId('assistant-text').map((text) => text.textContent.trim())).toEqual(['Let me read the config.', 'All green.'])
    fireEvent.click(header())
    expect(screen.queryAllByTestId('tool-row')).toHaveLength(0)
  })

  it('keeps the open state while the stream adds steps and re-renders', () => {
    const early = replay(user, running, read('t1', 'a.ts'), done('t1'), read('t2', 'b.ts'), done('t2'))
    const { rerender } = render(<Transcript {...props} state={early} sessionId="s" />)
    fireEvent.click(header())
    expect(screen.getAllByTestId('tool-row')).toHaveLength(2)

    rerender(<Transcript {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), read('t2', 'b.ts'), done('t2'), run('t3', 'ls'))} sessionId="s" />)
    expect(screen.getAllByTestId('tool-row')).toHaveLength(3)
    expect(header().getAttribute('aria-expanded')).toBe('true')
  })

  it('keeps a lone step as its own row', () => {
    render(<Transcript {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), say('a1', 'Seen.'), idle)} />)

    expect(screen.queryByTestId('work-group')).toBeNull()
    expect(screen.getAllByTestId('tool-row')).toHaveLength(1)
  })

  it('shows the step that runs in the header while the turn runs, then the counts when it ends', () => {
    const { rerender } = render(<Transcript {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), run('t2', 'npm test'))} />)
    expect(header().textContent).toContain('Working')
    expect(header().textContent).toContain('Run npm test')
    expect(screen.getByTestId('work-group').getAttribute('data-status')).toBe('running')

    rerender(<Transcript {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), run('t2', 'npm test'), done('t2'), say('a1', 'ok'), idle)} />)
    expect(header().textContent).toContain('Read 1 file, ran 1 command')
    expect(screen.getByTestId('work-group').getAttribute('data-status')).toBe('done')
  })
})

describe('what needs the user stays visible', () => {
  it('opens the group while a tool in it waits for approval, whatever was toggled, and keeps that tool row on screen', () => {
    const request = { kind: 'permission.request', requestId: 'p1', title: 'Run rm', toolCallId: 't2', options: [{ optionId: 'o', name: 'Allow', kind: 'allow_once' }] }
    const state = replay(user, running, read('t1', 'a.ts'), done('t1'), run('t2', 'rm -rf x'), request)
    render(<Transcript {...props} state={state} />)

    expect(header().getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(header())
    expect(header().getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByTestId('tool-row').at(-1)?.textContent).toContain('waiting for approval')
  })

  it('opens a group that holds a failed tool, marks the header, and lets the user close it', () => {
    render(<Transcript {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), run('t2', 'npm test'), done('t2', false), idle)} />)

    expect(header().getAttribute('aria-expanded')).toBe('true')
    expect(header().textContent).toContain('1 failed')
    expect(screen.getAllByTestId('tool-row').some((row) => row.getAttribute('data-status') === 'failed')).toBe(true)
    fireEvent.click(header())
    expect(header().getAttribute('aria-expanded')).toBe('false')
  })

  it('shows a turn error and a delegation row outside the group', () => {
    const assign = { kind: 'tool.start', toolCallId: 'd1', title: 'mishu assign', toolKind: 'other', rawInput: { agent: 'codex', prompt: 'look' } }
    render(<Transcript {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), run('t2', 'ls'), done('t2'), assign, done('d1'), { kind: 'error', message: 'boom', source: 'agent' })} />)

    expect(screen.getByTestId('error-row').textContent).toContain('boom')
    expect(screen.getByText('Assign to Codex')).toBeTruthy()
    expect(screen.getAllByTestId('tool-row')).toHaveLength(1)
  })
})

describe('a search jump into a group', () => {
  const state = replay(user, running, think, read('t1', 'a.ts'), done('t1'), say('n1', 'Now the tests.'), run('t2', 'npm test'), done('t2'), say('a1', 'Done.'), idle)

  it('opens a collapsed group and lands on the tool row', () => {
    const { rerender } = render(<Transcript {...props} state={state} sessionId="s" />)
    expect(screen.queryAllByTestId('tool-row')).toHaveLength(0)

    rerender(<Transcript {...props} state={state} sessionId="s" jump={{ anchor: 'tool:t2', nonce: 1 }} />)
    expect(header().getAttribute('aria-expanded')).toBe('true')
    expect(scrolled.map((element) => element.getAttribute('data-anchor'))).toEqual(['tool:t2'])
  })

  it('does the same for a text the group took in', () => {
    const { rerender } = render(<Transcript {...props} state={state} sessionId="s" />)
    rerender(<Transcript {...props} state={state} sessionId="s" jump={{ anchor: 'assistant:n1', nonce: 1 }} />)
    expect(scrolled.map((element) => element.getAttribute('data-anchor'))).toEqual(['assistant:n1'])
  })

  it('does not open a group for an anchor outside it', () => {
    const { rerender } = render(<Transcript {...props} state={state} sessionId="s" />)
    rerender(<Transcript {...props} state={state} sessionId="s" jump={{ anchor: 'assistant:a1', nonce: 1 }} />)
    expect(header().getAttribute('aria-expanded')).toBe('false')
    expect(scrolled.map((element) => element.getAttribute('data-anchor'))).toEqual(['assistant:a1'])
  })
})
