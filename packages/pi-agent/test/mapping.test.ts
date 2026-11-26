import { describe, expect, it } from 'vitest'
import { PI_EVENTS, STREAM_EVENTS, updatesFor } from '../src/mapping.ts'
import { replayUpdates } from '../src/replay.ts'
import { NEW_FILE, UNAVAILABLE } from '../src/tools.ts'
import type { PriorText } from '../src/tools.ts'
import { Turn } from '../src/turn.ts'
import { assistant, pi, toolResult, user } from './harness.ts'

function turn(files: Record<string, PriorText> = {}, usage: { used: number; size: number; cost: number } | null = { used: 5, size: 100, cost: 0.25 }): Turn {
  const t = new Turn({ cwd: '/work', reader: { read: (path) => files[path] ?? UNAVAILABLE }, usage: () => usage ?? undefined, options: () => [{ id: 'x', name: 'X', type: 'select', currentValue: 'a', options: [{ value: 'a', name: 'A' }] }] })
  t.begin(0)
  return t
}

function run(t: Turn, ...events: ReturnType<(typeof pi)['textDelta']>[]) {
  return events.flatMap((event) => updatesFor(event, t))
}

describe('a streamed assistant message', () => {
  it('becomes message and thought chunks with the ids of its blocks, counted from the first message of the session', () => {
    const t = turn()
    t.begin(2)

    const updates = run(t, pi.messageStart(assistant([])), pi.thinkingDelta('hm', 0), pi.thinkingDelta('m', 0), pi.textDelta('Hi', 1), pi.messageEnd(assistant([])), pi.messageStart(assistant([])), pi.textDelta('Again', 0))

    expect(updates).toEqual([
      { sessionUpdate: 'agent_thought_chunk', messageId: 'pi-2-0t', content: { type: 'text', text: 'hm' } },
      { sessionUpdate: 'agent_thought_chunk', messageId: 'pi-2-0t', content: { type: 'text', text: 'm' } },
      { sessionUpdate: 'agent_message_chunk', messageId: 'pi-2-1', content: { type: 'text', text: 'Hi' } },
      { sessionUpdate: 'agent_message_chunk', messageId: 'pi-3-0', content: { type: 'text', text: 'Again' } },
    ])
  })

  it('drops an empty delta, which would only open an empty message', () => {
    const t = turn()
    expect(run(t, pi.messageStart(assistant([])), pi.textDelta(''), pi.thinkingDelta(''))).toEqual([])
  })

  it('names its blocks the way a replay of the saved session does', () => {
    const live = turn()
    const liveIds = run(live, pi.messageStart(assistant([])), pi.thinkingDelta('a'), pi.textDelta('b', 1), pi.messageStart(assistant([])), pi.textDelta('c')).flatMap((u) => ('messageId' in u && u.messageId ? [u.messageId] : []))

    const replayed = replayUpdates(
      [
        user('q'),
        assistant([{ type: 'thinking', thinking: 'a' }, { type: 'text', text: 'b' }]),
        assistant([{ type: 'text', text: 'c' }]),
      ],
      '/work',
    ).flatMap((u) => ('messageId' in u && u.messageId && u.sessionUpdate !== 'user_message_chunk' ? [u.messageId] : []))

    expect(liveIds).toEqual(['pi-0-0t', 'pi-0-1', 'pi-1-0'])
    expect(replayed).toEqual(liveIds)
  })
})

describe('a tool call', () => {
  it('is announced as pending when Pi starts it, with the raw input and a title', () => {
    expect(run(turn(), pi.toolStart('t1', 'bash', { command: 'ls -la\nsecond' }))).toEqual([
      { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'ls -la', kind: 'execute', status: 'pending', rawInput: { command: 'ls -la\nsecond' } },
    ])
  })

  it('ends completed with its text, or failed when Pi says it errored', () => {
    const t = turn()
    expect(run(t, pi.toolEnd('t1', 'read', { content: [{ type: 'text', text: 'file body' }] }))).toEqual([
      { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'file body' } }], rawOutput: 'file body' },
    ])
    expect(run(t, pi.toolEnd('t2', 'bash', { content: [{ type: 'text', text: 'boom' }] }, true))).toMatchObject([{ toolCallId: 't2', status: 'failed', rawOutput: 'boom' }])
  })

  it('shows a write as a diff against the file it replaces, from the start to the end of the call', () => {
    const t = turn({ '/work/a.txt': { kind: 'text', text: 'old\n' } })
    const start = run(t, pi.toolStart('w1', 'write', { path: 'a.txt', content: 'new\n' }))
    const end = run(t, pi.toolEnd('w1', 'write', { content: [{ type: 'text', text: 'Successfully wrote to a.txt' }] }))

    expect(start).toMatchObject([{ sessionUpdate: 'tool_call', title: 'Write a.txt', kind: 'edit' }])
    expect(end).toEqual([
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'w1',
        status: 'completed',
        content: [
          { type: 'diff', path: '/work/a.txt', oldText: 'old\n', newText: 'new\n' },
          { type: 'content', content: { type: 'text', text: 'Successfully wrote to a.txt' } },
        ],
        rawOutput: 'Successfully wrote to a.txt',
      },
    ])
  })

  it('shows a new file as a diff from nothing, and leaves out a file too large to read', () => {
    const t = turn({ '/work/new.txt': NEW_FILE, '/work/huge.txt': UNAVAILABLE })
    run(t, pi.toolStart('n', 'write', { path: 'new.txt', content: 'x' }), pi.toolStart('h', 'write', { path: 'huge.txt', content: 'x' }))

    expect(run(t, pi.toolEnd('n', 'write', 'ok'))).toMatchObject([{ content: [{ type: 'diff', oldText: null }, expect.anything()] }])
    expect(run(t, pi.toolEnd('h', 'write', 'ok'))).toMatchObject([{ content: [{ type: 'content' }] }])
  })

  it('shows each edit of an edit call as its own diff, and none when the edit failed', () => {
    const t = turn()
    run(t, pi.toolStart('e', 'edit', { path: '/abs/f.ts', edits: [{ oldText: 'a', newText: 'b' }, { oldText: 'c', newText: 'd' }] }))

    const updates = run(t, pi.toolEnd('e', 'edit', 'x'), pi.toolEnd('e', 'edit', 'x', true))

    expect(updates[0]).toMatchObject({ content: [{ type: 'diff', path: '/abs/f.ts', oldText: 'a', newText: 'b' }, { type: 'diff', oldText: 'c', newText: 'd' }, { type: 'content' }] })
    expect(updates[1]).toMatchObject({ status: 'failed', content: [{ type: 'content' }] })
  })

  it('streams partial output as an in-progress update, and nothing for a result with no content', () => {
    expect(run(turn(), pi.toolUpdate('b', 'bash', { content: [{ type: 'text', text: 'line 1' }] }), pi.toolUpdate('b', 'bash', { content: [] }))).toEqual([
      { sessionUpdate: 'tool_call_update', toolCallId: 'b', status: 'in_progress', content: [{ type: 'content', content: { type: 'text', text: 'line 1' } }] },
    ])
  })

  it('titles an MCP tool by server and tool, so the handoff and assign rows are recognised', () => {
    expect(run(turn(), pi.toolStart('m', 'mcp__mishu_agent_comms__handoff', { agent: 'fake', prompt: 'p' }))).toMatchObject([{ title: 'mishu_agent_comms - handoff (MCP)', kind: 'other' }])
  })

  it('shows a result that is not content blocks as JSON', () => {
    expect(run(turn(), pi.toolEnd('x', 'custom', { answer: 42 }))).toMatchObject([{ rawOutput: '{"answer":42}' }])
  })
})

describe('the end of a turn', () => {
  it('reports the context usage with the session cost after each Pi turn, and nothing when Pi has no figure', () => {
    expect(run(turn(), pi.turnEnd())).toEqual([{ sessionUpdate: 'usage_update', used: 5, size: 100, cost: { amount: 0.25, currency: 'USD' } }])
    expect(run(turn({}, null), pi.turnEnd())).toEqual([])
  })

  it('stops with end_turn, max_tokens or cancelled by what Pi settled on, and fails with the model error', () => {
    const t = turn()
    run(t, pi.messageStart(assistant([])), pi.messageEnd(assistant([])), pi.settled())
    expect(t.end()).toEqual({ kind: 'stopped', stopReason: 'end_turn' })

    t.begin(0)
    run(t, pi.messageStart(assistant([])), pi.messageEnd(assistant([], { stopReason: 'length' })), pi.settled())
    expect(t.end()).toEqual({ kind: 'stopped', stopReason: 'max_tokens' })

    t.begin(0)
    run(t, pi.messageStart(assistant([])), pi.messageEnd(assistant([], { stopReason: 'aborted' })), pi.settled(true))
    expect(t.end()).toEqual({ kind: 'stopped', stopReason: 'cancelled' })

    t.begin(0)
    run(t, pi.messageStart(assistant([])), pi.messageEnd(assistant([], { stopReason: 'error', errorMessage: '401 invalid x-api-key' })), pi.settled())
    expect(t.end()).toEqual({ kind: 'failed', message: '401 invalid x-api-key' })
  })

  it('forgets the last turn when the next prompt begins', () => {
    const t = turn()
    run(t, pi.messageStart(assistant([])), pi.messageEnd(assistant([], { stopReason: 'error', errorMessage: 'x' })))
    t.begin(1)
    expect(t.end()).toEqual({ kind: 'stopped', stopReason: 'end_turn' })
  })
})

describe('Pi session changes outside a message', () => {
  it('sends the config options again when Pi changes the thinking level, and the title when Pi names the session', () => {
    const t = turn()
    expect(run(t, pi.thinkingLevelChanged('low'))).toMatchObject([{ sessionUpdate: 'config_option_update', configOptions: [{ id: 'x' }] }])
    expect(run(t, pi.nameChanged('Fix the build'), pi.nameChanged(undefined))).toEqual([{ sessionUpdate: 'session_info_update', title: 'Fix the build' }])
  })
})

describe('the tables', () => {
  it('gives every row that is not ignored the update kinds it may emit, and every ignored row a reason', () => {
    for (const [name, row] of Object.entries({ ...PI_EVENTS, ...STREAM_EVENTS })) {
      const ignoredRow = row.emits.length === 0 && row.why !== undefined
      const quietRow = row.emits.length === 0 && row.why === undefined
      expect(ignoredRow || quietRow || row.emits.length > 0, name).toBe(true)
    }
    expect(Object.entries(PI_EVENTS).filter(([, row]) => row.emits.length === 0 && row.why === undefined).map(([name]) => name).sort()).toEqual(['agent_settled', 'message_end', 'message_start'])
  })

  it('emits only the kinds a row names', () => {
    const t = turn({ '/work/f': NEW_FILE })
    const samples = [
      pi.turnEnd(),
      pi.messageStart(assistant([])),
      pi.textDelta('t'),
      pi.thinkingDelta('t'),
      pi.toolStart('a', 'write', { path: 'f', content: 'c' }),
      pi.toolUpdate('a', 'write', { content: [{ type: 'text', text: 'p' }] }),
      pi.toolEnd('a', 'write', { content: [{ type: 'text', text: 'ok' }] }),
      pi.thinkingLevelChanged('low'),
      pi.nameChanged('n'),
      pi.messageEnd(assistant([])),
      pi.settled(),
    ]
    for (const sample of samples) {
      const allowed = (PI_EVENTS[sample.type] as { emits: readonly string[] }).emits
      for (const update of updatesFor(sample, t)) expect(allowed, `${sample.type} emitted ${update.sessionUpdate}`).toContain(update.sessionUpdate)
    }
  })
})

describe('replaying a saved session', () => {
  it('sends each saved message and tool call, with each result closing its call, and an edit with its diff', () => {
    const history = [
      user('make a file'),
      assistant([{ type: 'text', text: 'Editing.' }, { type: 'toolCall', id: 'c1', name: 'edit', arguments: { path: 'a.txt', edits: [{ oldText: 'a', newText: 'b' }] } }]),
      toolResult('c1', 'edit', 'Successfully replaced 1 block'),
      assistant([{ type: 'text', text: 'Done.' }]),
    ]

    expect(replayUpdates(history, '/work')).toEqual([
      { sessionUpdate: 'user_message_chunk', messageId: 'pi-user-0', content: { type: 'text', text: 'make a file' } },
      { sessionUpdate: 'agent_message_chunk', messageId: 'pi-0-0', content: { type: 'text', text: 'Editing.' } },
      { sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Edit a.txt', kind: 'edit', status: 'in_progress', rawInput: { path: 'a.txt', edits: [{ oldText: 'a', newText: 'b' }] } },
      { sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', content: [{ type: 'diff', path: '/work/a.txt', oldText: 'a', newText: 'b' }, { type: 'content', content: { type: 'text', text: 'Successfully replaced 1 block' } }], rawOutput: 'Successfully replaced 1 block' },
      { sessionUpdate: 'agent_message_chunk', messageId: 'pi-1-0', content: { type: 'text', text: 'Done.' } },
    ])
  })

  it('replays a write without a diff, because the text it replaced is gone', () => {
    const updates = replayUpdates([assistant([{ type: 'toolCall', id: 'w', name: 'write', arguments: { path: 'a.txt', content: 'x' } }]), toolResult('w', 'write', 'ok')], '/work')

    expect(updates[1]).toMatchObject({ content: [{ type: 'content' }] })
  })

  it('replays an image the user sent, a failed call and a thought, and skips a redacted thought and a message it does not know', () => {
    const history = [
      { role: 'user' as const, content: [{ type: 'text' as const, text: 'look' }, { type: 'image' as const, data: 'AAAA', mimeType: 'image/png' }], timestamp: 0 },
      assistant([{ type: 'thinking', thinking: 'secret', redacted: true }, { type: 'thinking', thinking: 'plan' }, { type: 'toolCall', id: 'c', name: 'bash', arguments: { command: 'false' } }]),
      toolResult('c', 'bash', 'exit 1', true),
      { role: 'bashExecution' as const, command: 'x', output: '', exitCode: 0, cancelled: false, truncated: false, timestamp: 0 },
    ]

    const updates = replayUpdates(history, '/work')

    expect(updates.map((u) => u.sessionUpdate)).toEqual(['user_message_chunk', 'user_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update'])
    expect(updates[1]).toMatchObject({ content: { type: 'image', data: 'AAAA', mimeType: 'image/png' } })
    expect(updates[4]).toMatchObject({ status: 'failed', rawOutput: 'exit 1', content: [{ type: 'content' }] })
  })
})
