import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Conversation } from '../src/components/Conversation.tsx'
import type { ConversationProps } from '../src/components/Conversation.tsx'
import { ApiProvider } from '../src/state/api-context.tsx'
import { NOW, summary } from './fixtures.ts'
import { chatApi, played, replayed } from './conversation-harness.tsx'

const renders = vi.hoisted(() => ({ reply: 0, bubble: 0, tool: 0, subagent: 0 }))

vi.mock('../src/components/Markdown.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/components/Markdown.tsx')>()
  return { ...actual, Markdown: (props: Parameters<typeof actual.Markdown>[0]) => { renders.reply += 1; return actual.Markdown(props) } }
})
vi.mock('../src/components/MathText.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/components/MathText.tsx')>()
  return { ...actual, MathText: (props: Parameters<typeof actual.MathText>[0]) => { renders.bubble += 1; return actual.MathText(props) } }
})

vi.mock('../src/components/ToolRow.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/components/ToolRow.tsx')>()
  return { ...actual, ToolRow: (props: Parameters<typeof actual.ToolRow>[0]) => { renders.tool += 1; return actual.ToolRow(props) } }
})

vi.mock('../src/components/SubagentStep.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/components/SubagentStep.tsx')>()
  return { ...actual, SubagentStep: (props: Parameters<typeof actual.SubagentStep>[0]) => { renders.subagent += 1; return actual.SubagentStep(props) } }
})

const TURNS = 12

function longSession(extra: Record<string, unknown>[] = []): Record<string, unknown>[] {
  const bodies: Record<string, unknown>[] = []
  for (let i = 0; i < TURNS; i++) {
    bodies.push({ kind: 'user', id: `u${String(i)}`, text: `question ${String(i)}`, images: [] })
    bodies.push({ kind: 'assistant', messageId: `a${String(i)}`, text: `answer ${String(i)}` })
  }
  return [...bodies, ...extra]
}

async function shown(extra: Record<string, unknown>[] = []) {
  const { server, api } = chatApi()
  const element = (childOf: ConversationProps['childOf']) => (
    <ApiProvider api={api}>
      <Conversation
        session={summary('main', 'Long one', 'running')}
        childOf={childOf}
        onOpenShells={() => undefined}
        onOpenSubagent={() => undefined}
        onSend={() => Promise.resolve()}
        onStop={() => undefined}
        onAnswer={() => Promise.resolve()}
      />
    </ApiProvider>
  )
  const view = render(element(() => undefined))
  await replayed(server, longSession(extra))
  return { server, rerenderWith: (childOf: ConversationProps['childOf']) => { view.rerender(element(childOf)) } }
}

beforeEach(() => {
  renders.reply = 0
  renders.bubble = 0
  renders.tool = 0
  renders.subagent = 0
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('what a long transcript renders from the Chat while something else changes', () => {
  it('renders no transcript row when a character is typed into the composer', async () => {
    await shown()
    const [replies, bubbles] = [renders.reply, renders.bubble]
    expect(replies).toBeGreaterThanOrEqual(TURNS)
    const box = screen.getByRole('combobox', { name: 'Message' })
    for (const typed of ['h', 'he', 'hel', 'hell', 'hello']) fireEvent.change(box, { target: { value: typed } })
    expect((box as HTMLTextAreaElement).value).toBe('hello')
    expect([renders.reply, renders.bubble]).toEqual([replies, bubbles])
  })

  it('renders no transcript row on a clock tick, and still counts the working time up', async () => {
    await shown([{ kind: 'status', status: { state: 'running' } }])
    const [replies, bubbles] = [renders.reply, renders.bubble]
    const before = screen.getByTestId('working-row').textContent
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(screen.getByTestId('working-row').textContent).not.toBe(before)
    expect([renders.reply, renders.bubble]).toEqual([replies, bubbles])
  })

  it('renders only the reply that grew when the agent streams another delta', async () => {
    const { server } = await shown([{ kind: 'status', status: { state: 'running' } }, { kind: 'assistant.delta', messageId: 'live', text: 'one' }])
    const [replies, bubbles] = [renders.reply, renders.bubble]
    await played(server, [{ kind: 'assistant.delta', messageId: 'live', text: ' two' }], 1000)
    expect(screen.getAllByTestId('assistant-text').at(-1)?.textContent).toContain('one two')
    expect([renders.reply - replies, renders.bubble - bubbles]).toEqual([1, 0])
  })

  const TOOLS = [1, 2, 3].flatMap((n) => [
    { kind: 'tool.start', toolCallId: `t${String(n)}`, toolKind: 'read', title: `Read file ${String(n)}`, rawInput: {} },
    { kind: 'tool.end', toolCallId: `t${String(n)}`, ok: true, output: '', fullOutputLength: 0, durationMs: 5 },
    { kind: 'assistant', messageId: `after${String(n)}`, text: `done ${String(n)}` },
  ])

  it('renders no tool row when the session list hands the transcript an equivalent childOf', async () => {
    const { rerenderWith } = await shown(TOOLS)
    const tools = renders.tool
    expect(tools).toBeGreaterThan(0)
    rerenderWith(() => undefined)
    expect(renders.tool).toBe(tools)
  })

  it('renders only the tool row whose child link changed', async () => {
    const { rerenderWith } = await shown(TOOLS)
    const link = { id: 'child', title: 'Child', agent: 'claude' } as const
    rerenderWith((id) => (id === 't2' ? link : undefined))
    const tools = renders.tool
    rerenderWith((id) => (id === 't2' ? { ...link } : undefined))
    expect(renders.tool).toBe(tools)
    rerenderWith((id) => (id === 't2' ? { ...link, title: 'Renamed' } : undefined))
    expect(renders.tool - tools).toBe(1)
  })

  it('renders only the tool row that starts waiting for approval', async () => {
    const { server } = await shown([{ kind: 'status', status: { state: 'running' } }, ...TOOLS.slice(0, 2)])
    const tools = renders.tool
    await played(server, [{ kind: 'permission.request', requestId: 'p1', title: 'Read', toolCallId: 't1', options: [{ optionId: 'o', name: 'Allow', kind: 'allow_once' }] }], 2000)
    expect(renders.tool - tools).toBe(1)
  })

  it('renders only the subagent row whose entry changed when the entries are derived again', async () => {
    const task = (id: string) => ({ kind: 'tool.start', toolCallId: id, title: 'Task', toolKind: 'think', rawInput: { subagent_type: 'Explore', description: `Job ${id}`, run_in_background: false } })
    const closed = (id: string) => ({ kind: 'tool.update', toolCallId: id, status: 'completed', content: [], subagent: { durationMs: 3000, tokens: 10, report: 'ok' } })
    const { server } = await shown([task('k1'), closed('k1'), { kind: 'assistant', messageId: 'between', text: 'between' }, task('k2'), closed('k2')])
    const rows = renders.subagent
    expect(rows).toBeGreaterThanOrEqual(2)
    await played(server, [{ kind: 'assistant', messageId: 'later', text: 'later' }], 3000)
    expect(renders.subagent).toBe(rows)
  })
})
