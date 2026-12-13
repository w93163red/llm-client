import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { chatRegistry, forgetSessionChat } from '../src/chat/registry.ts'
import { SessionChat } from '../src/chat/session-chat.ts'
import type { MishuMessage } from '../src/chat/types.ts'
import { useSessionChat } from '../src/chat/use-session-chat.ts'
import { fakeServer, logOf, tick } from './chat-harness.ts'

const opened: SessionChat[] = []
const open = (server: ReturnType<typeof fakeServer>, id = 's1') => {
  const session = new SessionChat(server.api, id)
  session.retain()
  opened.push(session)
  return session
}

afterEach(() => {
  cleanup()
  for (const session of opened.splice(0)) session.dispose()
})

const running = { kind: 'status', status: { state: 'running' } }
const idle = { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } }
const roles = (messages: readonly MishuMessage[]) => messages.map((message) => message.role)

describe('a session that other writers also use', () => {
  it('shows a message from another browser, then streams the turn it started', async () => {
    const server = fakeServer()
    const session = open(server)
    await server.replay([])
    await server.play(logOf([
      { kind: 'user', id: 'theirs', text: 'from the phone', images: [] }, running,
      { kind: 'assistant.delta', messageId: 'm1', text: 'on it' },
    ]))
    expect(session.chat.status).toBe('streaming')
    expect(roles(session.chat.messages)).toEqual(['user', 'assistant'])
    expect(session.chat.messages[0]?.id).toBe('theirs')
    await server.play(logOf([{ kind: 'assistant', messageId: 'm1', text: 'on it' }, idle], 10))
    expect(session.chat.status).toBe('ready')
    expect(session.getSnapshot().run).toEqual({ state: 'idle', stopReason: 'end_turn' })
  })

  it('keeps the order when a finished turn and the next user message arrive in the same tick', async () => {
    const server = fakeServer()
    const session = open(server)
    await server.replay([])
    const burst = logOf([
      { kind: 'user', id: 'u1', text: 'one', images: [] }, running, ...Array.from({ length: 60 }, () => ({ kind: 'assistant.delta', messageId: 'm1', text: 'first ' })), { kind: 'assistant', messageId: 'm1', text: 'first '.repeat(60) }, idle,
      { kind: 'user', id: 'u2', text: 'two', images: [] }, running, { kind: 'assistant.delta', messageId: 'm2', text: 'second' }, { kind: 'assistant', messageId: 'm2', text: 'second' }, idle,
    ])
    for (const event of burst) server.push(event)
    await tick()
    await tick()
    expect(session.chat.messages.map((message) => message.id)).toEqual(['u1', 'a-2', 'u2', 'a-66'])
    expect(session.chat.status).toBe('ready')
  })

  it('reports synced only once the reply of a running turn is already in the Chat', async () => {
    const server = fakeServer()
    const session = open(server)
    const seen: number[] = []
    session.subscribe(() => { if (session.getSnapshot().synced) seen.push(session.chat.messages.length) })
    await server.replay(logOf([{ kind: 'user', id: 'u1', text: 'go', images: [] }, running, { kind: 'assistant.delta', messageId: 'm1', text: 'half' }]))
    expect(seen).toEqual([2])
  })

  it('publishes the user message, the run state and the error that ended a turn as one snapshot', async () => {
    const server = fakeServer()
    const session = open(server)
    await server.replay([])
    const seen: [string, string[]][] = []
    session.subscribe(() => {
      const { run, messages } = session.getSnapshot()
      seen.push([run.state, messages.flatMap((message) => message.parts.map((part) => part.type))])
    })
    for (const event of logOf([
      { kind: 'user', id: 'u1', text: 'please fail', images: [] }, running,
      { kind: 'error', message: 'Invalid request', source: 'prompt' }, { kind: 'status', status: { state: 'idle', stopReason: 'failed' } },
    ], 0)) server.push(event)
    await tick()
    await tick()
    expect(seen.at(-1)).toEqual(['idle', ['text', 'data-error']])
    expect(seen.filter(([state, parts]) => state === 'idle' && !parts.includes('data-error'))).toEqual([])
    expect(seen.filter(([, parts]) => parts.length > 0 && !parts.includes('data-error'))).toEqual([])
  })

  it('applies a late update to a message of an earlier turn without waiting for a turn to end', async () => {
    const server = fakeServer()
    const session = open(server)
    await server.replay(logOf([
      { kind: 'user', id: 'u1', text: 'go', images: [] }, running, { kind: 'tool.start', toolCallId: 'task', title: 'Task', toolKind: 'think', rawInput: { subagent_type: 'Explore' } }, idle,
      { kind: 'user', id: 'u2', text: 'next', images: [] }, running,
    ]))
    await server.play(logOf([{ kind: 'assistant.delta', messageId: 'cm', text: 'late', parentToolCallId: 'task' }], 50))
    const [, first] = session.chat.messages
    expect(JSON.stringify(first)).toContain('late')
    expect(session.getSnapshot().run.state).toBe('running')
  })
})

describe('sending', () => {
  it('sends to an idle session as a Chat message that keeps its id in the log', async () => {
    const server = fakeServer()
    const session = open(server)
    await server.replay([])
    server.whenPrompted((prompt) => {
      server.push(logOf([{ kind: 'user', id: prompt.clientMessageId ?? '', text: prompt.text, images: [], origin: undefined }], 1)[0] as never)
    })
    await session.send('hello', { images: [], files: [], mentions: ['src/a.ts'] })
    await tick()
    expect(server.sent).toEqual([{ text: 'hello', attachments: { images: [], files: [], mentions: ['src/a.ts'] }, deliver: 'now', clientMessageId: session.chat.messages[0]?.id }])
    expect(session.chat.messages).toHaveLength(1)
    expect(session.chat.messages[0]).toMatchObject({ role: 'user', metadata: { at: '2026-11-10T11:58:48.000Z' } })
  })

  it('sends to a running session through the prompt route alone, so the server can steer or queue it', async () => {
    const server = fakeServer()
    const session = open(server)
    await server.replay(logOf([{ kind: 'user', id: 'u1', text: 'go', images: [] }, running]))
    await session.send('steer this')
    await session.send('later', undefined, 'queue')
    expect(server.sent).toEqual([
      { text: 'steer this', attachments: expect.anything() as unknown, deliver: 'now', clientMessageId: undefined },
      { text: 'later', attachments: expect.anything() as unknown, deliver: 'queue', clientMessageId: undefined },
    ])
    expect(session.chat.messages.map((message) => message.id)).toEqual(['u1'])
    expect(session.chat.status).toBe('ready')
  })

  it('drops the message it showed and rejects when the server refuses the prompt', async () => {
    const server = fakeServer()
    const session = open(server)
    await server.replay([])
    server.whenPrompted(() => { throw new Error('the agent is stopping') })
    await expect(session.send('hello')).rejects.toThrow('the agent is stopping')
    expect(session.chat.messages).toEqual([])
    expect(session.chat.status).toBe('ready')
    expect(session.chat.error).toBeUndefined()
  })

  it('takes the log own id for a message the server delivered under another id', async () => {
    const server = fakeServer()
    const session = open(server)
    await server.replay([])
    server.whenPrompted(() => undefined)
    await session.send('queued text')
    server.push(logOf([{ kind: 'user', id: 'server-id', text: 'queued text', images: [] }], 1)[0] as never)
    await tick()
    expect(session.chat.messages.map((message) => message.id)).toEqual(['server-id'])
  })

  it('answers a permission, stops and edits the queue through the routes that stay outside the Chat', async () => {
    const calls: string[] = []
    const server = fakeServer()
    const api = { ...server.api, answerPermission: (_id: string, answer: { requestId: string; kind: string }) => { calls.push(`answer ${answer.requestId} ${answer.kind}`); return Promise.resolve() }, cancel: () => { calls.push('cancel'); return Promise.resolve() }, editQueued: (_id: string, messageId: string, text: string) => { calls.push(`edit ${messageId} ${text}`); return Promise.resolve() }, removeQueued: (_id: string, messageId: string) => { calls.push(`remove ${messageId}`); return Promise.resolve() }, resumeQueue: () => { calls.push('resume'); return Promise.resolve() } }
    const session = new SessionChat(api, 's1')
    await session.answerPermission('p1', 'reject_always')
    await session.stop()
    await session.editQueued('q1', 'new text')
    await session.removeQueued('q2')
    await session.resumeQueue()
    expect(calls).toEqual(['answer p1 reject_always', 'cancel', 'edit q1 new text', 'remove q2', 'resume'])
  })
})

describe('the event stream', () => {
  it('continues from the cursor when the session is opened again, and keeps what it had', async () => {
    const server = fakeServer()
    const session = open(server)
    server.cursor('epoch1.0')
    await server.replay(logOf([{ kind: 'user', id: 'u1', text: 'one', images: [] }, running, { kind: 'assistant', messageId: 'm1', text: 'a' }, idle]))
    expect(server.opened).toEqual([undefined])
    session.release()
    expect(server.closes()).toBe(1)
    session.retain()
    expect(server.opened).toEqual([undefined, 'epoch1.3'])
    await server.replay(logOf([{ kind: 'user', id: 'u2', text: 'two', images: [] }], 4))
    expect(session.chat.messages.map((message) => message.id)).toEqual(['u1', 'a-2', 'u2'])
    expect(session.getSnapshot()).toMatchObject({ synced: true, syncs: 2, lastSeq: 4 })
  })

  it('starts over when the server no longer knows the cursor', async () => {
    const server = fakeServer()
    const session = open(server)
    server.cursor('epoch1.0')
    await server.replay(logOf([{ kind: 'user', id: 'u1', text: 'one', images: [] }]))
    server.reset()
    await tick()
    expect(session.chat.messages).toEqual([])
    expect(session.getSnapshot()).toMatchObject({ synced: false, lastSeq: -1 })
    await server.replay(logOf([{ kind: 'user', id: 'u9', text: 'again', images: [] }]))
    expect(session.chat.messages.map((message) => message.id)).toEqual(['u9'])
    session.release()
    session.retain()
    expect(server.opened.at(-1)).toBeUndefined()
  })

  it('keeps the events the server sends in the same tick as the reset that precedes them', async () => {
    const server = fakeServer()
    const session = open(server)
    server.push(logOf([{ kind: 'user', id: 'u1', text: 'one', images: [] }])[0] as never)
    server.reset()
    for (const event of logOf([{ kind: 'user', id: 'u9', text: 'again', images: [] }])) server.push(event)
    await tick()
    await server.replay([])
    expect(session.chat.messages.map((message) => message.id)).toEqual(['u9'])
    expect(session.getSnapshot()).toMatchObject({ synced: true, lastSeq: 0 })
  })

  it('shows a problem as a message of its own', async () => {
    const server = fakeServer()
    const session = open(server)
    await server.replay([])
    server.problem('The event stream closed.')
    await tick()
    expect(session.chat.messages[0]?.parts[0]).toMatchObject({ type: 'data-error', data: { message: 'The event stream closed.' } })
  })
})

describe('the registry and the hook', () => {
  it('forgets the Chat of a deleted session', () => {
    const server = fakeServer()
    const first = chatRegistry(server.api).get('gone')
    forgetSessionChat(server.api, 'gone')
    expect(chatRegistry(server.api).get('gone')).not.toBe(first)
  })

  it('gives a component the messages and run state of its session, and nothing for no session', async () => {
    const server = fakeServer()
    function Probe({ id }: { id: string | null }) {
      const view = useSessionChat(id, undefined, server.api)
      return <div data-testid="probe">{`${String(view.messages.length)} ${view.run.state} ${String(view.synced)}`}</div>
    }
    const view = render(<Probe id="hooked" />)
    await act(async () => { await server.replay(logOf([{ kind: 'user', id: 'u1', text: 'hi', images: [] }, running])) })
    expect(screen.getByTestId('probe').textContent).toBe('1 running true')
    view.rerender(<Probe id={null} />)
    expect(screen.getByTestId('probe').textContent).toBe('0 idle false')
  })
})
