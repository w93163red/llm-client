import { describe, expect, it } from 'vitest'
import type { SessionUpdate } from '@agentclientprotocol/sdk'
import { TranscriptEvent } from '@mishu/protocol'
import type { EventDraft } from '@mishu/protocol'
import { knownHistory, UpdateMapper } from '../src/mapper.ts'

function clock(...times: number[]): () => number {
  let i = 0
  return () => times[Math.min(i++, times.length - 1)] ?? 0
}

const chunk = (messageId: string | null, text: string): SessionUpdate => ({
  sessionUpdate: 'agent_message_chunk',
  messageId,
  content: { type: 'text', text },
})

function run(mapper: UpdateMapper, updates: SessionUpdate[]): EventDraft[] {
  return updates.flatMap((u) => mapper.map(u))
}

describe('assistant messages', () => {
  it('emits deltas as they arrive and one assistant event when the turn ends', () => {
    const mapper = new UpdateMapper()
    const live = run(mapper, [chunk('m1', 'po'), chunk('m1', 'ng')])
    expect(live).toEqual([
      { kind: 'assistant.delta', messageId: 'm1', text: 'po' },
      { kind: 'assistant.delta', messageId: 'm1', text: 'ng' },
    ])
    expect(mapper.endTurn()).toEqual([{ kind: 'assistant', messageId: 'm1', text: 'pong' }])
  })

  it('closes a message when a chunk with another messageId arrives', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [chunk('m1', 'one'), chunk('m2', 'two')])
    expect(drafts).toEqual([
      { kind: 'assistant.delta', messageId: 'm1', text: 'one' },
      { kind: 'assistant', messageId: 'm1', text: 'one' },
      { kind: 'assistant.delta', messageId: 'm2', text: 'two' },
    ])
  })

  it('keeps the text of a message that another message interrupted, so the later event holds all of it', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [chunk('m1', 'one '), chunk('m2', 'two'), chunk('m1', 'three')])
    expect(drafts.filter((d) => d.kind === 'assistant')).toEqual([{ kind: 'assistant', messageId: 'm1', text: 'one ' }, { kind: 'assistant', messageId: 'm2', text: 'two' }])
    expect(mapper.endTurn()).toEqual([{ kind: 'assistant', messageId: 'm1', text: 'one three' }])
  })

  it('does not carry the text of an id into the next turn', () => {
    const mapper = new UpdateMapper()
    run(mapper, [chunk('m1', 'first')])
    mapper.endTurn()
    run(mapper, [chunk('m1', 'second')])
    expect(mapper.endTurn()).toEqual([{ kind: 'assistant', messageId: 'm1', text: 'second' }])
  })

  it('joins chunks without a messageId into one message', () => {
    const mapper = new UpdateMapper()
    run(mapper, [chunk(null, 'a'), chunk(null, 'b')])
    expect(mapper.endTurn()).toEqual([{ kind: 'assistant', messageId: 'message-1', text: 'ab' }])
  })

  it('reports a Codex systemError message as an error after the assistant event', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [
      { sessionUpdate: 'session_info_update', _meta: { codex: { threadStatus: { type: 'systemError' } } } },
      chunk('m1', 'rate limit reached'),
    ])
    expect(drafts).toEqual([{ kind: 'assistant.delta', messageId: 'm1', text: 'rate limit reached' }])
    expect(mapper.endTurn()).toEqual([
      { kind: 'assistant', messageId: 'm1', text: 'rate limit reached' },
      { kind: 'error', message: 'rate limit reached', source: 'agent', messageId: 'm1' },
    ])
  })

  it('reports the failure once when Codex sends the warning and the error as two idless chunks', () => {
    const mapper = new UpdateMapper()
    const error = 'rate limit exceeded: Request too large for gpt-6.1-sol in organization org-PLACEHOLDER on tokens per min (TPM): Limit 10000, Requested 18451.'
    run(mapper, [
      { sessionUpdate: 'session_info_update', _meta: { codex: { threadStatus: { type: 'systemError' } } } },
      chunk(null, `Warning: Falling back from WebSockets to HTTPS transport. ${error}\n\n`),
      chunk(null, `${error}\n\n`),
    ])
    expect(mapper.endTurn()).toEqual([
      { kind: 'assistant', messageId: 'message-1', text: `Warning: Falling back from WebSockets to HTTPS transport. ${error}\n\n${error}\n\n` },
      {
        kind: 'error',
        message: error,
        source: 'agent',
        messageId: 'message-1',
        notices: ['Falling back from WebSockets to HTTPS transport.'],
        retry: { action: 'pick-model' },
      },
    ])
  })

  it('reports a systemError flag that arrives after the text just the same', () => {
    const mapper = new UpdateMapper()
    run(mapper, [
      chunk('m1', 'Request too large for gpt-x on tokens per min (TPM): Limit 10, Requested 20.'),
      { sessionUpdate: 'session_info_update', _meta: { codex: { threadStatus: { type: 'systemError' } } } },
    ])
    expect(mapper.endTurn()).toEqual([
      { kind: 'assistant', messageId: 'm1', text: 'Request too large for gpt-x on tokens per min (TPM): Limit 10, Requested 20.' },
      {
        kind: 'error',
        message: 'Request too large for gpt-x on tokens per min (TPM): Limit 10, Requested 20.',
        source: 'agent',
        messageId: 'm1',
        retry: { action: 'pick-model' },
      },
    ])
  })

  it('ignores a threadStatus that is a bare string or another status object', () => {
    const mapper = new UpdateMapper()
    run(mapper, [
      { sessionUpdate: 'session_info_update', _meta: { codex: { threadStatus: 'systemError' } } },
      { sessionUpdate: 'session_info_update', _meta: { codex: { threadStatus: { type: 'idle' } } } },
      chunk('m1', 'fine'),
    ])
    expect(mapper.endTurn()).toEqual([{ kind: 'assistant', messageId: 'm1', text: 'fine' }])
  })

  it('reports a systemError that came with no message, once, and not on the next turn', () => {
    const mapper = new UpdateMapper()
    run(mapper, [{ sessionUpdate: 'session_info_update', _meta: { codex: { threadStatus: { type: 'systemError' } } } }])
    expect(mapper.endTurn()).toEqual([{ kind: 'error', message: 'The agent reported a system error.', source: 'agent' }])
    run(mapper, [chunk('m2', 'ok')])
    expect(mapper.endTurn()).toEqual([{ kind: 'assistant', messageId: 'm2', text: 'ok' }])
  })

  it('does not raise a systemError replayed by session/load', () => {
    const mapper = new UpdateMapper()
    mapper.startReplay({ messageIds: new Set(), thoughtIds: new Set(), toolCallIds: new Set(), userMessages: 0 })
    run(mapper, [{ sessionUpdate: 'session_info_update', _meta: { codex: { threadStatus: { type: 'systemError' } } } }])
    expect(mapper.endReplay()).toEqual([])
  })
})

describe('the end of a turn', () => {
  const toolInFlight: SessionUpdate = { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Hang', kind: 'execute', status: 'in_progress' }

  it('closes a finished turn with an idle status that carries the stop reason', () => {
    const mapper = new UpdateMapper(clock(100, 400))
    run(mapper, [chunk('m1', 'hi'), toolInFlight])
    expect(mapper.finishTurn('max_tokens')).toEqual([
      { kind: 'assistant', messageId: 'm1', text: 'hi' },
      { kind: 'tool.end', toolCallId: 't1', ok: false, output: '', fullOutputLength: 0, durationMs: 300 },
      { kind: 'status', status: { state: 'idle', stopReason: 'max_tokens' } },
    ])
  })

  it('closes a failed turn with the error and then an idle status', () => {
    const mapper = new UpdateMapper(clock(100, 400))
    run(mapper, [toolInFlight])
    expect(mapper.failTurn('boom', 'prompt')).toEqual([
      { kind: 'tool.end', toolCallId: 't1', ok: false, output: '', fullOutputLength: 0, durationMs: 300 },
      { kind: 'error', message: 'boom', source: 'prompt' },
      { kind: 'status', status: { state: 'idle', stopReason: 'failed' } },
    ])
  })
})

describe('tools', () => {
  it('maps a completed tool to start, updates and exactly one end', () => {
    const mapper = new UpdateMapper(clock(1000, 1250))
    const drafts = run(mapper, [
      { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Edit a.txt', kind: 'edit', status: 'pending', rawInput: { path: 'a.txt' } },
      { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'in_progress' },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 't1',
        status: 'completed',
        content: [{ type: 'diff', path: 'a.txt', oldText: null, newText: 'hi' }],
        rawOutput: 'wrote a.txt',
      },
      { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' },
    ])
    expect(drafts).toEqual([
      { kind: 'tool.start', toolCallId: 't1', title: 'Edit a.txt', toolKind: 'edit', rawInput: { path: 'a.txt' } },
      { kind: 'tool.update', toolCallId: 't1', status: 'in_progress', content: [] },
      {
        kind: 'tool.update',
        toolCallId: 't1',
        status: 'completed',
        content: [{ type: 'diff', path: 'a.txt', oldText: null, newText: 'hi' }],
        output: 'wrote a.txt',
      },
      { kind: 'tool.end', toolCallId: 't1', ok: true, output: 'wrote a.txt', fullOutputLength: 11, durationMs: 250 },
    ])
    expect(mapper.endTurn()).toEqual([])
  })

  it('ends a failed tool with ok false', () => {
    const mapper = new UpdateMapper(clock(0, 5))
    const drafts = run(mapper, [
      { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Run', kind: 'execute' },
      { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'failed' },
    ])
    expect(drafts.map((d) => d.kind === 'tool.end' && d.ok)).toEqual([false, false, false])
    expect(drafts.at(-1)).toMatchObject({ kind: 'tool.end', ok: false, durationMs: 5 })
  })

  it('forces tool.end with ok false for a tool still open when the turn ends', () => {
    const mapper = new UpdateMapper(clock(100, 400))
    run(mapper, [{ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Hang', kind: 'execute', status: 'in_progress' }])
    expect(mapper.endTurn()).toEqual([
      { kind: 'tool.end', toolCallId: 't1', ok: false, output: '', fullOutputLength: 0, durationMs: 300 },
    ])
    expect(mapper.endTurn()).toEqual([])
  })

  it('cuts a 2500-character output to a 2000-character preview and records the full length', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [
      { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Run', kind: 'execute', status: 'in_progress' },
      { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', rawOutput: 'x'.repeat(2500) },
    ])
    const end = drafts.at(-1)
    expect(end).toMatchObject({ kind: 'tool.end', fullOutputLength: 2500, output: 'x'.repeat(2000) })
  })

  it('starts a tool it first meets as an update', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [{ sessionUpdate: 'tool_call_update', toolCallId: 'late', title: 'Late', status: 'in_progress' }])
    expect(drafts.map((d) => d.kind)).toEqual(['tool.start', 'tool.update'])
    expect(drafts[0]).toMatchObject({ toolCallId: 'late', title: 'Late', toolKind: 'other' })
  })

  it('serializes non-string rawOutput as JSON and reads text content as output', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [
      { sessionUpdate: 'tool_call', toolCallId: 'a', title: 'A', status: 'completed', rawOutput: { exit: 0 } },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'b',
        title: 'B',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'hello' } }],
      },
    ])
    expect(drafts.filter((d) => d.kind === 'tool.end').map((d) => d.output)).toEqual(['{"exit":0}', 'hello'])
  })
})

describe('display terminals in tool calls', () => {
  const start: SessionUpdate = {
    sessionUpdate: 'tool_call',
    toolCallId: 't1',
    title: 'ls',
    kind: 'execute',
    status: 'in_progress',
    _meta: { terminal_info: { terminal_id: 't1' } },
  }

  it('turns terminal_info, terminal_output chunks and terminal_exit into terminal fields on tool.update', () => {
    const mapper = new UpdateMapper(clock(0, 40))
    const drafts = run(mapper, [
      start,
      { sessionUpdate: 'tool_call_update', toolCallId: 't1', _meta: { terminal_output: { terminal_id: 't1', data: '\u001b[32mok\u001b[0m\r\n' } } },
      { sessionUpdate: 'tool_call_update', toolCallId: 't1', _meta: { terminal_output: { terminal_id: 't1', data: 'more' } } },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 't1',
        status: 'completed',
        content: [{ type: 'terminal', terminalId: 't1' }],
        _meta: { terminal_exit: { terminal_id: 't1', exit_code: 2, signal: null } },
      },
    ])

    expect(drafts.filter((d) => d.kind === 'tool.update').map((d) => d.terminal)).toEqual([
      { id: 't1' },
      { id: 't1', data: '\u001b[32mok\u001b[0m\r\n' },
      { id: 't1', data: 'more' },
      { id: 't1', exit: { code: 2, signal: null } },
    ])
    expect(drafts.at(-1)).toEqual({ kind: 'tool.end', toolCallId: 't1', ok: true, output: 'ok\r\nmore', fullOutputLength: 17, durationMs: 40 })
  })

  it('leaves tool updates without terminal meta unchanged', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [{ sessionUpdate: 'tool_call', toolCallId: 't2', title: 'ls', kind: 'execute', status: 'in_progress' }])
    expect(drafts.map((d) => d.kind)).toEqual(['tool.start'])
  })
})

describe('other updates', () => {
  it('maps usage, title, plan and commands', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [
      { sessionUpdate: 'usage_update', used: 10, size: 200, cost: { amount: 0.5, currency: 'USD' } },
      { sessionUpdate: 'usage_update', used: 11, size: 200 },
      { sessionUpdate: 'session_info_update', title: 'Fix build' },
      { sessionUpdate: 'plan', entries: [{ content: 'step', priority: 'high', status: 'pending' }] },
      { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'init', description: 'Set up' }] },
    ])
    expect(drafts).toEqual([
      { kind: 'usage', used: 10, size: 200, cost: 0.5 },
      { kind: 'usage', used: 11, size: 200 },
      { kind: 'title', text: 'Fix build' },
      { kind: 'plan', entries: [{ content: 'step', priority: 'high', status: 'pending' }] },
      { kind: 'commands', commands: [{ name: 'init', description: 'Set up' }] },
    ])
  })

  it('maps the input hint of a command and leaves it out when the agent sends none or an empty one', () => {
    const drafts = run(new UpdateMapper(), [
      {
        sessionUpdate: 'available_commands_update',
        availableCommands: [
          { name: 'review', description: 'Review code', input: { hint: 'what to review' } },
          { name: 'init', description: 'Set up', input: null },
          { name: 'help', description: 'Help', input: { hint: '' } },
        ],
      },
    ])
    expect(drafts).toEqual([
      {
        kind: 'commands',
        commands: [{ name: 'review', description: 'Review code', hint: 'what to review' }, { name: 'init', description: 'Set up' }, { name: 'help', description: 'Help' }],
      },
    ])
  })

  it('passes thoughts through as reasoning deltas', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [{ sessionUpdate: 'agent_thought_chunk', messageId: 'r1', content: { type: 'text', text: 'hmm' } }])
    expect(drafts).toEqual([{ kind: 'reasoning.delta', messageId: 'r1', text: 'hmm' }])
  })
})

describe('thoughts without an id', () => {
  const thought = (text: string): SessionUpdate => ({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } })
  const tool: SessionUpdate = { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Read', kind: 'read', status: 'completed' }
  const ids = (drafts: EventDraft[]) => drafts.flatMap((d) => (d.kind === 'reasoning.delta' ? [d.messageId] : []))

  it('gives each turn its own thought id and keeps it across a tool call in the turn', () => {
    const mapper = new UpdateMapper()
    const first = run(mapper, [thought('a'), tool, thought('b')])
    mapper.endTurn()
    const second = run(mapper, [thought('c')])
    expect(ids(first)).toEqual(['thought-1', 'thought-1'])
    expect(ids(second)).toEqual(['thought-2'])
  })

  it('numbers them the same way when a restart replays the turns, and skips the ones it holds', () => {
    const mapper = new UpdateMapper()
    mapper.startReplay({ messageIds: new Set(), thoughtIds: new Set(['thought-1']), toolCallIds: new Set(), userMessages: 2 })
    const user = (text: string): SessionUpdate => ({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text } })
    const replayed = [...run(mapper, [user('q1'), thought('a'), user('q2'), thought('b'), thought('c')]), ...mapper.endReplay()]
    expect(replayed).toEqual([
      { kind: 'reasoning.delta', messageId: 'thought-2', text: 'b' },
      { kind: 'reasoning.delta', messageId: 'thought-2', text: 'c' },
    ])
    expect(ids(run(mapper, [thought('d')]))).toEqual(['thought-3'])
  })
})

describe('messages without an id', () => {
  const user = (text: string): SessionUpdate => ({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text } })

  it('matches a replayed message to the stored one by its position among the id-less messages', () => {
    const mapper = new UpdateMapper()
    mapper.startReplay({ messageIds: new Set(['message-1']), thoughtIds: new Set(), toolCallIds: new Set(), userMessages: 1 })
    const replayed = [...run(mapper, [user('q1'), chunk(null, 'old '), chunk(null, 'answer'), user('q2'), chunk(null, 'new')]), ...mapper.endReplay()]
    expect(replayed).toEqual([
      { kind: 'user', id: 'user-2', text: 'q2', images: [] },
      { kind: 'assistant.delta', messageId: 'message-2', text: 'new' },
      { kind: 'assistant', messageId: 'message-2', text: 'new' },
    ])
    expect(run(mapper, [chunk(null, 'live')])).toEqual([{ kind: 'assistant.delta', messageId: 'message-3', text: 'live' }])
  })

  it('counts again from the first message when the same mapper replays a second time', () => {
    const mapper = new UpdateMapper()
    run(mapper, [chunk(null, 'a')])
    mapper.endTurn()
    run(mapper, [chunk(null, 'b')])
    mapper.endTurn()
    mapper.startReplay({ messageIds: new Set(['message-1', 'message-2']), thoughtIds: new Set(), toolCallIds: new Set(), userMessages: 2 })
    expect([...run(mapper, [user('q1'), chunk(null, 'a'), user('q2'), chunk(null, 'b')]), ...mapper.endReplay()]).toEqual([])
    expect(run(mapper, [chunk(null, 'c')])).toEqual([{ kind: 'assistant.delta', messageId: 'message-3', text: 'c' }])
  })
})

describe('replay of a loaded session', () => {
  const known = { messageIds: new Set(['m1']), thoughtIds: new Set(['r1']), toolCallIds: new Set(['t1']), userMessages: 1 }
  const userChunk = (messageId: string, text: string): SessionUpdate => ({
    sessionUpdate: 'user_message_chunk',
    messageId,
    content: { type: 'text', text },
  })

  it('drops messages, tools and user messages the transcript already holds', () => {
    const mapper = new UpdateMapper()
    mapper.startReplay(known)
    const drafts = run(mapper, [
      userChunk('u1', 'pong'),
      chunk('m1', 'pong'),
      { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Old', kind: 'edit' },
      { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' },
    ])
    expect([...drafts, ...mapper.endReplay()]).toEqual([])
  })

  it('reads the known ids and the user message count from the stored events', () => {
    const stored = ([
      { kind: 'user', id: 'u1', text: 'hi', images: [] },
      { kind: 'reasoning.delta', messageId: 'r1', text: 'hm' },
      { kind: 'reasoning.delta', messageId: 'r1', text: 'm' },
      { kind: 'assistant.delta', messageId: 'm1', text: 'x' },
      { kind: 'assistant', messageId: 'm1', text: 'x' },
      { kind: 'tool.start', toolCallId: 't1', title: 'T', toolKind: 'read' },
    ] satisfies EventDraft[]).map((draft, i) => TranscriptEvent.parse({ ...draft, seq: i + 1, ts: '2026-11-11T00:00:00.000Z' }))
    expect(knownHistory(stored)).toEqual({ messageIds: new Set(['m1']), thoughtIds: new Set(['r1']), toolCallIds: new Set(['t1']), userMessages: 1 })
  })

  it('drops a replayed thought whose id the transcript already holds, and keeps a new one', () => {
    const mapper = new UpdateMapper()
    mapper.startReplay(known)
    const thought = (messageId: string, text: string): SessionUpdate => ({ sessionUpdate: 'agent_thought_chunk', messageId, content: { type: 'text', text } })
    const drafts = run(mapper, [thought('r1', 'old '), thought('r1', 'thought'), thought('r2', 'new')])
    expect([...drafts, ...mapper.endReplay()]).toEqual([{ kind: 'reasoning.delta', messageId: 'r2', text: 'new' }])
  })

  it('treats a thought and a message with the same id as different things', () => {
    const mapper = new UpdateMapper()
    mapper.startReplay({ ...known, messageIds: new Set(), thoughtIds: new Set(['x']) })
    const drafts = run(mapper, [chunk('x', 'answer')])
    expect(drafts).toEqual([{ kind: 'assistant.delta', messageId: 'x', text: 'answer' }])
  })

  it('keeps what the transcript lacks: later user messages, new messages and new tools', () => {
    const mapper = new UpdateMapper()
    mapper.startReplay(known)
    const drafts = run(mapper, [
      userChunk('u1', 'old'),
      chunk('m1', 'old answer'),
      userChunk('u2', 'new '),
      userChunk('u2', 'question'),
      chunk('m2', 'new answer'),
      { sessionUpdate: 'tool_call', toolCallId: 't2', title: 'New', kind: 'read', status: 'completed' },
    ])
    expect([...drafts, ...mapper.endReplay()].map((d) => d.kind + ':' + ('text' in d ? d.text : ''))).toEqual([
      'user:new question',
      'assistant.delta:new answer',
      'tool.start:',
      'tool.end:',
      'assistant:new answer',
    ])
  })

  it('does not drop anything outside a replay', () => {
    const mapper = new UpdateMapper()
    expect(mapper.map(chunk('m1', 'x'))).toEqual([{ kind: 'assistant.delta', messageId: 'm1', text: 'x' }])
  })
})

describe('replay of a user message with images', () => {
  const none = { messageIds: new Set<string>(), thoughtIds: new Set<string>(), toolCallIds: new Set<string>(), userMessages: 0 }
  const stored: string[] = []
  const intake = {
    store(mimeType: string, base64: string) {
      stored.push(`${mimeType}:${base64}`)
      return { id: 'f'.repeat(64), mimeType: 'image/png' as const, bytes: 3 }
    },
  }
  const text = (messageId: string, body: string): SessionUpdate => ({ sessionUpdate: 'user_message_chunk', messageId, content: { type: 'text', text: body } })

  it('turns the text link Codex replays into a reference and keeps the data out of the text', () => {
    stored.length = 0
    const mapper = new UpdateMapper(Date.now, intake)
    mapper.startReplay(none)
    const drafts = [...run(mapper, [text('u1', 'what is this'), text('u1', '[@image](data:image/png;base64,AAEC)')]), ...mapper.endReplay()]
    expect(drafts).toEqual([{ kind: 'user', id: 'u1', text: 'what is this', images: [{ id: 'f'.repeat(64), mimeType: 'image/png', bytes: 3 }] }])
    expect(stored).toEqual(['image/png:AAEC'])
  })

  it('reads the image block Claude replays', () => {
    stored.length = 0
    const mapper = new UpdateMapper(Date.now, intake)
    mapper.startReplay(none)
    const image: SessionUpdate = { sessionUpdate: 'user_message_chunk', messageId: 'u1', content: { type: 'image', mimeType: 'image/png', data: 'AAEC' } }
    const drafts = [...run(mapper, [image]), ...mapper.endReplay()]
    expect(drafts).toEqual([{ kind: 'user', id: 'u1', text: '', images: [{ id: 'f'.repeat(64), mimeType: 'image/png', bytes: 3 }] }])
  })

  it('does not decode an image of a message the transcript already holds', () => {
    stored.length = 0
    const mapper = new UpdateMapper(Date.now, intake)
    mapper.startReplay({ ...none, userMessages: 1 })
    const drafts = [...run(mapper, [text('u1', 'what is this'), text('u1', '[@image](data:image/png;base64,AAEC)')]), ...mapper.endReplay()]
    expect(drafts).toEqual([])
    expect(stored).toEqual([])
  })

  it('leaves an ordinary link in the text', () => {
    const mapper = new UpdateMapper(Date.now, intake)
    mapper.startReplay(none)
    const drafts = [...run(mapper, [text('u1', 'see [@image](https://example.com/a.png)')]), ...mapper.endReplay()]
    expect(drafts).toEqual([{ kind: 'user', id: 'u1', text: 'see [@image](https://example.com/a.png)', images: [] }])
  })
})

describe('subagent updates', () => {
  const stamped = (parentToolUseId: string): { _meta: { claudeCode: { parentToolUseId: string } } } => ({ _meta: { claudeCode: { parentToolUseId } } })

  it('names the Task tool call as the parent of a subagent tool call, thought, plan and text', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [
      { sessionUpdate: 'tool_call', toolCallId: 'k1', title: 'Task', kind: 'think', status: 'pending', rawInput: {} },
      { sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Read a.ts', kind: 'read', status: 'pending', rawInput: { file_path: 'a.ts' }, ...stamped('k1') },
      { sessionUpdate: 'agent_thought_chunk', messageId: 'th1', content: { type: 'text', text: 'hm' }, ...stamped('k1') },
      { sessionUpdate: 'plan', entries: [{ content: 'a', priority: 'low', status: 'pending' }], ...stamped('k1') },
      { sessionUpdate: 'agent_message_chunk', messageId: 'm1', content: { type: 'text', text: 'found' }, ...stamped('k1') },
    ])
    expect(drafts.map((draft) => [draft.kind, 'parentToolCallId' in draft ? draft.parentToolCallId : undefined])).toEqual([
      ['tool.start', undefined], ['tool.start', 'k1'], ['reasoning.delta', 'k1'], ['plan', 'k1'], ['assistant.delta', 'k1'],
    ])
    expect(mapper.endTurn().filter((draft) => draft.kind === 'assistant')).toEqual([{ kind: 'assistant', messageId: 'm1', text: 'found', parentToolCallId: 'k1' }])
  })

  it('keeps the text of two parallel subagents and the parent apart, though their chunks interleave', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [
      { ...chunk('p1', 'root '), },
      { ...chunk('a1', 'one '), ...stamped('k1') },
      { ...chunk('b1', 'two '), ...stamped('k2') },
      { ...chunk('a1', 'again'), ...stamped('k1') },
      { ...chunk('p1', 'more') },
    ])
    expect(drafts.filter((draft) => draft.kind === 'assistant')).toEqual([])
    expect(mapper.endTurn()).toEqual([
      { kind: 'assistant', messageId: 'p1', text: 'root more' },
      { kind: 'assistant', messageId: 'a1', text: 'one again', parentToolCallId: 'k1' },
      { kind: 'assistant', messageId: 'b1', text: 'two ', parentToolCallId: 'k2' },
    ])
  })

  it('sends the input of a tool call once it changes, and not again while it holds', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [
      { sessionUpdate: 'tool_call', toolCallId: 'k1', title: 'Task', kind: 'think', status: 'pending', rawInput: {} },
      { sessionUpdate: 'tool_call_update', toolCallId: 'k1', rawInput: { subagent_type: 'Explore' } },
      { sessionUpdate: 'tool_call_update', toolCallId: 'k1', rawInput: { subagent_type: 'Explore' } },
      { sessionUpdate: 'tool_call_update', toolCallId: 'k1', status: 'completed' },
    ])
    expect(drafts.filter((draft) => draft.kind === 'tool.update').map((draft) => ('rawInput' in draft ? draft.rawInput : 'none'))).toEqual([{ subagent_type: 'Explore' }, 'none', 'none'])
  })

  it('writes events that read back through the protocol, parent included', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [{ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Read', kind: 'read', status: 'pending', rawInput: {}, ...stamped('k1') }])
    expect(drafts.map((draft, seq) => TranscriptEvent.parse({ seq, ts: '2026-11-10T22:41:00.000Z', ...draft }))[0]).toMatchObject({ parentToolCallId: 'k1' })
  })
})

describe('OpenCode child sessions', () => {
  const child = (id: string, parentID: string, title: string) => ({ _meta: { 'opencode/child-session': { id, parentID, depth: 1, title } } })
  const task = (toolCallId: string, description: string): SessionUpdate[] => [
    { sessionUpdate: 'tool_call', toolCallId, title: 'subagent', kind: 'think', status: 'pending', rawInput: {} },
    { sessionUpdate: 'tool_call_update', toolCallId, status: 'in_progress', rawInput: { agent: 'general', description, prompt: 'p' } },
  ]
  const parents = (drafts: EventDraft[]) => drafts.flatMap((draft) => (draft.kind === 'tool.start' ? [[draft.toolCallId, draft.parentToolCallId ?? null]] : []))

  it('puts the steps of a child session under the subagent call whose description is the child title', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [
      ...task('call_a', 'Find routes'),
      ...task('call_b', 'Read config'),
      { sessionUpdate: 'tool_call', toolCallId: 'ses_B:call_1', title: 'Read config: read', kind: 'read', status: 'pending', ...child('ses_B', 'ses_root', 'Read config') },
      { sessionUpdate: 'tool_call', toolCallId: 'ses_A:call_2', title: 'Find routes: shell', kind: 'execute', status: 'pending', ...child('ses_A', 'ses_root', 'Find routes') },
      { sessionUpdate: 'tool_call', toolCallId: 'ses_B:call_3', title: 'Read config: read', kind: 'read', status: 'pending', ...child('ses_B', 'ses_root', 'Read config') },
    ])
    expect(parents(drafts)).toEqual([['call_a', null], ['call_b', null], ['ses_B:call_1', 'call_b'], ['ses_A:call_2', 'call_a'], ['ses_B:call_3', 'call_b']])
  })

  it('takes the only open subagent call when the child title differs, and nests a grandchild under the call inside its parent child session', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [
      ...task('call_a', 'Outer'),
      { sessionUpdate: 'tool_call', toolCallId: 'ses_A:call_inner', title: 'subagent', kind: 'think', status: 'pending', rawInput: {}, ...child('ses_A', 'ses_root', 'Outer (@general subagent)') },
      { sessionUpdate: 'tool_call_update', toolCallId: 'ses_A:call_inner', status: 'in_progress', rawInput: { description: 'Inner' }, ...child('ses_A', 'ses_root', 'Outer (@general subagent)') },
      { sessionUpdate: 'tool_call', toolCallId: 'ses_B:call_1', title: 'Inner: read', kind: 'read', status: 'pending', ...child('ses_B', 'ses_A', 'Inner') },
    ])
    expect(parents(drafts)).toEqual([['call_a', null], ['ses_A:call_inner', 'call_a'], ['ses_B:call_1', 'ses_A:call_inner']])
  })

  it('leaves a child step with no matching subagent call at the top, and gives its text the same parent', () => {
    const mapper = new UpdateMapper()
    expect(parents(run(mapper, [{ sessionUpdate: 'tool_call', toolCallId: 'ses_X:call_1', title: 'x', kind: 'read', status: 'pending', ...child('ses_X', 'ses_root', 'x') }]))).toEqual([['ses_X:call_1', null]])
    const other = new UpdateMapper()
    run(other, task('call_a', 'Find'))
    const text = run(other, [{ sessionUpdate: 'agent_message_chunk', messageId: 'm', content: { type: 'text', text: 'hi' }, ...child('ses_A', 'ses_root', 'Find') }])
    expect(text).toEqual([{ kind: 'assistant.delta', messageId: 'm', text: 'hi', parentToolCallId: 'call_a' }])
  })

  it('gives two parallel subagents with the same description each their own children', () => {
    const mapper = new UpdateMapper()
    const drafts = run(mapper, [
      ...task('call_a', 'Same'),
      ...task('call_b', 'Same'),
      { sessionUpdate: 'tool_call', toolCallId: 'ses_A:call_1', title: 'x', kind: 'read', status: 'pending', ...child('ses_A', 'ses_root', 'Same') },
      { sessionUpdate: 'tool_call', toolCallId: 'ses_B:call_1', title: 'x', kind: 'read', status: 'pending', ...child('ses_B', 'ses_root', 'Same') },
    ])
    expect(parents(drafts).slice(2)).toEqual([['ses_A:call_1', 'call_a'], ['ses_B:call_1', 'call_b']])
  })

  it('forgets the children of one turn at its end, so another turn can reuse a session id', () => {
    const mapper = new UpdateMapper()
    run(mapper, [...task('call_a', 'Find'), { sessionUpdate: 'tool_call', toolCallId: 'ses_A:call_1', title: 'x', kind: 'read', status: 'pending', ...child('ses_A', 'ses_root', 'Find') }])
    mapper.endTurn()
    const drafts = run(mapper, [...task('call_z', 'Find'), { sessionUpdate: 'tool_call', toolCallId: 'ses_A:call_2', title: 'x', kind: 'read', status: 'pending', ...child('ses_A', 'ses_root', 'Find') }])
    expect(parents(drafts).slice(1)).toEqual([['ses_A:call_2', 'call_z']])
  })
})

describe('a subagent result', () => {
  const response = (toolResponse: Record<string, unknown>): SessionUpdate => ({ sessionUpdate: 'tool_call_update', toolCallId: 'k1', _meta: { claudeCode: { toolName: 'Agent', toolResponse } } })
  const facts = (drafts: EventDraft[]) => drafts.flatMap((draft) => (draft.kind === 'tool.update' && draft.subagent !== undefined ? [draft.subagent] : []))

  it('keeps the small facts of a finished foreground subagent and its handed-back report', () => {
    const mapper = new UpdateMapper()
    mapper.map({ sessionUpdate: 'tool_call', toolCallId: 'k1', title: 'Task', kind: 'think', status: 'pending' })
    const drafts = mapper.map(response({ status: 'completed', agentId: 'a1', agentType: 'Explore', totalDurationMs: 3782, totalTokens: 26000, totalToolUseCount: 1, resolvedModel: 'claude-opus-5-5', handbackReport: { text: 'one entry' }, prompt: 'secret prompt' }))
    expect(facts(drafts)).toEqual([{ status: 'completed', agentType: 'Explore', durationMs: 3782, tokens: 26000, toolUses: 1, model: 'claude-opus-5-5', report: 'one entry' }])
  })

  it('marks a launch that returned at once as background', () => {
    const mapper = new UpdateMapper()
    mapper.map({ sessionUpdate: 'tool_call', toolCallId: 'k1', title: 'Task', kind: 'think', status: 'pending' })
    expect(facts(mapper.map(response({ isAsync: true, status: 'async_launched', agentId: 'a1' })))).toEqual([{ background: true, status: 'async_launched' }])
  })

  it('ignores the tool response of a tool that is not a subagent, and caps a long report', () => {
    const mapper = new UpdateMapper()
    mapper.map({ sessionUpdate: 'tool_call', toolCallId: 'k1', title: 'Bash', kind: 'execute', status: 'pending' })
    expect(facts(mapper.map(response({ stdout: 'x', interrupted: false })))).toEqual([])
    const long = facts(mapper.map(response({ agentId: 'a1', handbackReport: { text: 'x'.repeat(9000) } })))
    expect(long[0]?.report).toHaveLength(4000)
  })
})

describe('settling a message after the turn', () => {
  it('closes the open message without ending the turn, and the same id continues the text', () => {
    const mapper = new UpdateMapper()
    run(mapper, [chunk(null, 'The build '), chunk(null, 'is green.')])
    expect(mapper.settleMessages()).toEqual([{ kind: 'assistant', messageId: 'message-1', text: 'The build is green.' }])
    expect(mapper.settleMessages()).toEqual([])
    run(mapper, [chunk(null, ' Done.')])
    expect(mapper.settleMessages()).toEqual([{ kind: 'assistant', messageId: 'message-1', text: 'The build is green. Done.' }])
  })
})
