import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chatRegistry } from '../src/chat/registry.ts'
import { SessionChat } from '../src/chat/session-chat.ts'
import { ChatTranscript, resetCounts, rowCounts } from './chat-rows.tsx'
import { fakeServer, logOf } from './chat-harness.ts'
import { NOW } from './fixtures.ts'

const TURNS = 12

function longSession(extra: Record<string, unknown>[] = []) {
  const bodies: Record<string, unknown>[] = []
  for (let i = 0; i < TURNS; i++) {
    bodies.push({ kind: 'user', id: `u${String(i)}`, text: `question ${String(i)}`, images: [] })
    bodies.push({ kind: 'assistant', messageId: `a${String(i)}`, text: `answer ${String(i)}` })
  }
  return logOf([...bodies, ...extra])
}

let seed = 0
async function shown(extra: Record<string, unknown>[] = []) {
  const server = fakeServer()
  const sessionId = `iso-${String(seed++)}`
  const view = render(<ChatTranscript sessionId={sessionId} api={server.api} />)
  await act(async () => { await server.replay(longSession(extra)) })
  return { server, sessionId, view, rerenderWith: (childOf: (id: string) => { id: string; title: string; agent: 'claude' } | undefined) => { view.rerender(<ChatTranscript sessionId={sessionId} api={server.api} childOf={childOf} />) } }
}

beforeEach(() => {
  resetCounts()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const TOOL_EXTRA = [1, 2, 3].flatMap((n) => [
  { kind: 'tool.start', toolCallId: `t${String(n)}`, toolKind: 'read', title: `Read file ${String(n)}`, rawInput: {} },
  { kind: 'tool.end', toolCallId: `t${String(n)}`, ok: true, output: '', fullOutputLength: 0, durationMs: 5 },
  { kind: 'assistant', messageId: `after${String(n)}`, text: `done ${String(n)}` },
])

describe('what a long transcript renders from the Chat while something else changes', () => {
  it('renders no transcript row when a character is typed into the composer', async () => {
    await shown()
    const [replies, bubbles] = [rowCounts.reply, rowCounts.bubble]
    expect(replies).toBeGreaterThanOrEqual(TURNS)
    const box = screen.getByRole('combobox', { name: 'Message' })
    for (const typed of ['h', 'he', 'hel', 'hell', 'hello']) fireEvent.change(box, { target: { value: typed } })
    expect((box as HTMLTextAreaElement).value).toBe('hello')
    expect([rowCounts.reply, rowCounts.bubble]).toEqual([replies, bubbles])
  })

  it('renders no transcript row on a clock tick, and still counts the working time up', async () => {
    await shown([{ kind: 'status', status: { state: 'running' } }])
    const [replies, bubbles] = [rowCounts.reply, rowCounts.bubble]
    const before = screen.getByTestId('working-row').textContent
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(screen.getByTestId('working-row').textContent).not.toBe(before)
    expect([rowCounts.reply, rowCounts.bubble]).toEqual([replies, bubbles])
  })

  it('renders only the reply that grew when the agent streams another delta', async () => {
    const { server } = await shown([{ kind: 'status', status: { state: 'running' } }, { kind: 'assistant.delta', messageId: 'live', text: 'one' }])
    const [replies, bubbles] = [rowCounts.reply, rowCounts.bubble]
    await act(async () => { await server.play(logOf([{ kind: 'assistant.delta', messageId: 'live', text: ' two' }], 1000)) })
    expect(screen.getAllByTestId('assistant-message').at(-1)?.textContent).toContain('one two')
    expect([rowCounts.reply - replies, rowCounts.bubble - bubbles]).toEqual([1, 0])
  })

  it('renders no tool row when the session list hands the transcript an equivalent childOf', async () => {
    const { rerenderWith } = await shown(TOOL_EXTRA)
    const tools = rowCounts.tool
    expect(tools).toBeGreaterThan(0)
    rerenderWith(() => undefined)
    expect(rowCounts.tool).toBe(tools)
  })

  it('renders only the tool row whose child link changed', async () => {
    const { rerenderWith } = await shown(TOOL_EXTRA)
    const link = { id: 'child', title: 'Child', agent: 'claude' } as const
    rerenderWith((id) => (id === 't2' ? link : undefined))
    const tools = rowCounts.tool
    rerenderWith((id) => (id === 't2' ? { ...link } : undefined))
    expect(rowCounts.tool).toBe(tools)
    rerenderWith((id) => (id === 't2' ? { ...link, title: 'Renamed' } : undefined))
    expect(rowCounts.tool - tools).toBe(1)
  })

  it('renders only the tool row that starts waiting for approval', async () => {
    const { server } = await shown([{ kind: 'status', status: { state: 'running' } }, ...TOOL_EXTRA.slice(0, 2)])
    const tools = rowCounts.tool
    await act(async () => { await server.play(logOf([{ kind: 'permission.request', requestId: 'p1', title: 'Read', toolCallId: 't1', options: [{ optionId: 'o', name: 'Allow', kind: 'allow_once' }] }], 2000)) })
    expect(rowCounts.tool - tools).toBe(1)
    expect(screen.getAllByTestId('tool-row').find((row) => row.getAttribute('data-waiting') === 'true')?.textContent).toBe('Read file 1')
  })

  it('renders only the subagent row whose entry changed when the entries are derived again', async () => {
    const task = (id: string) => ({ kind: 'tool.start', toolCallId: id, title: 'Task', toolKind: 'think', rawInput: { subagent_type: 'Explore', description: `Job ${id}`, run_in_background: false } })
    const closed = (id: string) => ({ kind: 'tool.update', toolCallId: id, status: 'completed', content: [], subagent: { durationMs: 3000, tokens: 10, report: 'ok' } })
    const { server } = await shown([task('k1'), closed('k1'), { kind: 'assistant', messageId: 'between', text: 'between' }, task('k2'), closed('k2')])
    const rows = rowCounts.subagent
    expect(rows).toBeGreaterThanOrEqual(2)
    await act(async () => { await server.play(logOf([{ kind: 'assistant', messageId: 'later', text: 'later' }], 3000)) })
    expect(rowCounts.subagent).toBe(rows)
  })
})

it('shows the reply to a message sent from this tab as it streams, and not before the log reports it', async () => {
  const server = fakeServer()
  render(<ChatTranscript sessionId="sent" api={server.api} />)
  await act(async () => { await server.replay([]) })
  server.whenPrompted((prompt) => {
    server.push(logOf([{ kind: 'user', id: prompt.clientMessageId ?? '', text: prompt.text, images: [] }, { kind: 'status', status: { state: 'running' } }], 1)[0] as never)
  })
  await act(async () => { await chatRegistry(server.api).get('sent').send('say hi') })
  const reply = () => screen.queryByTestId('assistant-message')?.textContent ?? null
  expect(reply()).toBeNull()
  await act(async () => { await server.play(logOf([{ kind: 'assistant.delta', messageId: 'm', text: 'one' }], 10)) })
  expect(reply()).toContain('one')
  await act(async () => { await server.play(logOf([{ kind: 'assistant.delta', messageId: 'm', text: ' two' }], 20)) })
  expect(reply()).toContain('one two')
})

it('leaves the registry holding one Chat per session', () => {
  const server = fakeServer()
  const registry = chatRegistry(server.api)
  expect(registry.get('one')).toBeInstanceOf(SessionChat)
  expect(registry.get('one')).toBe(registry.get('one'))
  expect(registry.get('two')).not.toBe(registry.get('one'))
})
