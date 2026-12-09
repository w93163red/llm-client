import { describe, expect, it } from 'vitest'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { eventStream } from './fixtures.ts'

function run(bodies: Record<string, unknown>[]): ConversationState {
  const next = eventStream()
  return bodies.reduce<ConversationState>(
    (state, body) => conversationReducer(state, { type: 'event', event: next(body) }),
    initialConversation,
  )
}

describe('assistant deltas', () => {
  it('groups deltas by messageId into one block and keeps interleaved messages apart', () => {
    const state = run([
      { kind: 'assistant.delta', messageId: 'a', text: 'Hel' },
      { kind: 'reasoning.delta', messageId: 'r', text: 'thinking' },
      { kind: 'assistant.delta', messageId: 'a', text: 'lo, ' },
      { kind: 'assistant.delta', messageId: 'a', text: 'world' },
    ])
    expect(state.blocks).toEqual([
      { type: 'assistant', messageId: 'a', text: 'Hello, world', streaming: true },
      { type: 'reasoning', messageId: 'r', text: 'thinking', streaming: true },
    ])
  })

  it('replaces the streamed text with the final message and stops streaming', () => {
    const state = run([
      { kind: 'assistant.delta', messageId: 'a', text: 'Hel' },
      { kind: 'assistant', messageId: 'a', text: 'Hello.' },
    ])
    expect(state.blocks).toEqual([{ type: 'assistant', messageId: 'a', text: 'Hello.', streaming: false }])
  })

  it('stops streaming when the run goes idle without a final message', () => {
    const state = run([
      { kind: 'status', status: { state: 'running' } },
      { kind: 'assistant.delta', messageId: 'a', text: 'cut off' },
      { kind: 'status', status: { state: 'idle', stopReason: 'cancelled' } },
    ])
    expect(state.blocks).toEqual([{ type: 'assistant', messageId: 'a', text: 'cut off', streaming: false }])
    expect(state.run).toEqual({ state: 'idle', stopReason: 'cancelled' })
  })
})

describe('a failed turn', () => {
  it('shows the error and then the run idle with the outcome failed', () => {
    const state = run([
      { kind: 'status', status: { state: 'running' } },
      { kind: 'assistant.delta', messageId: 'a', text: 'half' },
      { kind: 'error', message: 'boom', source: 'prompt' },
      { kind: 'status', status: { state: 'idle', stopReason: 'failed' } },
    ])
    expect(state.blocks).toEqual([
      { type: 'assistant', messageId: 'a', text: 'half', streaming: false },
      { type: 'error', message: 'boom', endedTurn: true },
    ])
    expect(state.run).toEqual({ state: 'idle', stopReason: 'failed' })
  })

  it('does not mark an error that the turn survived', () => {
    const state = run([
      { kind: 'status', status: { state: 'running' } },
      { kind: 'error', message: 'tool crashed', source: 'agent' },
      { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
    ])
    expect(state.blocks).toEqual([{ type: 'error', message: 'tool crashed' }])
  })
})

describe('an error that is the text of an assistant message', () => {
  const failure = { kind: 'error', message: 'Request too large', source: 'agent', messageId: 'm1', notices: ['Falling back.'], retry: { action: 'pick-model' } }

  it('takes the place of the message instead of repeating it', () => {
    const state = run([
      { kind: 'status', status: { state: 'running' } },
      { kind: 'assistant.delta', messageId: 'm1', text: 'Request too large' },
      { kind: 'assistant', messageId: 'm1', text: 'Request too large\n\n' },
      failure,
      { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
    ])
    expect(state.blocks).toEqual([{ type: 'error', message: 'Request too large', notices: ['Falling back.'], pickModel: true }])
  })

  it('stays where the message was, among later blocks', () => {
    const state = run([
      { kind: 'assistant', messageId: 'm1', text: 'Request too large' },
      { kind: 'assistant', messageId: 'm2', text: 'later' },
      failure,
    ])
    expect(state.blocks.map((block) => block.type)).toEqual(['error', 'assistant'])
  })

  it('is appended when the message it names is not in the transcript', () => {
    const state = run([{ kind: 'assistant', messageId: 'other', text: 'kept' }, failure])
    expect(state.blocks.map((block) => block.type)).toEqual(['assistant', 'error'])
  })
})

describe('tool rows', () => {
  it('keeps one row per toolCallId across start, update and end', () => {
    const state = run([
      { kind: 'tool.start', toolCallId: 't1', title: 'Read', toolKind: 'read', rawInput: { file_path: 'a.ts' } },
      { kind: 'tool.start', toolCallId: 't2', title: 'Run', toolKind: 'execute', rawInput: { command: 'ls' } },
      { kind: 'tool.update', toolCallId: 't1', status: 'in_progress', content: [], output: 'partial' },
      { kind: 'tool.end', toolCallId: 't1', ok: true, output: '84 lines', fullOutputLength: 8, durationMs: 31 },
    ])
    expect(state.blocks.map((block) => block.type)).toEqual(['tool', 'tool'])
    expect(state.blocks[0]).toEqual({
      type: 'tool',
      toolCallId: 't1',
      title: 'Read',
      toolKind: 'read',
      status: 'completed',
      rawInput: { file_path: 'a.ts' },
      content: [],
      output: '84 lines',
      terminal: null,
      durationMs: 31,
      startedAt: '2026-11-10T11:58:48.000Z',
    })
    expect(state.blocks[1]).toMatchObject({ toolCallId: 't2', status: 'in_progress', title: 'Run' })
  })

  it('marks a failed tool end as failed', () => {
    const state = run([
      { kind: 'tool.start', toolCallId: 't1', title: 'Run', toolKind: 'execute', rawInput: null },
      { kind: 'tool.end', toolCallId: 't1', ok: false, output: 'boom', fullOutputLength: 4, durationMs: 5 },
    ])
    expect(state.blocks[0]).toMatchObject({ status: 'failed', output: 'boom' })
  })

  it('creates the row from an update that arrives before its start', () => {
    const state = run([{ kind: 'tool.update', toolCallId: 't9', status: 'in_progress', content: [], output: 'x' }])
    expect(state.blocks).toHaveLength(1)
    expect(state.blocks[0]).toMatchObject({ toolCallId: 't9', status: 'in_progress', output: 'x' })
  })
})

describe('permission requests', () => {
  const request = {
    kind: 'permission.request',
    requestId: 'p1',
    title: 'Edit a.ts',
    toolCallId: 't1',
    options: [{ optionId: 'o1', name: 'Allow once', kind: 'allow_once' }],
  }

  it('holds the request pending until it is resolved', () => {
    const asked = run([request])
    expect(asked.permissions).toEqual([
      { requestId: 'p1', title: 'Edit a.ts', toolCallId: 't1', options: [{ optionId: 'o1', name: 'Allow once', kind: 'allow_once' }] },
    ])
    const answered = run([request, { kind: 'permission.resolved', requestId: 'p1', outcome: { outcome: 'selected', kind: 'allow_once' } }])
    expect(answered.permissions).toEqual([])
  })

  it('clears the request when it is cancelled', () => {
    const state = run([request, { kind: 'permission.resolved', requestId: 'p1', outcome: { outcome: 'cancelled' } }])
    expect(state.permissions).toEqual([])
  })

  it('ignores a repeated request with the same id', () => {
    expect(run([request, { ...request }]).permissions).toHaveLength(1)
  })
})

describe('stream control', () => {
  it('ignores an event whose seq it has already applied', () => {
    const next = eventStream()
    const first = next({ kind: 'assistant.delta', messageId: 'a', text: 'x' })
    const once = conversationReducer(initialConversation, { type: 'event', event: first })
    const twice = conversationReducer(once, { type: 'event', event: first })
    expect(twice).toBe(once)
    expect(twice.blocks).toEqual([{ type: 'assistant', messageId: 'a', text: 'x', streaming: true }])
  })

  it('drops everything on reset so the replay can start over', () => {
    const state = run([{ kind: 'user', id: 'u', text: 'hi', images: [] }])
    expect(conversationReducer(state, { type: 'reset' })).toBe(initialConversation)
  })

  it('records when the run started and takes the title and usage', () => {
    const state = run([
      { kind: 'status', status: { state: 'running' } },
      { kind: 'title', text: 'Fix flaky retry test' },
      { kind: 'usage', used: 45200, size: 200000 },
    ])
    expect(state.run).toEqual({ state: 'running', since: '2026-11-10T11:58:48.000Z' })
    expect(state.title).toBe('Fix flaky retry test')
    expect(state.usage).toEqual({ used: 45200, size: 200000 })
  })
})

describe('commands and the attachments of a user message', () => {
  it('keeps the latest commands the agent announced, with their hints', () => {
    const state = run([
      { kind: 'commands', commands: [{ name: 'old', description: 'gone' }] },
      { kind: 'commands', commands: [{ name: 'review', description: 'Review it', hint: 'a file' }] },
    ])
    expect(state.commands).toEqual([{ name: 'review', description: 'Review it', hint: 'a file' }])
  })

  it('carries the PDFs and the mentions of a user message onto its block, and leaves them off when there are none', () => {
    const file = { id: 'a'.repeat(64), mimeType: 'application/pdf', bytes: 5, name: 'paper.pdf' }
    const state = run([
      { kind: 'user', id: 'u1', text: 'read @src/a.ts', images: [], files: [file], mentions: ['src/a.ts'] },
      { kind: 'user', id: 'u2', text: 'plain', images: [] },
    ])
    expect(state.blocks[0]).toMatchObject({ files: [file], mentions: ['src/a.ts'] })
    expect(state.blocks[1]).not.toHaveProperty('files')
    expect(state.blocks[1]).not.toHaveProperty('mentions')
  })
})

describe('subagent steps', () => {
  it('keeps the parent tool call on text, thinking, tools and plans, and keeps one plan for each parent', () => {
    const state = run([
      { kind: 'tool.start', toolCallId: 'k1', title: 'Task', toolKind: 'think', rawInput: {} },
      { kind: 'plan', entries: [{ content: 'top', priority: 'high', status: 'pending' }] },
      { kind: 'plan', entries: [{ content: 'inner', priority: 'high', status: 'pending' }], parentToolCallId: 'k1' },
      { kind: 'plan', entries: [{ content: 'top 2', priority: 'high', status: 'pending' }] },
      { kind: 'tool.start', toolCallId: 'c1', title: 'Read', toolKind: 'read', rawInput: {}, parentToolCallId: 'k1' },
      { kind: 'reasoning.delta', messageId: 'r1', text: 'hm', parentToolCallId: 'k1' },
      { kind: 'assistant.delta', messageId: 'm1', text: 'found', parentToolCallId: 'k1' },
      { kind: 'assistant', messageId: 'm1', text: 'found it', parentToolCallId: 'k1' },
    ])
    expect(state.blocks.map((block) => [block.type, 'parent' in block ? block.parent : undefined])).toEqual([
      ['tool', undefined], ['plan', undefined], ['plan', 'k1'], ['tool', 'k1'], ['reasoning', 'k1'], ['assistant', 'k1'],
    ])
    expect(state.blocks.flatMap((block) => (block.type === 'plan' ? [block.entries[0]?.content] : []))).toEqual(['top 2', 'inner'])
  })

  it('takes the input a later update brings, so the Task row learns its type', () => {
    const state = run([
      { kind: 'tool.start', toolCallId: 'k1', title: 'Task', toolKind: 'think', rawInput: {} },
      { kind: 'tool.update', toolCallId: 'k1', status: 'pending', content: [], rawInput: { subagent_type: 'Explore', description: 'Find' } },
      { kind: 'tool.update', toolCallId: 'k1', status: 'in_progress', content: [] },
    ])
    expect(state.blocks[0]).toMatchObject({ rawInput: { subagent_type: 'Explore', description: 'Find' } })
  })
})

describe('interactive UI surfaces', () => {
  const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'
  const create = (surfaceId: string) => ({ kind: 'ui', surfaceId, messages: [{ version: '1.0', createSurface: { surfaceId, catalogId: CATALOG } }] })
  const update = (surfaceId: string) => ({ kind: 'ui', surfaceId, messages: [{ version: '1.0', updateDataModel: { surfaceId, path: '/x', value: 1 } }] })
  const remove = (surfaceId: string) => ({ kind: 'ui', surfaceId, messages: [{ version: '1.0', deleteSurface: { surfaceId } }] })
  const surfaces = (state: ConversationState) => state.blocks.flatMap((block) => (block.type === 'ui' ? [block] : []))

  it('appends a block at the position of the create batch', () => {
    const state = run([
      { kind: 'assistant', messageId: 'a', text: 'Pick one' },
      create('form'),
      { kind: 'assistant', messageId: 'b', text: 'Thanks' },
    ])
    expect(state.blocks.map((block) => block.type)).toEqual(['assistant', 'ui', 'assistant'])
    expect(surfaces(state)[0]).toMatchObject({ surfaceId: 'form', deleted: false })
  })

  it('adds later messages to the same block in place', () => {
    const before = run([create('form'), { kind: 'assistant', messageId: 'b', text: 'Waiting' }])
    const next = eventStream(10)
    const after = conversationReducer(before, { type: 'event', event: next(update('form')) })
    expect(after.blocks.map((block) => block.type)).toEqual(['ui', 'assistant'])
    expect(surfaces(after)[0]?.messages).toHaveLength(2)
    expect(after.blocks[0]).not.toBe(before.blocks[0])
    expect(before.blocks[0]).toMatchObject({ messages: [expect.anything()] })
  })

  it('keeps separate surfaces apart', () => {
    const state = run([create('one'), create('two'), update('one')])
    expect(surfaces(state).map((block) => [block.surfaceId, block.messages.length])).toEqual([['one', 2], ['two', 1]])
  })

  it('keeps a deleted surface in the list marked deleted, and a recreate starts a new block', () => {
    const deleted = run([create('form'), remove('form')])
    expect(deleted.blocks).toHaveLength(1)
    expect(surfaces(deleted)[0]).toMatchObject({ deleted: true, messages: [expect.anything(), expect.anything()] })

    const recreated = run([create('form'), remove('form'), update('form'), create('form')])
    expect(surfaces(recreated).map((block) => [block.deleted, block.messages.length])).toEqual([[true, 2], [false, 1]])
  })

  it('keeps a surface that one batch deletes and creates again, and tags a block with the seq of its create', () => {
    const batch = { kind: 'ui', surfaceId: 'form', messages: [{ version: '1.0', deleteSurface: { surfaceId: 'form' } }, { version: '1.0', createSurface: { surfaceId: 'form', catalogId: CATALOG } }] }
    const state = run([create('form'), batch])
    expect(surfaces(state)).toHaveLength(1)
    expect(surfaces(state)[0]).toMatchObject({ deleted: false, since: 0 })
  })

  it('ignores updates for a surface that was never created', () => {
    expect(run([update('ghost'), remove('ghost')]).blocks).toEqual([])
  })

  it('ignores a replayed event with a sequence it already applied', () => {
    const next = eventStream()
    const first = next(create('form'))
    const once = conversationReducer(initialConversation, { type: 'event', event: first })
    const twice = conversationReducer(once, { type: 'event', event: first })
    expect(twice).toBe(once)
    expect(surfaces(twice)).toHaveLength(1)
  })

  it('counts a surface block in the turn end so the turn boundary keeps its place', () => {
    const state = run([create('form'), { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } }])
    expect(state.turnEnds[0]?.blocks).toBe(1)
  })
})
