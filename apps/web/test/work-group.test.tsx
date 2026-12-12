import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { TranscriptEvent } from '@mishu/protocol'
import { Transcript } from '../src/components/Transcript.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'

const TS = '2026-11-20T10:00:00.000Z'
const scrolled: Element[] = []

let sid = ''
let runs = 0

beforeEach(() => {
  sid = `s${String(++runs)}`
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
const header = (index = 0) => within(screen.getAllByTestId('work-group')[index] as HTMLElement).getAllByRole('button')[0] as HTMLElement
const TURN = [user, running, think, read('t1', 'a.ts'), done('t1'), say('n1', 'I found the config.'), run('t2', 'npm test'), done('t2'), run('t3', 'npm run lint'), done('t3'), say('a1', 'All green.'), idle]
const replies = () => screen.getAllByTestId('assistant-text').map((text) => text.textContent.trim())

describe('a turn of work in the transcript', () => {
  it('shows replies in order between closed groups with completed counts', () => {
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(...TURN)} />)

    expect(screen.getAllByTestId('work-group')).toHaveLength(2)
    expect(header().textContent).toBe('Thought, read 1 file')
    expect(header(1).textContent).toBe('Ran 2 commands')
    expect(header().getAttribute('aria-expanded')).toBe('false')
    expect(header(1).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryAllByTestId('tool-row')).toHaveLength(0)
    expect(screen.queryAllByTestId('reasoning-row')).toHaveLength(0)
    expect(replies()).toEqual(['I found the config.', 'All green.'])
  })

  it('expands and collapses process rows while both replies stay visible', () => {
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(...TURN)} />)

    fireEvent.click(header())
    expect(screen.getAllByTestId('tool-row')).toHaveLength(1)
    expect(screen.getAllByTestId('reasoning-row')).toHaveLength(1)
    fireEvent.click(header(1))
    expect(screen.getAllByTestId('tool-row')).toHaveLength(3)
    expect(replies()).toEqual(['I found the config.', 'All green.'])
    fireEvent.click(header())
    fireEvent.click(header(1))
    expect(screen.queryAllByTestId('tool-row')).toHaveLength(0)
    expect(replies()).toEqual(['I found the config.', 'All green.'])
  })

  it('keeps the open state while the stream adds steps and re-renders', () => {
    const early = replay(user, running, read('t1', 'a.ts'), done('t1'), read('t2', 'b.ts'), done('t2'))
    const { rerender } = render(<Transcript onOpenSubagent={() => undefined} {...props} state={early} sessionId={sid} />)
    fireEvent.click(header())
    expect(screen.getAllByTestId('tool-row')).toHaveLength(2)

    rerender(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), read('t2', 'b.ts'), done('t2'), run('t3', 'ls'))} sessionId={sid} />)
    expect(screen.getAllByTestId('tool-row')).toHaveLength(3)
    expect(header().getAttribute('aria-expanded')).toBe('true')
  })

  it('keeps a lone step as its own row', () => {
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), say('a1', 'Seen.'), idle)} />)

    expect(screen.queryByTestId('work-group')).toBeNull()
    expect(screen.getAllByTestId('tool-row')).toHaveLength(1)
  })

  it('shows the step that runs in the header while the turn runs, then the counts when it ends', () => {
    const { rerender } = render(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), run('t2', 'npm test'))} />)
    expect(header().textContent).toBe('Run npm test')
    expect(header().getAttribute('aria-description')).toBe('Running')
    expect(screen.getByTestId('work-group').getAttribute('data-status')).toBe('running')

    rerender(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), think)} />)
    expect(header().textContent).toBe('Thinking')

    rerender(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), run('t2', 'npm test'), done('t2'), say('a1', 'ok'), idle)} />)
    expect(header().textContent).toContain('Read 1 file, ran 1 command')
    expect(header().hasAttribute('aria-description')).toBe(false)
    expect(screen.getByTestId('work-group').getAttribute('data-status')).toBe('done')
  })
})

describe('what needs the user stays visible', () => {
  it('opens a waiting group by default and respects an explicit collapse', () => {
    const request = { kind: 'permission.request', requestId: 'p1', title: 'Run rm', toolCallId: 't2', options: [{ optionId: 'o', name: 'Allow', kind: 'allow_once' }] }
    const state = replay(user, running, read('t1', 'a.ts'), done('t1'), run('t2', 'rm -rf x'), request)
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={state} />)

    expect(header().getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByTestId('tool-row').at(-1)?.textContent).toContain('waiting for approval')
    fireEvent.click(header())
    expect(header().getAttribute('aria-expanded')).toBe('false')
    expect(header().textContent).toContain('waiting for approval')
    expect(screen.queryByTestId('tool-row')).toBeNull()
    fireEvent.click(header())
    expect(header().getAttribute('aria-expanded')).toBe('true')
  })

  it('reports a failed last command in the collapsed header and lets the user inspect it', () => {
    const steps = [user, running, read('t1', 'a.ts'), done('t1'), run('t2', 'npm test'), done('t2', false)]
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(...steps, { kind: 'error', message: 'Internal error', source: 'agent' }, { kind: 'status', status: { state: 'idle', stopReason: 'failed' } })} />)

    expect(header().getAttribute('aria-expanded')).toBe('false')
    expect(header().textContent).toContain('failed')
    fireEvent.click(header())
    expect(screen.getAllByTestId('tool-row').some((row) => row.getAttribute('data-status') === 'failed')).toBe(true)
    fireEvent.click(header())
    expect(header().getAttribute('aria-expanded')).toBe('false')
  })

  it('keeps the header quiet when the agent carried on after a failed command, and the failed row stays red inside', () => {
    const steps = [user, running, run('t1', 'rg missing'), done('t1', false), run('t2', 'npm test'), done('t2'), say('a1', 'Done.'), idle]
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(...steps)} />)

    expect(header().textContent).toBe('Ran 2 commands')
    expect(header().textContent).not.toContain('failed')
    expect(screen.getByTestId('work-group').querySelector('[data-status="failed"]')).toBeNull()
    fireEvent.click(header())
    const statuses = screen.getAllByTestId('tool-row').map((row) => row.getAttribute('data-status'))
    expect(statuses).toEqual(['failed', 'completed'])
    expect(header().textContent).not.toContain('failed')
  })

  it('does not flag a group while a command that follows a failed one still runs', () => {
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), run('t2', 'npm test'), done('t2', false), run('t3', 'npm run lint'))} />)
    expect(header().querySelector('[title]')?.textContent).toBe('Run npm run lint')
    expect(header().textContent).not.toContain('failed')
  })

  it('shows a turn error and a delegation row outside the group', () => {
    const assign = { kind: 'tool.start', toolCallId: 'd1', title: 'mishu assign', toolKind: 'other', rawInput: { agent: 'codex', prompt: 'look' } }
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), run('t2', 'ls'), done('t2'), assign, done('d1'), { kind: 'error', message: 'boom', source: 'agent' })} />)

    expect(screen.getByTestId('error-row').textContent).toContain('boom')
    expect(screen.getByText('Assign to Codex')).toBeTruthy()
    expect(screen.getAllByTestId('tool-row')).toHaveLength(1)
  })
})

describe('a search jump into a group', () => {
  const state = replay(user, running, think, read('t1', 'a.ts'), done('t1'), say('n1', 'Now the tests.'), run('t2', 'npm test'), done('t2'), run('t3', 'npm run lint'), done('t3'), say('a1', 'Done.'), idle)

  it('opens a collapsed group and lands on the tool row', () => {
    const { rerender } = render(<Transcript onOpenSubagent={() => undefined} {...props} state={state} sessionId={sid} />)
    expect(screen.queryAllByTestId('tool-row')).toHaveLength(0)

    rerender(<Transcript onOpenSubagent={() => undefined} {...props} state={state} sessionId={sid} jump={{ anchor: 'tool:t2', nonce: 1 }} />)
    expect(header(1).getAttribute('aria-expanded')).toBe('true')
    expect(scrolled.map((element) => element.getAttribute('data-anchor'))).toEqual(['tool:t2'])
  })

  it('lands on an interleaved reply while both work groups stay closed', () => {
    const { rerender } = render(<Transcript onOpenSubagent={() => undefined} {...props} state={state} sessionId={sid} />)
    rerender(<Transcript onOpenSubagent={() => undefined} {...props} state={state} sessionId={sid} jump={{ anchor: 'assistant:n1', nonce: 1 }} />)
    expect(scrolled.map((element) => element.getAttribute('data-anchor'))).toEqual(['assistant:n1'])
    expect(header().getAttribute('aria-expanded')).toBe('false')
    expect(header(1).getAttribute('aria-expanded')).toBe('false')
  })

  it('does not open a group for an anchor outside it', () => {
    const { rerender } = render(<Transcript onOpenSubagent={() => undefined} {...props} state={state} sessionId={sid} />)
    rerender(<Transcript onOpenSubagent={() => undefined} {...props} state={state} sessionId={sid} jump={{ anchor: 'assistant:a1', nonce: 1 }} />)
    expect(header().getAttribute('aria-expanded')).toBe('false')
    expect(scrolled.map((element) => element.getAttribute('data-anchor'))).toEqual(['assistant:a1'])
  })
})

const task = (id: string, type: string, description: string) => ({ kind: 'tool.start', toolCallId: id, title: 'Task', toolKind: 'think', rawInput: { subagent_type: type, description } })
const within_ = (parent: string, body: Record<string, unknown>) => ({ ...body, parentToolCallId: parent })
const rows = () => screen.getAllByTestId('subagent-step')

describe('a subagent in the transcript', () => {
  const turn = [
    user, running, task('k1', 'Explore', 'Find routes'), task('k2', 'Plan', 'Draft the plan'),
    within_('k1', read('c1', 'router.ts')), within_('k1', done('c1')), within_('k2', run('c2', 'ls')), within_('k1', read('c3', 'app.ts')), within_('k1', done('c3')), within_('k2', done('c2')),
    within_('k1', say('m1', 'Subagent notes that are long. '.repeat(20))),
    done('k1'), done('k2'), say('a1', 'All done.'), idle,
  ]

  it('is one row with its type, description, state and step count, and none of its steps', () => {
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(...turn)} />)

    expect(screen.queryByTestId('work-group')).toBeNull()
    expect(screen.queryByTestId('tool-row')).toBeNull()
    expect(rows().map((row) => row.textContent)).toEqual([expect.stringMatching(/^Explore.*Find routes.*done.*2 steps/) as unknown, expect.stringMatching(/^Plan.*Draft the plan.*done.*1 step(?!s)/) as unknown])
    expect(screen.getAllByTestId('assistant-text').map((text) => text.textContent.trim())).toEqual(['All done.'])
  })

  it('opens the subagent session when its row is clicked', () => {
    const opened: string[] = []
    render(<Transcript onOpenSubagent={(id) => { opened.push(id) }} {...props} state={replay(...turn)} />)
    fireEvent.click(rows()[1] as HTMLElement)
    expect(opened).toEqual(['k2'])
  })

  it('keeps the group of the parent collapsed when a step inside a subagent failed', () => {
    const state = replay(user, running, read('t1', 'a.ts'), done('t1'), read('t2', 'b.ts'), done('t2'), task('k1', 'Explore', 'Find'), within_('k1', run('c1', 'false')), within_('k1', done('c1', false)), say('a1', 'Done.'), idle)
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={state} />)

    expect(screen.getAllByTestId('work-group').map((group) => within(group).getAllByRole('button')[0]?.getAttribute('aria-expanded'))).toEqual(['false'])
    expect(screen.getByTestId('work-group').textContent).not.toContain('failed')
    expect(rows()).toHaveLength(1)
  })

  it('marks the collapsed parent group when its own last step failed, and not when a later step succeeded', () => {
    const { unmount } = render(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(user, running, task('k1', 'Explore', 'Find'), read('t1', 'a.ts'), done('t1'), read('t2', 'b.ts'), done('t2', false), idle)} />)
    expect(header().getAttribute('aria-expanded')).toBe('false')
    expect(header().textContent).toContain('failed')
    unmount()
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(user, running, task('k1', 'Explore', 'Find'), read('t1', 'a.ts'), done('t1', false), read('t2', 'b.ts'), done('t2'), idle)} />)
    expect(header().textContent).not.toContain('failed')
  })

  it('shows the parent as working only for its own running steps', () => {
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), run('t2', 'ls'), done('t2'), task('k1', 'Explore', 'Find'), within_('k1', run('c1', 'npm test')))} />)
    expect(header().textContent).not.toContain('npm test')
    expect(header().textContent).not.toContain('Working')
  })
})

describe('the header of a group that waits', () => {
  it('names the step awaiting approval and gives the reason the group is paused', () => {
    const request = { kind: 'permission.request', requestId: 'p1', title: 'Edit', toolCallId: 't2', options: [{ optionId: 'o', name: 'Allow', kind: 'allow_once' }] }
    const edit = { kind: 'tool.start', toolCallId: 't2', title: 'Edit notes.txt', toolKind: 'edit', rawInput: { path: 'notes.txt' } }
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), edit, request)} />)
    expect(header().querySelector('[title]')?.textContent).toBe('Edit notes.txt')
    expect(header().querySelector('[title]')?.nextElementSibling?.textContent).toBe('waiting for approval')
    expect(header().hasAttribute('aria-description')).toBe(false)
  })

  it('does not repeat the path when the title already holds it', () => {
    const edit = { kind: 'tool.start', toolCallId: 't2', title: 'Edit notes.txt', toolKind: 'edit', rawInput: { path: 'notes.txt' } }
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={replay(user, running, read('t1', 'a.ts'), done('t1'), edit)} />)
    expect(header().textContent).toBe('Edit notes.txt')
  })
})

describe('the open state of a group', () => {
  it('belongs to its session: the same tool ids in another session open closed', () => {
    const state = replay(user, running, read('t1', 'a.ts'), done('t1'), read('t2', 'b.ts'), done('t2'))
    const { rerender } = render(<Transcript onOpenSubagent={() => undefined} {...props} state={state} sessionId="a" />)
    fireEvent.click(header())
    expect(header().getAttribute('aria-expanded')).toBe('true')

    rerender(<Transcript onOpenSubagent={() => undefined} {...props} state={state} sessionId="b" />)
    expect(header().getAttribute('aria-expanded')).toBe('false')
    rerender(<Transcript onOpenSubagent={() => undefined} {...props} state={state} sessionId="a" />)
    expect(header().getAttribute('aria-expanded')).toBe('true')
  })
})
