import { describe, expect, it } from 'vitest'
import { currentTask, deriveAgentWork, openTasks, runningSubagents } from '../src/conversation/agent-work.ts'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import { eventStream } from './fixtures.ts'

const at = (second: number) => `2026-11-10T12:00:${String(second).padStart(2, '0')}.000Z`

function derive(bodies: Record<string, unknown>[]) {
  const next = eventStream()
  const state = bodies.reduce((current, body) => conversationReducer(current, { type: 'event', event: next(body) }), initialConversation)
  return deriveAgentWork(state)
}

const plan = (statuses: string[], second = 1, extra: Record<string, unknown> = {}) => ({
  kind: 'plan',
  ts: at(second),
  entries: statuses.map((status, i) => ({ content: `item ${String(i)}`, priority: 'medium', status })),
  ...extra,
})
const idle = (stopReason: string, second: number) => ({ kind: 'status', ts: at(second), status: { state: 'idle', stopReason } })
const running = (second: number) => ({ kind: 'status', ts: at(second), status: { state: 'running' } })
const task = (id: string, second: number, input: Record<string, unknown> = { subagent_type: 'Explore', description: 'Find the routes' }) => ({ kind: 'tool.start', ts: at(second), toolCallId: id, title: 'Task', toolKind: 'think', rawInput: input })
const child = (id: string, parent: string, second: number, title = 'Read a.ts') => ({ kind: 'tool.start', ts: at(second), toolCallId: id, title, toolKind: 'read', rawInput: {}, parentToolCallId: parent })
const end = (id: string, second: number, ok = true, durationMs = 1000) => ({ kind: 'tool.end', ts: at(second), toolCallId: id, ok, output: '', fullOutputLength: 0, durationMs })
const facts = (id: string, second: number, subagent: Record<string, unknown>) => ({ kind: 'tool.update', ts: at(second), toolCallId: id, status: 'in_progress', content: [], subagent })

describe('the task list', () => {
  it('is the latest plan of the main agent, each item by its index', () => {
    const work = derive([plan(['pending', 'pending']), plan(['completed', 'in_progress'], 2)])
    expect(work.tasks).toEqual([
      { index: 0, content: 'item 0', status: 'completed' },
      { index: 1, content: 'item 1', status: 'in_progress' },
    ])
    expect(openTasks(work.tasks)).toBe(1)
    expect(currentTask(work.tasks)?.content).toBe('item 1')
  })

  it('ignores the plan of a subagent', () => {
    const work = derive([task('k1', 1), plan(['in_progress'], 2, { parentToolCallId: 'k1' })])
    expect(work.tasks).toBeNull()
  })

  it('is null when the agent sent no plan, and an empty plan counts as none', () => {
    expect(derive([running(1)])).toEqual({ tasks: null, subagents: [] })
    expect(derive([plan([])]).tasks).toBeNull()
  })

  it('shows an in-progress item as stopped when the turn it belongs to was cancelled, and keeps done and pending items', () => {
    const work = derive([running(0), plan(['completed', 'in_progress', 'pending']), idle('cancelled', 3)])
    expect(work.tasks?.map((entry) => entry.status)).toEqual(['completed', 'stopped', 'pending'])
  })

  it('does not mark an item stopped when a later turn updated the plan after an earlier cancel', () => {
    const work = derive([running(0), plan(['in_progress', 'pending']), idle('cancelled', 3), running(4), plan(['in_progress', 'pending'], 5)])
    expect(work.tasks?.map((entry) => entry.status)).toEqual(['in_progress', 'pending'])
  })

  it('shows an item left in progress by an earlier turn as stopped when a later turn is cancelled before it updated the plan', () => {
    const work = derive([running(0), plan(['in_progress']), idle('end_turn', 2), running(3), idle('cancelled', 4)])
    expect(work.tasks?.map((entry) => entry.status)).toEqual(['stopped'])
  })

  it('keeps an in-progress item as it is when the turn ended normally', () => {
    const work = derive([running(0), plan(['in_progress']), idle('end_turn', 3)])
    expect(work.tasks?.map((entry) => entry.status)).toEqual(['in_progress'])
  })

  it('is read from the latest todowrite call when the agent sends no plan, a cancelled item counting as stopped', () => {
    const todo = (id: string, todos: unknown[], second: number) => ({ kind: 'tool.start', ts: at(second), toolCallId: id, title: 'todowrite', toolKind: 'other', rawInput: { todos } })
    const work = derive([
      todo('w1', [{ content: 'a', status: 'pending' }, { content: 'b', status: 'pending' }], 1),
      todo('w2', [{ content: 'a', status: 'completed' }, { content: 'b', status: 'cancelled' }, { content: 'c', status: 'in_progress' }], 2),
    ])
    expect(work.tasks?.map((entry) => [entry.content, entry.status])).toEqual([['a', 'completed'], ['b', 'stopped'], ['c', 'in_progress']])
  })

  it('prefers a plan to a todowrite call, and skips a todowrite whose input has no todos', () => {
    const todo = { kind: 'tool.start', ts: at(1), toolCallId: 'w1', title: 'todowrite', toolKind: 'other', rawInput: { todos: 'none' } }
    expect(derive([todo]).tasks).toBeNull()
    expect(derive([todo, plan(['pending'], 2)]).tasks).toHaveLength(1)
  })
})

describe('subagents of Claude Code and OpenCode', () => {
  it('lists a foreground subagent that finished with its result, steps, tokens and duration', () => {
    const work = derive([
      running(0),
      task('k1', 1),
      child('c1', 'k1', 2),
      child('c2', 'k1', 3),
      facts('k1', 5, { agentType: 'Explore', durationMs: 3782, tokens: 26000, report: 'one entry' }),
      end('k1', 5, true, 4000),
      idle('end_turn', 6),
    ])
    expect(work.subagents).toEqual([
      {
        id: 'k1',
        label: 'Explore',
        description: 'Find the routes',
        state: 'done',
        background: false,
        startedAt: at(1),
        endedAt: '2026-11-10T12:00:04.782Z',
        durationMs: 3782,
        steps: 2,
        tokens: 26000,
        report: 'one entry',
        source: 'parent',
      },
    ])
  })

  it('lists a tool that has steps of its own as a subagent even when its name is unknown', () => {
    const work = derive([running(0), { kind: 'tool.start', ts: at(1), toolCallId: 'k1', title: 'Delegate', toolKind: 'other', rawInput: {} }, child('c1', 'k1', 2)])
    expect(work.subagents).toHaveLength(1)
    expect(work.subagents[0]).toMatchObject({ id: 'k1', steps: 1, source: 'parent' })
  })

  it('lists a running foreground subagent with no end time', () => {
    const [entry] = derive([running(0), task('k1', 1), child('c1', 'k1', 2)]).subagents
    expect(entry).toMatchObject({ state: 'running', endedAt: null, durationMs: null, steps: 1 })
  })

  it('reads the type and description of an OpenCode subagent from its input', () => {
    const [entry] = derive([task('k1', 1, { agent: 'general', description: 'Look around' })]).subagents
    expect(entry).toMatchObject({ label: 'general', description: 'Look around' })
  })

  it('marks a failed subagent failed, and one that a Stop cut short stopped', () => {
    expect(derive([running(0), task('k1', 1), end('k1', 2, false)]).subagents[0]?.state).toBe('failed')
    const stopped = derive([running(0), task('k1', 1), idle('cancelled', 3), end('k1', 3, false)])
    expect(stopped.subagents[0]).toMatchObject({ state: 'stopped', endedAt: at(3) })
    expect(derive([running(0), task('k1', 1), idle('cancelled', 3)]).subagents[0]?.state).toBe('stopped')
  })

  it('keeps a background subagent running after its Task call returned, until its handback', () => {
    const launched = [running(0), task('k1', 1, { subagent_type: 'general-purpose', description: 'Watch', run_in_background: true }), facts('k1', 2, { background: true }), end('k1', 2)]
    const [during] = derive([...launched, child('c1', 'k1', 3)]).subagents
    expect(during).toMatchObject({ state: 'running', background: true, endedAt: null })
    expect(runningSubagents(derive([...launched, child('c1', 'k1', 3)]).subagents)).toBe(1)
    const [after] = derive([...launched, child('c1', 'k1', 3), { ...child('h1', 'k1', 9, 'SubagentHandback'), rawInput: { message: 'slept' } }, end('h1', 10), idle('end_turn', 11)]).subagents
    expect(after).toMatchObject({ state: 'done', endedAt: '2026-11-10T12:00:10.000Z', steps: 1, report: 'slept' })
  })

  it('stops a background subagent with the turn, and calls it done when the turn ended normally with no later activity', () => {
    const launched = [running(0), task('k1', 1, { subagent_type: 'general-purpose', description: 'Watch', run_in_background: true }), end('k1', 2), child('c1', 'k1', 3)]
    expect(derive([...launched, idle('cancelled', 4)]).subagents[0]?.state).toBe('stopped')
    expect(derive([...launched, idle('end_turn', 4)]).subagents[0]?.state).toBe('done')
  })

  it('does not keep a background subagent running when a cancelled turn is followed by a stray step', () => {
    const work = derive([running(0), task('k1', 1, { subagent_type: 'general-purpose', description: 'Watch', run_in_background: true }), end('k1', 2), idle('cancelled', 3), child('c1', 'k1', 4)])
    expect(work.subagents[0]?.state).toBe('stopped')
  })

  it('merges the facts of several updates of one subagent', () => {
    const [entry] = derive([task('k1', 1, { subagent_type: 'general-purpose', description: 'Watch' }), facts('k1', 2, { background: true }), facts('k1', 3, { tokens: 900 })]).subagents
    expect(entry).toMatchObject({ background: true, tokens: 900 })
  })

  it('keeps a background subagent running when its steps arrive after the turn went idle', () => {
    const work = derive([running(0), task('k1', 1, { subagent_type: 'general-purpose', description: 'Watch', run_in_background: true }), end('k1', 2), idle('end_turn', 3), child('c1', 'k1', 4)])
    expect(work.subagents[0]?.state).toBe('running')
  })

  it('does not keep it running once a later turn has ended', () => {
    const work = derive([running(0), task('k1', 1, { run_in_background: true, subagent_type: 'x' }), end('k1', 2), idle('end_turn', 3), child('c1', 'k1', 4), running(5), idle('end_turn', 6)])
    expect(work.subagents[0]?.state).toBe('done')
  })

  it('lists two parallel subagents in the order they started', () => {
    const work = derive([task('k1', 1), task('k2', 2, { subagent_type: 'Plan', description: 'Draft' })])
    expect(work.subagents.map((entry) => [entry.id, entry.label, entry.state])).toEqual([['k1', 'Explore', 'running'], ['k2', 'Plan', 'running']])
  })
})

describe('subagents of Codex', () => {
  const activity = (id: string, title: string, kind: string, thread: string, second: number) => ({ kind: 'tool.start', ts: at(second), toolCallId: id, title, toolKind: 'other', rawInput: { agentThreadId: thread, agentPath: `/root/${thread}`, activityKind: kind } })

  it('pairs a start with its completion by the thread id', () => {
    const work = derive([running(0), activity('s1', 'Start subagent read_config', 'started', 't1', 1), activity('s2', 'Start subagent watch', 'started', 't2', 2), activity('e1', 'Complete subagent read_config', 'completed', 't1', 5)])
    expect(work.subagents.map((entry) => [entry.label, entry.state, entry.durationMs])).toEqual([['read_config', 'done', 4000], ['watch', 'running', null]])
    expect(work.subagents[0]).toMatchObject({ source: 'codex', id: 's1', steps: 0, background: false })
  })

  it('shows one that was interrupted as stopped, and an unfinished one as stopped after a cancel', () => {
    const work = derive([running(0), activity('s1', 'Start subagent a', 'started', 't1', 1), activity('i1', 'Interrupt subagent a', 'interrupted', 't1', 2), activity('s2', 'Start subagent b', 'started', 't2', 3), idle('cancelled', 4)])
    expect(work.subagents.map((entry) => entry.state)).toEqual(['stopped', 'stopped'])
  })

  it('reopens the original row on a new activity and measures the latest run', () => {
    const firstRun = [
      running(0),
      activity('s1', 'Start subagent read_config', 'started', 't1', 1),
      activity('s2', 'Start subagent watch', 'started', 't2', 2),
      activity('e1', 'Complete subagent read_config', 'completed', 't1', 3),
      activity('e2', 'Complete subagent watch', 'completed', 't2', 4),
      idle('end_turn', 5),
    ]
    const nextRun = [
      ...firstRun,
      running(6),
      activity('r1', 'Interact with subagent read_config', 'interacted', 't1', 7),
      activity('r2', 'Interact with subagent read_config', 'interacted', 't1', 8),
    ]
    expect(derive(firstRun).subagents.map(({ state }) => state)).toEqual(['done', 'done'])
    expect(derive(nextRun).subagents.map(({ id, state, startedAt, endedAt }) => [id, state, startedAt, endedAt])).toEqual([
      ['s1', 'running', at(7), null],
      ['s2', 'done', at(2), at(4)],
    ])
    const completed = derive([...nextRun, activity('e3', 'Complete subagent read_config', 'completed', 't1', 10)])
    expect(completed.subagents[0]).toMatchObject({ id: 's1', state: 'done', endedAt: at(10), durationMs: 3000 })
    expect(derive([...nextRun, idle('cancelled', 9)]).subagents[0]).toMatchObject({ id: 's1', state: 'stopped', endedAt: at(9) })
  })

  it('does not create a subagent from a wait or an interaction with an unknown thread', () => {
    const wait = { kind: 'tool.start', ts: at(1), toolCallId: 'w', title: 'wait', toolKind: 'other', rawInput: { agentsStates: {} } }
    const interaction = activity('r1', 'Interact with subagent unknown', 'interacted', 'unknown', 2)
    expect(derive([wait, interaction]).subagents).toEqual([])
  })
})
