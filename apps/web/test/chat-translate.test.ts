import { describe, expect, it } from 'vitest'
import { replay } from '../src/chat/replay.ts'
import { toolFacts } from '../src/chat/parts.ts'
import { EventTranslator } from '../src/chat/translate.ts'
import type { MishuMessage, MishuPart, ToolPart } from '../src/chat/types.ts'
import { eventStream } from './fixtures.ts'

const options = { attachmentUrl: (id: string) => `/attachments/${id}` }
const play = (bodies: readonly Record<string, unknown>[]) => replay(bodies.map(eventStream()), options)
const idle = { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } }
const running = { kind: 'status', status: { state: 'running' } }
const parts = (message: MishuMessage | undefined): MishuPart[] => message?.parts ?? []
const toolsOf = (message: MishuMessage | undefined): ToolPart[] => parts(message).filter((part): part is ToolPart => part.type === 'dynamic-tool')

describe('a turn', () => {
  it('opens one assistant message at its first event and closes it at idle, with the outcome on it', () => {
    const { messages } = play([{ kind: 'user', id: 'u1', text: 'hi', images: [] }, running, { kind: 'assistant', messageId: 'm1', text: 'hello' }, idle])
    expect(messages.map((message) => [message.id, message.role])).toEqual([['u1', 'user'], ['a-2', 'assistant']])
    expect(messages[1]?.metadata).toEqual({ outcome: 'end_turn', endedAt: '2026-11-10T11:58:48.000Z' })
    expect(messages[1]?.parts).toEqual([{ type: 'text', text: 'hello', state: 'done', providerMetadata: { mishu: { id: 'm1' } } }])
  })

  it('keeps a turn that is still running out of the finished messages and hands over its chunks', () => {
    const replayed = play([{ kind: 'user', id: 'u1', text: 'hi', images: [] }, running, { kind: 'assistant.delta', messageId: 'm1', text: 'he' }])
    expect(replayed.messages.map((message) => message.id)).toEqual(['u1'])
    expect(replayed.inflight?.map((chunk) => chunk.type)).toEqual(['start', 'text-start', 'text-delta'])
    expect(replayed.translator.meta.run).toEqual({ state: 'running', since: '2026-11-10T11:58:48.000Z' })
  })

  it('streams text and thinking as parts that close when the next part starts', () => {
    const [, reply] = play([
      { kind: 'user', id: 'u1', text: 'hi', images: [] }, running,
      { kind: 'reasoning.delta', messageId: 'r1', text: 'think' }, { kind: 'reasoning.delta', messageId: 'r1', text: 'ing' },
      { kind: 'assistant.delta', messageId: 'm1', text: 'one ' }, { kind: 'assistant.delta', messageId: 'm1', text: 'two' }, { kind: 'assistant', messageId: 'm1', text: 'one two' },
      idle,
    ]).messages
    expect(parts(reply)).toEqual([
      { type: 'reasoning', id: 'r1', text: 'thinking', state: 'done' },
      { type: 'text', text: 'one two', state: 'done', providerMetadata: { mishu: { id: 'm1' } } },
    ])
  })

  it('closes a text part when its final event arrives and a thinking part when the next part starts, before the turn ends', () => {
    const next = eventStream()
    const translator = new EventTranslator(options)
    const types = (bodies: Record<string, unknown>[]) => bodies.flatMap((body) => translator.push(next(body)).map((emission) => (emission.kind === 'chunk' ? emission.chunk.type : emission.kind)))
    expect(types([running, { kind: 'reasoning.delta', messageId: 'r1', text: 'a' }, { kind: 'assistant.delta', messageId: 'm1', text: 'b' }])).toEqual(['start', 'reasoning-start', 'reasoning-delta', 'reasoning-end', 'text-start', 'text-delta'])
    expect(types([{ kind: 'assistant', messageId: 'm1', text: 'b' }])).toEqual(['text-end'])
    expect(types([{ kind: 'reasoning.delta', messageId: 'r2', text: 'c' }, { kind: 'tool.start', toolCallId: 't1', title: 'Read', toolKind: 'read', rawInput: {} }])).toEqual(['reasoning-start', 'reasoning-delta', 'reasoning-end', 'tool-input-start', 'tool-input-available'])
  })

  it('records a finish reason for a stopped turn and a failed one', () => {
    const stopped = new EventTranslator(options)
    const next = eventStream()
    stopped.push(next(running))
    stopped.push(next({ kind: 'assistant.delta', messageId: 'm', text: 'x' }))
    const out = stopped.push(next({ kind: 'status', status: { state: 'idle', stopReason: 'cancelled' } }))
    expect(out.map((emission) => (emission.kind === 'chunk' ? emission.chunk.type : emission.kind))).toEqual(['text-end', 'finish', 'end'])
    expect(out.find((emission) => emission.kind === 'chunk' && emission.chunk.type === 'finish')).toMatchObject({ chunk: { finishReason: 'interrupted', messageMetadata: { outcome: 'cancelled' } } })
    const failed = new EventTranslator(options)
    failed.push(next(running))
    failed.push(next({ kind: 'assistant.delta', messageId: 'm', text: 'x' }))
    const end = failed.push(next({ kind: 'status', status: { state: 'idle', stopReason: 'failed' } }))
    expect(end.find((emission) => emission.kind === 'chunk' && emission.chunk.type === 'finish')).toMatchObject({ chunk: { finishReason: 'error' } })
  })

  it('ignores an event it has already seen', () => {
    const next = eventStream()
    const translator = new EventTranslator(options)
    const event = next({ kind: 'user', id: 'u1', text: 'hi', images: [] })
    expect(translator.push(event)).toHaveLength(1)
    expect(translator.push(event)).toEqual([])
  })
})

describe('user messages', () => {
  it('carries text, the images and files as file parts, and the rest as metadata', () => {
    const image = { id: 'a'.repeat(64), mimeType: 'image/png', bytes: 7 } as const
    const file = { id: 'b'.repeat(64), mimeType: 'application/pdf', bytes: 9, name: 'paper.pdf' } as const
    const { messages } = play([{ kind: 'user', id: 'u1', text: 'look', images: [image], files: [file], mentions: ['src/a.ts'], origin: 'a2ui', replayed: true }])
    expect(messages[0]).toEqual({
      id: 'u1',
      role: 'user',
      parts: [
        { type: 'file', mediaType: 'image/png', url: `/attachments/${image.id}` },
        { type: 'file', mediaType: 'application/pdf', url: `/attachments/${file.id}`, filename: 'paper.pdf' },
        { type: 'text', text: 'look' },
      ],
      metadata: { at: '2026-11-10T11:58:48.000Z', origin: 'a2ui', mentions: ['src/a.ts'], images: [image], files: [file], replayed: true },
    })
  })

  it('turns a user message that arrives inside a running turn into a steering part of the reply', () => {
    const { messages } = play([
      { kind: 'user', id: 'u1', text: 'first', images: [] }, running,
      { kind: 'assistant.delta', messageId: 'm1', text: 'working' },
      { kind: 'user', id: 'u2', text: 'also this', images: [] },
      { kind: 'assistant.delta', messageId: 'm2', text: 'ok' },
      idle,
    ])
    expect(messages.map((message) => message.id)).toEqual(['u1', 'a-2'])
    const steering = parts(messages[1]).find((part) => part.type === 'steering-message')
    expect(steering).toEqual({ type: 'steering-message', id: 'u2', parts: [{ type: 'text', text: 'also this', providerMetadata: { mishu: { at: '2026-11-10T11:58:48.000Z' } } }] })
    expect(parts(messages[1]).map((part) => part.type)).toEqual(['text', 'steering-message', 'text'])
  })

  it('puts the snapshot flag on the user message, and keeps the reason in a hidden part', () => {
    const { messages } = play([
      { kind: 'user', id: 'u1', text: 'hi', images: [] }, running,
      { kind: 'checkpoint', userId: 'u1', snapshot: null, why: 'too slow' }, idle,
      { kind: 'user', id: 'u2', text: 'again', images: [] },
      { kind: 'checkpoint', userId: 'u2', snapshot: 'abc' },
    ])
    expect(messages.filter((message) => message.role === 'user').map((message) => message.metadata?.snapshot)).toEqual([false, true])
    const hidden = parts(messages.find((message) => message.role === 'assistant')).find((part) => part.type === 'data-checkpoint')
    expect(hidden).toEqual({ type: 'data-checkpoint', id: 'u1', data: { userId: 'u1', snapshot: false, why: 'too slow' } })
  })
})

describe('tool calls', () => {
  it('starts running, takes its real input from an update, and ends with its output', () => {
    const [, reply] = play([
      { kind: 'user', id: 'u1', text: 'go', images: [] }, running,
      { kind: 'tool.start', toolCallId: 't1', title: 'Run', toolKind: 'execute', rawInput: {} },
      { kind: 'tool.update', toolCallId: 't1', status: 'in_progress', rawInput: { command: 'ls' }, content: [], terminal: { id: 'term', data: 'a\n' } },
      { kind: 'tool.update', toolCallId: 't1', status: 'in_progress', content: [], terminal: { id: 'term', data: 'b\n', exit: { code: 0, signal: null } } },
      { kind: 'tool.end', toolCallId: 't1', ok: true, output: 'a\nb\n', fullOutputLength: 4, durationMs: 12 },
      idle,
    ]).messages
    const [tool] = toolsOf(reply)
    expect(tool).toMatchObject({ type: 'dynamic-tool', toolName: 'execute', state: 'output-available', input: { command: 'ls' }, preliminary: false })
    expect(toolFacts(tool as ToolPart)).toMatchObject({ title: 'Run', status: 'completed', rawInput: { command: 'ls' }, output: 'a\nb\n', durationMs: 12 })
    expect(parts(reply).find((part) => part.type === 'data-terminal')).toEqual({ type: 'data-terminal', id: 't1', data: { data: 'a\nb\n', exit: { code: 0, signal: null } } })
  })

  it('keeps the diff content and a running status until the call ends', () => {
    const diff = { type: 'diff', path: 'a.ts', oldText: 'x', newText: 'y' } as const
    const mid = play([running, { kind: 'tool.start', toolCallId: 't1', title: 'Edit', toolKind: 'edit', rawInput: {} }, { kind: 'tool.update', toolCallId: 't1', status: 'in_progress', content: [diff] }])
    const builder = mid.inflight ?? []
    expect(builder.map((chunk) => chunk.type)).toEqual(['start', 'tool-input-start', 'tool-input-available', 'tool-output-available'])
    expect(builder[3]).toMatchObject({ preliminary: true, output: { status: 'in_progress', content: [diff], output: '' } })
  })

  it('ends a failed call as an error that still holds its content', () => {
    const diff = { type: 'diff', path: 'a.ts', oldText: null, newText: 'y' } as const
    const [, reply] = play([
      { kind: 'user', id: 'u1', text: 'go', images: [] }, running,
      { kind: 'tool.start', toolCallId: 't1', title: 'Edit', toolKind: 'edit', rawInput: {} },
      { kind: 'tool.update', toolCallId: 't1', status: 'failed', content: [diff] },
      { kind: 'tool.end', toolCallId: 't1', ok: false, output: 'no such file', fullOutputLength: 12, durationMs: 3 },
      idle,
    ]).messages
    const [tool] = toolsOf(reply)
    expect(tool).toMatchObject({ state: 'output-error', errorText: 'no such file' })
    expect(toolFacts(tool as ToolPart)).toMatchObject({ status: 'failed', output: 'no such file', content: [diff], durationMs: 3 })
  })

  it('makes a call that is only ever updated, with no start', () => {
    const [, reply] = play([{ kind: 'user', id: 'u1', text: 'go', images: [] }, running, { kind: 'tool.update', toolCallId: 'late', status: 'completed', content: [], output: 'done' }, idle]).messages
    expect(toolFacts(toolsOf(reply)[0] as ToolPart)).toMatchObject({ title: '', toolKind: 'other', status: 'completed', output: 'done' })
  })
})

describe('subagents', () => {
  const task = { kind: 'tool.start', toolCallId: 'task', title: 'Task', toolKind: 'think', rawInput: { subagent_type: 'Explore', description: 'look around' } }

  it('folds a subagent into its parent call as a child message, approvals included', () => {
    const [, reply] = play([
      { kind: 'user', id: 'u1', text: 'go', images: [] }, running, task,
      { kind: 'assistant.delta', messageId: 'cm', text: 'looking', parentToolCallId: 'task' },
      { kind: 'tool.start', toolCallId: 'c1', title: 'Read', toolKind: 'read', rawInput: { file_path: 'a.ts' }, parentToolCallId: 'task' },
      { kind: 'permission.request', requestId: 'p1', title: 'Read a.ts', toolCallId: 'c1', options: [{ optionId: 'o', name: 'Allow', kind: 'allow_once' }] },
      { kind: 'permission.resolved', requestId: 'p1', outcome: { outcome: 'selected', kind: 'allow_once' } },
      { kind: 'tool.end', toolCallId: 'c1', ok: true, output: '3 lines', fullOutputLength: 7, durationMs: 4 },
      { kind: 'plan', entries: [{ content: 'step', priority: 'high', status: 'completed' }], parentToolCallId: 'task' },
      { kind: 'tool.update', toolCallId: 'task', status: 'completed', content: [], subagent: { tokens: 10, report: 'found it' } },
      { kind: 'tool.end', toolCallId: 'task', ok: true, output: 'done', fullOutputLength: 4, durationMs: 50 },
      idle,
    ]).messages
    expect(parts(reply).map((part) => part.type)).toEqual(['dynamic-tool'])
    const facts = toolFacts(toolsOf(reply)[0] as ToolPart)
    expect(facts).toMatchObject({ status: 'completed', subagent: { tokens: 10, report: 'found it' }, output: 'done' })
    const child = facts.child as MishuMessage
    expect(child.parts.map((part) => part.type)).toEqual(['text', 'dynamic-tool', 'data-plan'])
    const read = toolFacts(toolsOf(child)[0] as ToolPart)
    expect(read).toMatchObject({ title: 'Read', status: 'completed', output: '3 lines', approval: { requestId: 'p1', approved: true, reason: 'allow_once' } })
    expect(read.approval?.descriptor).toEqual({ title: 'Read a.ts', options: [{ optionId: 'o', name: 'Allow', kind: 'allow_once' }] })
  })

  it('updates the child of a call from an earlier turn in place', () => {
    const replayed = play([
      { kind: 'user', id: 'u1', text: 'go', images: [] }, running, { ...task, rawInput: { subagent_type: 'Explore', run_in_background: true } }, idle,
      { kind: 'user', id: 'u2', text: 'more', images: [] }, running,
      { kind: 'assistant.delta', messageId: 'cm', text: 'late news', parentToolCallId: 'task' },
      idle,
    ])
    expect(replayed.messages.map((message) => message.id)).toEqual(['u1', 'a-2', 'u2'])
    const child = toolFacts(toolsOf(replayed.messages[1])[0] as ToolPart).child
    expect(child?.parts).toEqual([{ type: 'text', text: 'late news', state: 'streaming', providerMetadata: { mishu: { id: 'cm' } } }])
  })

  it('records on the last turn end which calls got subagent steps after it, and not the ones that got them before', () => {
    const { translator } = play([
      { kind: 'user', id: 'u1', text: 'go', images: [] }, running,
      { ...task, rawInput: { subagent_type: 'Explore' } }, { kind: 'tool.start', toolCallId: 'early', title: 'Read', toolKind: 'read', rawInput: {}, parentToolCallId: 'task' },
      { kind: 'tool.start', toolCallId: 'other', title: 'Task', toolKind: 'think', rawInput: { subagent_type: 'Explore' } }, idle,
      { kind: 'tool.start', toolCallId: 'late', title: 'Read', toolKind: 'read', rawInput: {}, parentToolCallId: 'task' },
      { kind: 'tool.start', toolCallId: 'later', title: 'Read', toolKind: 'read', rawInput: {}, parentToolCallId: 'task' },
    ])
    expect(translator.meta.turnEnds.map((end) => end.lateToolCalls)).toEqual([['task']])
  })

  it('leaves a call at the top level when its parent is not a known call', () => {
    const [, reply] = play([{ kind: 'user', id: 'u1', text: 'go', images: [] }, running, { kind: 'tool.start', toolCallId: 'x', title: 'Read', toolKind: 'read', rawInput: {}, parentToolCallId: 'unknown' }, idle]).messages
    expect(toolsOf(reply).map((part) => part.toolCallId)).toEqual(['x'])
  })
})

describe('permissions', () => {
  const ask = { kind: 'permission.request', requestId: 'p1', title: 'Run ls', toolCallId: 't1', options: [{ optionId: 'a', name: 'Allow', kind: 'allow_once' }, { optionId: 'r', name: 'Reject always', kind: 'reject_always' }] }
  const call = { kind: 'tool.start', toolCallId: 't1', title: 'Run', toolKind: 'execute', rawInput: {} }

  it('asks on the tool call with all four kinds of answer in the descriptor, and lists it as pending', () => {
    const replayed = play([{ kind: 'user', id: 'u1', text: 'go', images: [] }, running, call, ask])
    const builder = replayed.inflight ?? []
    expect(builder.at(-1)).toEqual({ type: 'tool-approval-request', approvalId: 'p1', toolCallId: 't1', approvalDescriptor: { title: 'Run ls', options: ask['options'] } })
    expect(replayed.translator.meta.permissions).toEqual([{ requestId: 'p1', title: 'Run ls', options: ask['options'], toolCallId: 't1' }])
  })

  it('records an allow as an approved response and a rejection as a denied call', () => {
    const answered = (kind: string) => play([{ kind: 'user', id: 'u1', text: 'go', images: [] }, running, call, ask, { kind: 'permission.resolved', requestId: 'p1', outcome: { outcome: 'selected', kind } }, idle])
    const allowed = toolFacts(toolsOf(answered('allow_always').messages[1])[0] as ToolPart)
    expect(allowed.approval).toMatchObject({ approved: true, reason: 'allow_always' })
    const rejected = answered('reject_once')
    expect(toolsOf(rejected.messages[1])[0]).toMatchObject({ state: 'output-denied', approval: { approved: false, reason: 'reject_once' } })
    expect(rejected.translator.meta.permissions).toEqual([])
  })

  it('asks without a tool call as a data part that records the outcome', () => {
    const bare = { ...ask, toolCallId: undefined }
    const [, reply] = play([{ kind: 'user', id: 'u1', text: 'go', images: [] }, running, bare, { kind: 'permission.resolved', requestId: 'p1', outcome: { outcome: 'cancelled' } }, idle]).messages
    expect(parts(reply)).toEqual([{ type: 'data-permission', id: 'p1', data: { requestId: 'p1', title: 'Run ls', options: ask['options'], outcome: 'cancelled' } }])
  })

  it('ignores a request it already holds', () => {
    const replayed = play([running, call, ask, ask])
    expect(replayed.translator.meta.permissions).toHaveLength(1)
  })
})

describe('parts that update in place', () => {
  const plan = (status: string) => ({ kind: 'plan', entries: [{ content: 'step', priority: 'high', status }] })

  it('keeps one plan and moves it forward, even from a later turn', () => {
    const { messages, translator } = play([
      { kind: 'user', id: 'u1', text: 'go', images: [] }, running, plan('pending'), idle,
      { kind: 'user', id: 'u2', text: 'go on', images: [] }, running, plan('completed'), idle,
    ])
    expect(messages.map((message) => message.id)).toEqual(['u1', 'a-2', 'u2'])
    expect(parts(messages[1])).toEqual([{ type: 'data-plan', id: 'plan', data: { turn: 1, entries: [{ content: 'step', status: 'completed' }] } }])
    expect(translator.meta.turnEnds.map((end) => end.outcome)).toEqual(['end_turn', 'end_turn'])
  })

  it('accumulates the messages of a surface, hides a deleted one, and starts a new part when it comes back', () => {
    const create = { version: '1.0', createSurface: { surfaceId: 's1', catalogId: 'c' } }
    const update = { version: '1.0', updateComponents: { surfaceId: 's1', components: [] } }
    const del = { version: '1.0', deleteSurface: { surfaceId: 's1' } }
    const ui = (messages: object[]) => ({ kind: 'ui', surfaceId: 's1', messages })
    const { messages } = play([{ kind: 'user', id: 'u1', text: 'go', images: [] }, running, ui([create]), ui([update]), ui([del]), ui([create]), idle])
    const surfaces = parts(messages[1]).filter((part) => part.type === 'data-ui')
    expect(surfaces.map((part) => [part.id, part.data.messages.length, part.data.deleted, part.data.placement])).toEqual([['s1', 3, true, 'inline'], ['s1#1', 1, false, 'inline']])
  })
})

describe('errors, branches and imports', () => {
  it('shows an error where the failed reply was, keeps its notices and marks the failed turn as ended', () => {
    const [, reply] = play([
      { kind: 'user', id: 'u1', text: 'go', images: [] }, running,
      { kind: 'assistant', messageId: 'm1', text: 'raw failure text' },
      { kind: 'error', message: 'Rate limited', source: 'agent', messageId: 'm1', notices: ['try later'], retry: { action: 'pick-model' } },
      { kind: 'status', status: { state: 'idle', stopReason: 'failed' } },
    ]).messages
    expect(parts(reply).map((part) => part.type)).toEqual(['text', 'data-error'])
    expect(parts(reply)[1]).toEqual({ type: 'data-error', id: 'error-3', data: { message: 'Rate limited', replaces: 'm1', notices: ['try later'], pickModel: true, endedTurn: true } })
  })

  it('puts a branch marker and an import marker in messages of their own', () => {
    const { messages } = play([
      { kind: 'branch', from: 'parent', fromTitle: 'Parent', beforeUserId: 'u9', context: 'forked', filesRestored: true, notice: 'careful' },
      { kind: 'imported', agent: 'claude', messages: 12, lastActivity: '2026-11-01T00:00:00.000Z' },
      { kind: 'user', id: 'u1', text: 'hi', images: [] },
    ])
    expect(messages.map((message) => message.role)).toEqual(['assistant', 'user'])
    expect(parts(messages[0]).map((part) => part.type)).toEqual(['data-branch', 'data-imported'])
    expect(parts(messages[0])[0]).toMatchObject({ data: { from: 'parent', fromTitle: 'Parent', beforeUserId: 'u9', context: 'forked', filesRestored: true, notice: 'careful' } })
  })

  it('builds a log with no status events from user and assistant messages in turn', () => {
    const { messages } = play([{ kind: 'user', id: 'u1', text: 'a', images: [] }, { kind: 'assistant', messageId: 'm1', text: 'b' }, { kind: 'user', id: 'u2', text: 'c', images: [] }, { kind: 'assistant', messageId: 'm2', text: 'd' }])
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
  })

  it('tracks the title, usage and commands, and what a client-side problem adds', () => {
    const replayed = play([{ kind: 'title', text: 'My task' }, { kind: 'usage', used: 5, size: 10 }, { kind: 'commands', commands: [{ name: 'help', description: 'Help' }] }])
    expect(replayed.translator.meta).toMatchObject({ title: 'My task', usage: { used: 5, size: 10 }, commands: [{ name: 'help', description: 'Help' }], lastSeq: 2 })
    expect(replayed.messages).toEqual([])
    const problem = replayed.translator.problem('The event stream closed.')
    expect(problem.map((emission) => (emission.kind === 'chunk' ? emission.chunk.type : emission.kind))).toEqual(['start', 'data-error'])
  })
})
