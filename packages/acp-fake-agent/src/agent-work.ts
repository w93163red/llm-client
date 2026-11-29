import { randomUUID } from 'node:crypto'
import type { SessionUpdate, StopReason } from '@agentclientprotocol/sdk'

export interface WorkIo {
  emit(update: SessionUpdate): Promise<void>
  say(text: string): Promise<void>
  sleep(ms: number): Promise<void>
  aborted(): boolean
  later(ms: number, run: () => Promise<void>): void
}

type Status = 'pending' | 'in_progress' | 'completed'

const ITEMS = ['Read the config', 'Run the checks', 'Write the report'] as const
const ACTIVE_FORM = ['Reading the config', 'Running the checks', 'Writing the report'] as const

interface Launch {
  readonly id: string
  readonly type: string
  readonly description: string
  readonly background: boolean
}

const meta = (claudeCode: Record<string, unknown>) => ({ _meta: { claudeCode } })

async function planAt(io: WorkIo, todowrite: boolean, statuses: readonly Status[]): Promise<void> {
  if (todowrite) {
    const todos = ITEMS.map((content, i) => ({ content, status: statuses[i] ?? 'pending' }))
    const done = statuses.filter((status) => status === 'completed').length
    const toolCallId = `t-${randomUUID()}`
    await io.emit({ sessionUpdate: 'tool_call', toolCallId, title: 'todowrite', kind: 'other', status: 'in_progress', rawInput: { todos } })
    await io.emit({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', rawOutput: `Todos updated: ${String(done)}/${String(ITEMS.length)} completed` })
    return
  }
  const entries = ITEMS.map((content, i) => ({ content: statuses[i] === 'in_progress' ? (ACTIVE_FORM[i] ?? content) : content, priority: 'medium' as const, status: statuses[i] ?? 'pending' }))
  await io.emit({ sessionUpdate: 'plan', entries })
}

async function launch(io: WorkIo, { id, type, description, background }: Launch): Promise<void> {
  await io.emit({ sessionUpdate: 'tool_call', toolCallId: id, title: 'Task', kind: 'think', status: 'pending', rawInput: {}, ...meta({ toolName: 'Agent' }) })
  await io.emit({
    sessionUpdate: 'tool_call_update',
    toolCallId: id,
    status: 'in_progress',
    rawInput: { description, subagent_type: type, run_in_background: background, prompt: `${description} in this repository.` },
    ...meta({ toolName: 'Agent' }),
  })
  if (!background) return
  const response = { isAsync: true, status: 'async_launched', agentId: `agent-${id}`, description, resolvedModel: 'fake-fast' }
  await io.emit({ sessionUpdate: 'tool_call_update', toolCallId: id, ...meta({ toolName: 'Agent', toolResponse: response }) })
  await io.emit({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', rawOutput: 'Async agent launched', ...meta({ toolName: 'Agent' }) })
}

async function steps(io: WorkIo, parent: string, tag: string, failing: boolean): Promise<void> {
  const stamp = meta({ parentToolUseId: parent })
  if (failing) {
    const toolCallId = `t-${randomUUID()}`
    await io.emit({ sessionUpdate: 'tool_call', toolCallId, title: `Run check-${tag}`, kind: 'execute', status: 'in_progress', rawInput: { command: `check-${tag}` }, ...stamp })
    await io.emit({ sessionUpdate: 'tool_call_update', toolCallId, status: 'failed', rawOutput: 'exit status 1', ...stamp })
  }
  await io.emit({ sessionUpdate: 'tool_call', toolCallId: `t-${randomUUID()}`, title: `Read ${tag}.ts`, kind: 'read', status: 'completed', rawInput: { file_path: `${tag}.ts` }, rawOutput: 'contents', ...stamp })
  await io.emit({ sessionUpdate: 'agent_message_chunk', messageId: `m-${randomUUID()}`, content: { type: 'text', text: `${tag} found what it needed.` }, ...stamp })
}

async function handback(io: WorkIo, parent: string, message: string): Promise<void> {
  const toolCallId = `t-${randomUUID()}`
  const stamp = meta({ parentToolUseId: parent })
  await io.emit({ sessionUpdate: 'tool_call', toolCallId, title: 'SubagentHandback', kind: 'other', status: 'in_progress', rawInput: { message }, ...stamp })
  await io.emit({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', rawOutput: 'Report delivered to your caller.', ...stamp })
}

async function finishForeground(io: WorkIo, { id, type }: Launch): Promise<void> {
  const response = { status: 'completed', agentId: `agent-${id}`, agentType: type, totalDurationMs: 1800, totalTokens: 12400, totalToolUseCount: 2, resolvedModel: 'fake-fast', handbackReport: { text: `${type} found the routes in routes.ts.`, toolUseId: `t-${randomUUID()}` } }
  await io.emit({ sessionUpdate: 'tool_call_update', toolCallId: id, ...meta({ toolName: 'Agent', toolResponse: response }) })
  await io.emit({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', rawOutput: 'This agent\'s report was delivered to you as a message.', ...meta({ toolName: 'Agent' }) })
}

async function codexFlow(io: WorkIo, hold: boolean, reactivate: boolean): Promise<StopReason> {
  const names = ['read_config', 'watch_build'] as const
  const threads = names.map((name) => ({ name, agentThreadId: `thread-${randomUUID()}`, agentPath: `/root/${name}` }))
  const call = async (title: string, rawInput: Record<string, unknown>) => {
    const toolCallId = `t-${randomUUID()}`
    await io.emit({ sessionUpdate: 'tool_call', toolCallId, title, kind: 'other', status: 'in_progress', rawInput })
    await io.emit({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', rawOutput: 'ok' })
  }
  for (const { name, agentThreadId, agentPath } of threads) await call(`Start subagent ${name}`, { agentThreadId, agentPath, activityKind: 'started' })
  await call('wait', { agentsStates: Object.fromEntries(threads.map((thread) => [thread.agentThreadId, 'running'])) })
  if (hold) await io.sleep(60_000)
  if (io.aborted()) return 'cancelled'
  await io.sleep(300)
  for (const { name, agentThreadId, agentPath } of threads.slice(0, 1)) await call(`Complete subagent ${name}`, { agentThreadId, agentPath, activityKind: 'completed' })
  await io.sleep(300)
  for (const { name, agentThreadId, agentPath } of threads.slice(1)) await call(`Complete subagent ${name}`, { agentThreadId, agentPath, activityKind: 'completed' })
  if (reactivate) {
    const [child] = threads
    if (child !== undefined) {
      const { name, agentThreadId, agentPath } = child
      await io.sleep(1800)
      if (io.aborted()) return 'cancelled'
      await call(`Interact with subagent ${name}`, { agentThreadId, agentPath, activityKind: 'interacted' })
      await io.sleep(2800)
      if (io.aborted()) return 'cancelled'
      await call(`Complete subagent ${name}`, { agentThreadId, agentPath, activityKind: 'completed' })
    }
  }
  await io.say('All done.')
  return 'end_turn'
}

export async function agentWorkFlow(io: WorkIo, options: string): Promise<StopReason> {
  const has = (word: string) => new RegExp(`\\b${word}\\b`).test(options)
  const todowrite = has('todowrite')
  await planAt(io, todowrite, ['pending', 'pending', 'pending'])
  await planAt(io, todowrite, ['in_progress', 'pending', 'pending'])
  if (has('codex')) return codexFlow(io, has('hold'), has('reactivate'))
  const foreground: Launch = { id: `t-${randomUUID()}`, type: 'Explore', description: 'Find the routes', background: false }
  const background: Launch = { id: `t-${randomUUID()}`, type: 'general-purpose', description: 'Watch the build', background: true }
  if (has('fail')) {
    for (const file of ['plan.md', 'notes.md']) {
      const toolCallId = `t-${randomUUID()}`
      await io.emit({ sessionUpdate: 'tool_call', toolCallId, title: `Read ${file}`, kind: 'read', status: 'completed', rawInput: { file_path: file }, rawOutput: 'contents' })
    }
  }
  await launch(io, foreground)
  await launch(io, background)
  if (has('hold')) await io.sleep(60_000)
  if (has('slow')) await io.sleep(4000)
  if (io.aborted()) return 'cancelled'
  await steps(io, foreground.id, 'routes', has('fail'))
  await steps(io, background.id, 'build', has('fail'))
  await planAt(io, todowrite, ['completed', 'in_progress', 'pending'])
  await finishForeground(io, foreground)
  const closeBackground = async () => {
    await handback(io, background.id, 'The build is green.')
    const messageId = `m-${randomUUID()}`
    for (const text of ['The background ', 'subagent reported: ', 'the build ', 'is green.']) {
      await io.emit({ sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text } })
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
  if (has('late')) {
    io.later(300, closeBackground)
    return 'end_turn'
  }
  await io.sleep(600)
  if (io.aborted()) return 'cancelled'
  await handback(io, background.id, 'The build is green.')
  await planAt(io, todowrite, ['completed', 'completed', 'completed'])
  await io.say('All done.')
  return 'end_turn'
}
