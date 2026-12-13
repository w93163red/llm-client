import { afterEach, describe, expect, it } from 'vitest'
import { SessionChat } from '../src/chat/session-chat.ts'
import { textOf } from '../src/chat/parts.ts'
import type { MishuMessage } from '../src/chat/types.ts'
import { fakeServer, logOf, tick } from './chat-harness.ts'

const opened: SessionChat[] = []
const open = (server: ReturnType<typeof fakeServer>) => {
  const session = new SessionChat(server.api, 's1')
  session.retain()
  opened.push(session)
  return session
}

afterEach(() => {
  for (const session of opened.splice(0)) session.dispose()
})

const earlier = logOf([
  { kind: 'user', id: 'u0', text: 'first question', images: [] },
  { kind: 'status', status: { state: 'running' } },
  { kind: 'assistant', messageId: 'a0', text: 'first answer' },
  { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
])

describe('a turn streamed through the Chat', () => {
  it('moves the Chat from submitted through streaming to ready, and keeps the parts that did not change', async () => {
    const server = fakeServer()
    const session = open(server)
    await server.replay(earlier)
    expect(session.chat.messages.map((message) => message.id)).toEqual(['u0', 'a-2'])
    expect(session.chat.status).toBe('ready')

    const seen: string[] = []
    session.chat['~registerStatusCallback'](() => { seen.push(session.chat.status) })
    const log = logOf([
      { kind: 'status', status: { state: 'running' } },
      { kind: 'reasoning.delta', messageId: 'r1', text: 'thinking' },
      { kind: 'tool.start', toolCallId: 't1', title: 'Read', toolKind: 'read', rawInput: { file_path: 'a.ts' } },
      { kind: 'tool.end', toolCallId: 't1', ok: true, output: '3 lines', fullOutputLength: 7, durationMs: 4 },
      { kind: 'assistant.delta', messageId: 'm1', text: 'Hello' },
      { kind: 'assistant.delta', messageId: 'm1', text: ' world' },
      { kind: 'assistant', messageId: 'm1', text: 'Hello world' },
      { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
    ], 100)
    const [running, ...rest] = log as [(typeof log)[number], ...typeof log]
    server.whenPrompted((prompt) => {
      server.push(logOf([{ kind: 'user', id: prompt.clientMessageId ?? 'none', text: prompt.text, images: [] }], 99)[0] as (typeof log)[number])
      server.push(running)
    })
    await session.send('next question')
    await tick()
    expect(session.chat.status).toBe('submitted')
    await server.play(rest.slice(0, 1))
    expect(session.chat.status).toBe('streaming')
    expect(session.chat.messages.at(-1)?.parts[0]).toMatchObject({ type: 'reasoning', text: 'thinking', state: 'streaming' })
    await server.play(rest.slice(1, 4))
    const [reasoning, tool] = session.chat.messages.at(-1)?.parts ?? []
    expect(reasoning).toMatchObject({ type: 'reasoning', state: 'done' })
    await server.play(rest.slice(4, 5))
    const grown = session.chat.messages.at(-1)
    expect(grown?.parts.map((part) => part.type)).toEqual(['reasoning', 'dynamic-tool', 'text'])
    expect(grown?.parts[0]).toBe(reasoning)
    expect(grown?.parts[1]).toBe(tool)
    expect(grown?.parts[2]).toMatchObject({ type: 'text', text: 'Hello world', state: 'streaming' })
    await server.play(rest.slice(5))

    await tick()
    expect(session.chat.status).toBe('ready')
    expect(seen).toEqual(['submitted', 'streaming', 'ready'])
    expect(session.chat.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(session.chat.messages[2]?.id).toBe(server.sent[0]?.clientMessageId)
    const reply = session.chat.messages[3] as MishuMessage
    expect(reply.parts.map((part) => part.type)).toEqual(['reasoning', 'dynamic-tool', 'text'])
    expect(reply.parts[2]).toMatchObject({ text: 'Hello world', state: 'done' })
    expect(reply.metadata).toEqual({ outcome: 'end_turn', endedAt: '2026-11-10T11:58:48.000Z' })
    expect(textOf(reply)).toBe('Hello world')
    expect(session.getSnapshot().run).toEqual({ state: 'idle', stopReason: 'end_turn' })
  })
})
