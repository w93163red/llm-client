import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agent, methods, RequestError } from '@agentclientprotocol/sdk'
import type { AgentApp, AgentContext, ContentBlock, McpServer, PermissionOption, PermissionOptionKind, SessionConfigOption, SessionUpdate, StopReason } from '@agentclientprotocol/sdk'
import { parseToolDirective } from './directive.ts'
import { callMcpTool } from './mcp-call.ts'

export interface FakeAgentOptions {
  readonly stateDir?: string
  readonly slowChunks?: number
  readonly slowChunkMs?: number
}

const MODELS = ['fake-fast', 'fake-smart'] as const
const DEFAULT_MODEL = 'fake-fast'

const PERMISSION_OPTIONS: readonly PermissionOption[] = [
  { optionId: 'opt-yes', name: 'Allow once', kind: 'allow_once' },
  { optionId: 'opt-always', name: 'Always allow', kind: 'allow_always' },
  { optionId: 'opt-no', name: 'Reject once', kind: 'reject_once' },
]

interface Stored {
  cwd: string
  model: string
  updates: SessionUpdate[]
}

interface Live extends Stored {
  turn: AbortController | null
  mcpUrl?: string
}

function firstHttpServer(servers: readonly McpServer[]): string | undefined {
  if (servers.some((server) => !('type' in server) || server.type !== 'http')) {
    throw RequestError.invalidParams(undefined, 'only http MCP servers are supported')
  }
  for (const server of servers) if ('type' in server && server.type === 'http') return server.url
  return undefined
}

function modelOption(current: string): SessionConfigOption {
  return {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: current,
    options: MODELS.map((value) => ({ value, name: value })),
  }
}

function promptText(blocks: readonly ContentBlock[]): string {
  return blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const done = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', done)
      resolve()
    }, ms)
    signal.addEventListener('abort', done, { once: true })
  })
}

export function createFakeAgent(options: FakeAgentOptions = {}): AgentApp {
  const { stateDir, slowChunks = 10, slowChunkMs = 200 } = options
  const sessions = new Map<string, Live>()
  if (stateDir) mkdirSync(stateDir, { recursive: true })

  const file = (id: string) => join(stateDir ?? '', `${id}.json`)

  function persist(id: string, session: Live): void {
    if (!stateDir) return
    const stored: Stored = { cwd: session.cwd, model: session.model, updates: session.updates }
    writeFileSync(file(id), JSON.stringify(stored))
  }

  function readStored(id: string): Stored | undefined {
    try {
      return JSON.parse(readFileSync(file(id), 'utf8')) as Stored
    } catch {
      return undefined
    }
  }

  function find(id: string): Live {
    const live = sessions.get(id)
    if (live) return live
    const stored = stateDir ? readStored(id) : undefined
    if (!stored) throw RequestError.resourceNotFound(id)
    const loaded: Live = { ...stored, turn: null }
    sessions.set(id, loaded)
    return loaded
  }

  async function emit(client: AgentContext, sessionId: string, update: SessionUpdate, remember: boolean): Promise<void> {
    if (remember) {
      const session = find(sessionId)
      session.updates.push(update)
      persist(sessionId, session)
    }
    await client.notify(methods.client.session.update, { sessionId, update })
  }

  async function say(client: AgentContext, sessionId: string, text: string): Promise<void> {
    const messageId = `m-${randomUUID()}`
    const middle = Math.ceil(text.length / 2)
    for (const part of [text.slice(0, middle), text.slice(middle)]) {
      if (part === '') continue
      await emit(client, sessionId, { sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text: part } }, true)
    }
  }

  async function editFlow(client: AgentContext, sessionId: string, signal: AbortSignal): Promise<StopReason> {
    const toolCallId = `t-${randomUUID()}`
    const title = 'Edit notes.txt'
    await emit(
      client,
      sessionId,
      { sessionUpdate: 'tool_call', toolCallId, title, kind: 'edit', status: 'pending', rawInput: { path: 'notes.txt' } },
      true,
    )
    const answer = await client.request(methods.client.session.requestPermission, {
      sessionId,
      toolCall: { toolCallId, title, kind: 'edit', rawInput: { path: 'notes.txt' } },
      options: [...PERMISSION_OPTIONS],
    })
    if (answer.outcome.outcome === 'cancelled' || signal.aborted) {
      await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' }, true)
      return 'cancelled'
    }
    const { optionId } = answer.outcome
    const kind: PermissionOptionKind | undefined = PERMISSION_OPTIONS.find((option) => option.optionId === optionId)?.kind
    if (kind === 'allow_once' || kind === 'allow_always') {
      await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'in_progress' }, true)
      await emit(
        client,
        sessionId,
        {
          sessionUpdate: 'tool_call_update',
          toolCallId,
          status: 'completed',
          content: [{ type: 'diff', path: 'notes.txt', oldText: 'hello', newText: 'hello world' }],
          rawOutput: 'wrote notes.txt',
        },
        true,
      )
      await say(client, sessionId, 'Edited notes.txt')
    } else {
      await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' }, true)
      await say(client, sessionId, 'Left notes.txt alone')
    }
    return 'end_turn'
  }

  async function toolFlow(client: AgentContext, sessionId: string, tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<StopReason> {
    const url = find(sessionId).mcpUrl
    if (url === undefined) {
      await say(client, sessionId, `no MCP server was injected, cannot call ${tool}`)
      return 'end_turn'
    }
    const toolCallId = `t-${randomUUID()}`
    await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId, title: `mcp ${tool}`, kind: 'other', status: 'in_progress', rawInput: args }, true)
    const result = await callMcpTool(url, tool, args, signal)
    await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: result.isError ? 'failed' : 'completed', rawOutput: result.text }, true)
    if (signal.aborted) return 'cancelled'
    await say(client, sessionId, `tool ${tool} ${result.isError ? 'failed' : 'returned'}: ${result.text}`)
    return 'end_turn'
  }

  async function runPrompt(client: AgentContext, sessionId: string, text: string, signal: AbortSignal): Promise<StopReason> {
    const directive = parseToolDirective(text)
    if (directive) return toolFlow(client, sessionId, directive.tool, directive.args, signal)
    const lower = text.toLowerCase()
    const session = find(sessionId)
    if (lower.includes('crash')) process.exit(3)
    if (lower.includes('title')) {
      await emit(client, sessionId, { sessionUpdate: 'session_info_update', title: 'Fake title' }, false)
      await say(client, sessionId, 'titled')
      return 'end_turn'
    }
    if (lower.includes('fail')) throw RequestError.internalError(undefined, 'scripted failure')
    if (lower.includes('slow')) {
      const messageId = `m-${randomUUID()}`
      for (let i = 1; i <= slowChunks; i++) {
        await sleep(slowChunkMs, signal)
        if (signal.aborted) return 'cancelled'
        await emit(client, sessionId, { sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text: `part ${String(i)} ` } }, true)
      }
      return 'end_turn'
    }
    if (lower.includes('edit')) return editFlow(client, sessionId, signal)
    if (lower.includes('big')) {
      const toolCallId = `t-${randomUUID()}`
      await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId, title: 'Run big', kind: 'execute', status: 'in_progress' }, true)
      await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', rawOutput: 'x'.repeat(2500) }, true)
      return 'end_turn'
    }
    if (lower.includes('background')) {
      const toolCallId = `t-${randomUUID()}`
      const rawInput = { command: 'npm run watch', run_in_background: true }
      await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId, title: 'npm run watch', kind: 'execute', status: 'in_progress', rawInput }, true)
      await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', rawOutput: 'watching for changes' }, true)
      await say(client, sessionId, 'Started a background shell')
      return 'end_turn'
    }
    if (lower.includes('orphan')) {
      const toolCallId = `t-${randomUUID()}`
      await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId, title: 'Never finishes', kind: 'execute', status: 'in_progress' }, true)
      return 'end_turn'
    }
    if (lower.includes('syserr')) {
      await emit(client, sessionId, { sessionUpdate: 'session_info_update', _meta: { codex: { threadStatus: 'systemError' } } }, false)
      await say(client, sessionId, 'rate limit reached')
      return 'end_turn'
    }
    if (lower.includes('model')) {
      await say(client, sessionId, `model: ${session.model}`)
      return 'end_turn'
    }
    if (lower.includes('pong')) {
      await say(client, sessionId, 'pong')
      return 'end_turn'
    }
    await say(client, sessionId, `echo: ${text}`)
    return 'end_turn'
  }

  return agent({ name: 'mishu-fake-agent' })
    .onRequest(methods.agent.initialize, () => ({
      protocolVersion: 1,
      agentInfo: { name: 'mishu-fake-agent', version: '0.0.0' },
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: { image: false, audio: false, embeddedContext: false },
        mcpCapabilities: { http: true, sse: false },
      },
    }))
    .onRequest(methods.agent.session.new, ({ params }) => {
      const sessionId = `fake-${randomUUID()}`
      const mcpUrl = firstHttpServer(params.mcpServers)
      const session: Live = { cwd: params.cwd, model: DEFAULT_MODEL, updates: [], turn: null, ...(mcpUrl === undefined ? {} : { mcpUrl }) }
      sessions.set(sessionId, session)
      persist(sessionId, session)
      return { sessionId, configOptions: [modelOption(session.model)] }
    })
    .onRequest(methods.agent.session.load, async ({ params, client }) => {
      const session = find(params.sessionId)
      session.model = DEFAULT_MODEL
      const mcpUrl = firstHttpServer(params.mcpServers)
      if (mcpUrl !== undefined) session.mcpUrl = mcpUrl
      for (const update of session.updates) await emit(client, params.sessionId, update, false)
      return { configOptions: [modelOption(session.model)] }
    })
    .onRequest(methods.agent.session.setConfigOption, ({ params }) => {
      const session = find(params.sessionId)
      if (params.configId !== 'model' || !('value' in params) || typeof params.value !== 'string' || !MODELS.some((m) => m === params.value)) {
        throw RequestError.invalidParams(undefined, 'unknown config option or value')
      }
      session.model = params.value
      persist(params.sessionId, session)
      return { configOptions: [modelOption(session.model)] }
    })
    .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
      const session = find(params.sessionId)
      const text = promptText(params.prompt)
      const turn = new AbortController()
      session.turn = turn
      try {
        const userId = `u-${randomUUID()}`
        session.updates.push({ sessionUpdate: 'user_message_chunk', messageId: userId, content: { type: 'text', text } })
        persist(params.sessionId, session)
        const stopReason = await runPrompt(client, params.sessionId, text, turn.signal)
        await emit(client, params.sessionId, { sessionUpdate: 'usage_update', used: 120, size: 200000 }, false)
        return { stopReason }
      } finally {
        session.turn = null
      }
    })
    .onNotification(methods.agent.session.cancel, ({ params }) => {
      sessions.get(params.sessionId)?.turn?.abort()
    })
}
