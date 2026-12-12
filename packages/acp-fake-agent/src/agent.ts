import { execFile, spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { agent, methods, RequestError } from '@agentclientprotocol/sdk'
import type { AgentApp, AgentContext, AvailableCommand, ContentBlock, McpServer, PermissionOption, RequestPermissionOutcome, SessionCapabilities, SessionConfigOption, SessionUpdate, StopReason } from '@agentclientprotocol/sdk'
import { z } from 'zod'
import { agentWorkFlow } from './agent-work.ts'
import { parseToolDirective } from './directive.ts'
import { a2uiReply } from './a2ui.ts'
import { callMcpTool } from './mcp-call.ts'

export interface FakeAgentOptions {
  readonly stateDir?: string
  readonly slowChunks?: number
  readonly slowChunkMs?: number
  readonly fork?: boolean
  readonly reviewPlanFile?: string
  readonly reviewDelayMs?: number
  readonly reviewSteps?: number
  readonly reviewRefuses?: boolean
  readonly profile?: 'codex' | 'modes'
  readonly images?: boolean
  readonly rejectImages?: boolean
  readonly commands?: boolean
  readonly additionalDirectories?: boolean
  readonly promptHook?: string
  readonly list?: boolean
  readonly loadSession?: boolean
  readonly listPageSize?: number
  readonly steering?: boolean
  readonly steerAnswersIdle?: boolean
}

export const PROMPT_HOOK_PASS = 10
export const PROMPT_HOOK_FAIL = 11
export const PROMPT_HOOK_PARK = 12

interface HookRun {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
}

function runHook(hook: string, cwd: string, text: string, signal: AbortSignal): Promise<HookRun> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [hook], { cwd, signal, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8') })
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
    child.on('error', (error) => { resolve({ code: null, stdout, stderr: error.message }) })
    child.on('close', (code) => { resolve({ code, stdout, stderr }) })
    child.stdin.end(text)
  })
}

const execFileAsync = promisify(execFile)
const TPM_ERROR =
  'rate limit exceeded: Request too large for gpt-6.1-sol in organization org-PLACEHOLDER on tokens per min (TPM): Limit 10000, Requested 18451. The input or output tokens must be reduced in order to run successfully.'
const SHELL_PROMPT = /^[ \t]*run-shell[ \t]+(.+)$/im
const WORK_PROMPT = /^[ \t]*run-work\b(.*)$/im
const SUBAGENT_PROMPT = /^[ \t]*run-subagents\b(.*)$/im
const AGENT_WORK_PROMPT = /^[ \t]*run-agent-work\b(.*)$/im
const IGNORE_STOP_PROMPT = /^[ \t]*ignore-stop[ \t]+(\d+)[ \t]*$/im
const STREAM_PROMPT = /^[ \t]*stream-chunks[ \t]+(\d+)[ \t]+(\d+)[ \t]+((?:message|thought|plan)(?:,(?:message|thought|plan))*)[ \t]*\n([\s\S]*)$/

const ForkParams = z.object({
  sessionId: z.string().min(1),
  cwd: z.string().min(1),
  _meta: z.object({ jetbrains: z.object({ air: z.object({ fork: z.object({ version: z.literal(1), messageId: z.string().min(1) }).optional() }).optional() }).optional() }).optional(),
})
const SteerParams = z.object({ sessionId: z.string().min(1), prompt: z.array(z.custom<ContentBlock>()).min(1) })
const RECALL_PROMPT = /(?:^|\n)recall[ \t]*$/i

const FORK_CAPABILITY = { fork: {} } as SessionCapabilities

const MODELS = ['fake-fast', 'fake-smart'] as const
const DEFAULT_MODEL = 'fake-fast'

const EFFORTS_BY_MODEL: Record<(typeof MODELS)[number], readonly string[]> = {
  'fake-fast': ['low', 'medium'],
  'fake-smart': ['low', 'medium', 'high', 'max'],
}
const DEFAULT_EFFORT = 'medium'
const COLLABORATION_MODES = ['default', 'plan'] as const

const CODEX_MODES = [
  { id: 'read-only', name: 'Read-only', description: 'Requires approval to edit files and access the internet.' },
  { id: 'workspace-write', name: 'Workspace access', description: 'Edit workspace files; ask before writing outside the workspace or accessing the network.' },
  { id: 'agent', name: 'Auto review', description: 'Only ask for actions detected as potentially unsafe' },
  { id: 'agent-full-access', name: 'Full access', description: 'Unrestricted access to the internet and any file on your computer' },
] as const
const CODEX_DEFAULT_MODE = 'agent'
const CODEX_STRICT_MODE = 'read-only'

const PERMISSION_OPTIONS: readonly PermissionOption[] = [
  { optionId: 'opt-yes', name: 'Allow once', kind: 'allow_once' },
  { optionId: 'opt-always', name: 'Always allow', kind: 'allow_always' },
  { optionId: 'opt-no', name: 'Reject once', kind: 'reject_once' },
]

const isModel = (value: string | undefined): value is (typeof MODELS)[number] => MODELS.some((model) => model === value)
const isCollaboration = (value: string | undefined): value is (typeof COLLABORATION_MODES)[number] => COLLABORATION_MODES.some((mode) => mode === value)
const isCodexMode = (value: string | undefined): value is (typeof CODEX_MODES)[number]['id'] => CODEX_MODES.some((mode) => mode.id === value)

interface Stored {
  cwd: string
  title?: string
  updatedAt?: string
  unloadable?: string
  model: string
  mode: string
  effort?: string
  fast?: boolean
  collaboration?: string
  commandsRefreshed?: boolean
  updates: SessionUpdate[]
}

interface Live extends Stored {
  turn: AbortController | null
  steers: number
  mcpUrls: readonly string[]
  directories?: readonly string[]
}

function httpServers(servers: readonly McpServer[]): string[] {
  if (servers.some((server) => !('type' in server) || server.type !== 'http')) {
    throw RequestError.invalidParams(undefined, 'only http MCP servers are supported')
  }
  return servers.flatMap((server) => ('type' in server && server.type === 'http' ? [server.url] : []))
}

interface PlannedWrite {
  readonly path: string
  readonly content: string
}

function readPlan(file: string | undefined): PlannedWrite[] {
  if (file === undefined) return []
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as PlannedWrite[]
  } catch {
    return []
  }
}

function modeOption(current: string): SessionConfigOption {
  return {
    id: 'mode',
    name: 'Mode',
    category: 'mode',
    type: 'select',
    currentValue: current,
    options: CODEX_MODES.map(({ id, name }) => ({ value: id, name })),
  }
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

function effortValues(model: string): readonly string[] {
  return isModel(model) ? EFFORTS_BY_MODEL[model] : EFFORTS_BY_MODEL[DEFAULT_MODEL]
}

function effortOption(id: string, model: string, current: string): SessionConfigOption {
  return {
    id,
    name: 'Effort',
    category: 'thought_level',
    type: 'select',
    currentValue: current,
    options: effortValues(model).map((value) => ({ value, name: value.charAt(0).toUpperCase() + value.slice(1) })),
  }
}

function recalled(updates: readonly SessionUpdate[]): string {
  const messages: { id: string | null | undefined; text: string }[] = []
  for (const update of updates) {
    if (update.sessionUpdate !== 'user_message_chunk' || update.content.type !== 'text') continue
    const current = messages.at(-1)
    if (current !== undefined && current.id === update.messageId) current.text += update.content.text
    else messages.push({ id: update.messageId, text: update.content.text })
  }
  return `recalled ${String(messages.length)}: ${messages.map(({ text }, index) => `[${String(index + 1)}] ${text.replace(/\s+/g, ' ').trim()}`).join(' ')}`.slice(0, 1500)
}

function firstUserText(updates: readonly SessionUpdate[]): string | null {
  const first = updates.find((update) => update.sessionUpdate === 'user_message_chunk' && update.content.type === 'text')
  return first?.sessionUpdate === 'user_message_chunk' && first.content.type === 'text' ? first.content.text.slice(0, 80) : null
}

function promptText(blocks: readonly ContentBlock[]): string {
  return blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')
}

type ImageBlock = Extract<ContentBlock, { type: 'image' }>
type LinkBlock = Extract<ContentBlock, { type: 'resource_link' }>

const FIRST_COMMANDS: readonly AvailableCommand[] = [
  { name: 'review', description: 'Review the changes', input: { hint: 'what to review' } },
  { name: 'init', description: 'Set up the project' },
  { name: 'compact', description: 'Summarize the conversation' },
]
const REFRESHED_COMMANDS: readonly AvailableCommand[] = [
  { name: 'ship', description: 'Ship the release', input: { hint: 'version' } },
  { name: 'status', description: 'Show the status' },
]
const REFRESH_COMMANDS = /\brefresh commands\b/i

const promptLinks = (blocks: readonly ContentBlock[]): LinkBlock[] => blocks.filter((block): block is LinkBlock => block.type === 'resource_link')

function describeLink(block: LinkBlock): string[] {
  if (!block.uri.startsWith('file:')) return [`link ${block.name} unsupported uri`]
  let bytes: Buffer
  try {
    bytes = readFileSync(fileURLToPath(block.uri))
  } catch {
    return [`link ${block.name} unreadable`]
  }
  const line = `link ${block.name} ${String(bytes.length)} bytes sha256 ${createHash('sha256').update(bytes).digest('hex')}`
  const text = block.mimeType === 'application/pdf' || bytes.includes(0) ? undefined : new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  return text === undefined ? [line] : [line, `first line: ${text.split(/\r?\n/, 1)[0] ?? ''}`]
}

const promptImages = (blocks: readonly ContentBlock[]): ImageBlock[] => blocks.filter((block): block is ImageBlock => block.type === 'image')

function describeImage(block: ImageBlock): string {
  const bytes = Buffer.from(block.data, 'base64')
  return `${block.mimeType} ${String(bytes.length)} bytes sha256 ${createHash('sha256').update(bytes).digest('hex')}`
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
  const { stateDir, slowChunks = 10, slowChunkMs = 200, fork = false, reviewPlanFile, reviewDelayMs = 0, reviewSteps = 0, reviewRefuses = false, profile, images = true, rejectImages = false, commands = false, additionalDirectories = false, promptHook, list = false, listPageSize = 0, loadSession = true, steering = true, steerAnswersIdle = false } = options
  const codex = profile === 'codex'
  const hasModes = codex || profile === 'modes'
  const defaultMode = hasModes ? CODEX_DEFAULT_MODE : 'default'
  const effortId = codex ? 'reasoning_effort' : 'thinking_level'
  let booleanOptions = false

  function currentEffort(session: Stored): string {
    return session.effort !== undefined && effortValues(session.model).includes(session.effort) ? session.effort : DEFAULT_EFFORT
  }

  function configOptions(session: Stored): SessionConfigOption[] {
    const model = modelOption(session.model)
    const effort = effortOption(effortId, session.model, currentEffort(session))
    if (codex) {
      const collaboration: SessionConfigOption = {
        id: 'collaboration_mode',
        name: 'Collaboration mode',
        category: 'collaboration_mode',
        type: 'select',
        currentValue: session.collaboration ?? 'default',
        options: COLLABORATION_MODES.map((value) => ({ value, name: value })),
      }
      return [modeOption(session.mode), model, effort, collaboration]
    }
    const fast = session.fast === true
    const speed: SessionConfigOption = booleanOptions
      ? { id: 'fast', name: 'Fast mode', category: 'model_config', type: 'boolean', currentValue: fast }
      : { id: 'fast', name: 'Fast mode', category: 'model_config', type: 'select', currentValue: fast ? 'on' : 'off', options: [{ value: 'off', name: 'Off' }, { value: 'on', name: 'On' }] }
    return [model, effort, speed]
  }

  function modeState(session: Stored) {
    return hasModes ? { modes: { currentModeId: session.mode, availableModes: CODEX_MODES.map((mode) => ({ ...mode })) } } : {}
  }
  let terminalOutput = false
  const sessions = new Map<string, Live>()
  const shellChildren = new Map<string, Set<ChildProcess>>()
  if (stateDir) mkdirSync(stateDir, { recursive: true })

  const file = (id: string) => join(stateDir ?? '', `${id}.json`)

  function persist(id: string, session: Live): void {
    if (!stateDir) return
    const stored: Stored = {
      cwd: session.cwd,
      model: session.model,
      mode: session.mode,
      ...(session.effort === undefined ? {} : { effort: session.effort }),
      ...(session.fast === undefined ? {} : { fast: session.fast }),
      ...(session.collaboration === undefined ? {} : { collaboration: session.collaboration }),
      ...(session.commandsRefreshed === undefined ? {} : { commandsRefreshed: session.commandsRefreshed }),
      updates: session.updates,
    }
    writeFileSync(`${file(id)}.tmp`, JSON.stringify(stored))
    renameSync(`${file(id)}.tmp`, file(id))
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
    const loaded: Live = { ...stored, turn: null, steers: 0, mcpUrls: [] }
    sessions.set(id, loaded)
    return loaded
  }

  function storedSessions(): { id: string; stored: Stored; modified: Date }[] {
    if (!stateDir) return []
    const found: { id: string; stored: Stored; modified: Date }[] = []
    for (const name of readdirSync(stateDir)) {
      if (!name.endsWith('.json')) continue
      const id = name.slice(0, -'.json'.length)
      const stored = readStored(id)
      if (stored !== undefined) found.push({ id, stored, modified: statSync(join(stateDir, name)).mtime })
    }
    return found.sort((a, b) => b.modified.getTime() - a.modified.getTime() || a.id.localeCompare(b.id))
  }

  const reportSystemError = (client: AgentContext, sessionId: string): Promise<void> =>
    emit(client, sessionId, { sessionUpdate: 'session_info_update', _meta: { codex: { threadStatus: { type: 'systemError' } } } }, false)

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

  const sendTextChunk = (client: AgentContext, sessionId: string, text: string): Promise<void> =>
    emit(client, sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }, false)

  function writeNotes(sessionId: string): void {
    writeFileSync(join(find(sessionId).cwd, 'notes.txt'), 'hello world\n')
  }

  function isAllow(outcome: RequestPermissionOutcome): boolean {
    if (outcome.outcome !== 'selected') return false
    const kind = PERMISSION_OPTIONS.find((option) => option.optionId === outcome.optionId)?.kind
    return kind === 'allow_once' || kind === 'allow_always'
  }

  async function codexEditWithoutAsking(client: AgentContext, sessionId: string, toolCallId: string, title: string): Promise<StopReason> {
    await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId, title, kind: 'edit', status: 'in_progress', rawInput: { path: 'notes.txt' } }, true)
    writeNotes(sessionId)
    await emit(
      client,
      sessionId,
      { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', content: [{ type: 'diff', path: 'notes.txt', oldText: null, newText: 'hello world\n' }], rawOutput: 'wrote notes.txt' },
      true,
    )
    await say(client, sessionId, 'Edited notes.txt')
    return 'end_turn'
  }

  async function editFlow(client: AgentContext, sessionId: string, signal: AbortSignal): Promise<StopReason> {
    const toolCallId = `t-${randomUUID()}`
    const title = 'Edit notes.txt'
    if (codex && find(sessionId).mode !== CODEX_STRICT_MODE) return codexEditWithoutAsking(client, sessionId, toolCallId, title)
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
    const allowed = !signal.aborted && isAllow(answer.outcome)
    if (codex && !allowed) return 'cancelled'
    if (answer.outcome.outcome === 'cancelled' || signal.aborted) {
      await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' }, true)
      return 'cancelled'
    }
    if (allowed) {
      await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'in_progress' }, true)
      if (codex) writeNotes(sessionId)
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

  async function askFlow(client: AgentContext, sessionId: string, timing: 'now' | 'after-stop', waits: boolean, signal: AbortSignal): Promise<StopReason> {
    await say(client, sessionId, timing === 'now' ? 'asking' : 'waiting for stop')
    if (timing === 'after-stop' && !signal.aborted) await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
    const answer = client.request(methods.client.session.requestPermission, {
      sessionId,
      toolCall: { toolCallId: `t-${randomUUID()}`, title: 'Edit notes.txt', kind: 'edit', rawInput: { path: 'notes.txt' } },
      options: [...PERMISSION_OPTIONS],
    })
    if (waits) await answer
    else answer.catch(() => undefined)
    return signal.aborted ? 'cancelled' : 'end_turn'
  }

  async function writeFile(client: AgentContext, sessionId: string, path: string, content: string): Promise<void> {
    const toolCallId = `t-${randomUUID()}`
    await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId, title: `Write ${path}`, kind: 'edit', status: 'in_progress', rawInput: { file_path: path } }, true)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
    await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', rawOutput: `wrote ${path}` }, true)
  }

  async function runSteps(client: AgentContext, sessionId: string, count: number): Promise<void> {
    for (let i = 1; i <= count; i++) {
      const toolCallId = `t-${randomUUID()}`
      await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId, title: `Run step ${String(i)}`, kind: 'execute', status: 'in_progress', rawInput: { command: `step ${String(i)}` } }, true)
      await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', rawOutput: `step ${String(i)} ok` }, true)
    }
  }

  async function reviewFlow(client: AgentContext, sessionId: string, signal: AbortSignal): Promise<StopReason> {
    await sleep(reviewDelayMs, signal)
    if (signal.aborted || reviewRefuses) return 'cancelled'
    const plan = readPlan(reviewPlanFile)
    for (const { path, content } of plan) await writeFile(client, sessionId, path, content)
    await runSteps(client, sessionId, reviewSteps)
    await say(client, sessionId, plan.length === 0 ? 'Nothing worth saving.' : `Saved ${String(plan.length)} skill file(s).`)
    return 'end_turn'
  }

  async function scriptedFlow(client: AgentContext, sessionId: string, text: string): Promise<boolean> {
    const steps = /\btools (\d+)\b/.exec(text)
    const skill = /\bwriteskill (\S+)/.exec(text)
    if (!steps && !skill) return false
    if (steps) await runSteps(client, sessionId, Number(steps[1]))
    if (skill?.[1]) await writeFile(client, sessionId, skill[1], '---\nname: written-by-fake\n---\nbody\n')
    await say(client, sessionId, 'scripted')
    return true
  }

  async function parkFlow(client: AgentContext, sessionId: string, wakeMs: number): Promise<StopReason> {
    const toolCallId = `t-${randomUUID()}`
    await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId, title: 'Monitor', kind: 'other', status: 'in_progress' }, true)
    await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' }, true)
    await say(client, sessionId, 'waiting for the monitor to report')
    setTimeout(() => {
      say(client, sessionId, 'the monitor reported').catch((error: unknown) => {
        process.stderr.write(`fake agent: the wake-up message was not sent: ${error instanceof Error ? error.message : String(error)}\n`)
      })
    }, wakeMs).unref()
    return 'end_turn'
  }

  async function terminalFlow(client: AgentContext, sessionId: string): Promise<void> {
    const toolCallId = `t-${randomUUID()}`
    const rawInput = { command: 'ls --color' }
    const meta = terminalOutput ? { _meta: { terminal_info: { terminal_id: toolCallId } } } : {}
    await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId, title: 'Run ls', kind: 'execute', status: 'in_progress', rawInput, ...meta }, true)
    if (!terminalOutput) {
      await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', rawOutput: 'TERMINAL-MARKER plain' }, true)
      return
    }
    await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, _meta: { terminal_output: { terminal_id: toolCallId, data: '\u001b[32mTERMINAL-MARKER\u001b[0m first\r\n' } } }, true)
    await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, _meta: { terminal_output: { terminal_id: toolCallId, data: '\u001b[31mred line\u001b[0m\r\n' } } }, true)
    await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', content: [{ type: 'terminal', terminalId: toolCallId }], _meta: { terminal_exit: { terminal_id: toolCallId, exit_code: 0, signal: null } } }, true)
  }

  async function backgroundShell(sessionId: string, command: string, signal: AbortSignal): Promise<{ code: number; stdout: string }> {
    const child = spawn('/bin/sh', ['-c', command], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] })
    const running = shellChildren.get(sessionId) ?? new Set<ChildProcess>()
    running.add(child)
    shellChildren.set(sessionId, running)
    let stdout = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8') })
    const exited = new Promise<number>((resolve) => child.once('exit', (code) => { running.delete(child); resolve(code ?? 1) }))
    const aborted = new Promise<null>((resolve) => { signal.addEventListener('abort', () => { resolve(null) }, { once: true }) })
    const code = await Promise.race([exited, aborted])
    return { code: code ?? 1, stdout }
  }

  async function shellFlow(client: AgentContext, sessionId: string, command: string, signal: AbortSignal): Promise<StopReason> {
    const toolCallId = `t-${randomUUID()}`
    await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId, title: command, kind: 'execute', status: 'in_progress', rawInput: { command } }, true)
    const result = await (codex ? backgroundShell(sessionId, command, signal) : execFileAsync('/bin/sh', ['-c', command], { signal })).then(
      ({ stdout }) => ({ code: 0, stdout }),
      (error: unknown) => {
        const { code, stdout } = error as { code?: unknown; stdout?: unknown }
        return { code: typeof code === 'number' ? code : 1, stdout: typeof stdout === 'string' ? stdout : '' }
      },
    )
    if (signal.aborted) return 'cancelled'
    const output = result.stdout.trim()
    await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: result.code === 0 ? 'completed' : 'failed', rawOutput: output }, true)
    await say(client, sessionId, `shell exit ${String(result.code)}: ${output}`)
    return 'end_turn'
  }

  async function toolFlow(client: AgentContext, sessionId: string, tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<StopReason> {
    const urls = find(sessionId).mcpUrls
    if (urls.length === 0) {
      await say(client, sessionId, `no MCP server was injected, cannot call ${tool}`)
      return 'end_turn'
    }
    const toolCallId = `t-${randomUUID()}`
    await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId, title: `mcp ${tool}`, kind: 'other', status: 'in_progress', rawInput: args }, true)
    const result = await callMcpTool(urls, tool, args, signal)
    await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: result.isError ? 'failed' : 'completed', rawOutput: result.text }, true)
    if (signal.aborted) return 'cancelled'
    await say(client, sessionId, `tool ${tool} ${result.isError ? 'failed' : 'returned'}: ${result.text}`)
    return 'end_turn'
  }

  async function echoLinks(client: AgentContext, sessionId: string, sent: readonly LinkBlock[]): Promise<StopReason> {
    await say(client, sessionId, sent.flatMap(describeLink).join('\n'))
    return 'end_turn'
  }

  async function announceCommands(client: AgentContext, sessionId: string, session: Stored): Promise<void> {
    if (!commands) return
    await emit(client, sessionId, { sessionUpdate: 'available_commands_update', availableCommands: [...(session.commandsRefreshed === true ? REFRESHED_COMMANDS : FIRST_COMMANDS)] }, false)
  }

  async function echoImages(client: AgentContext, sessionId: string, sent: readonly ImageBlock[]): Promise<StopReason> {
    await say(client, sessionId, `saw ${String(sent.length)} image${sent.length === 1 ? '' : 's'}: ${sent.map(describeImage).join('; ')}`)
    return 'end_turn'
  }

  async function streamFlow(client: AgentContext, sessionId: string, size: number, pauseMs: number, kinds: readonly string[], body: string, signal: AbortSignal): Promise<StopReason> {
    for (const kind of kinds) {
      if (kind === 'plan') {
        const entries = body.split('\n').filter((line) => line.trim() !== '').map((content) => ({ content, priority: 'medium' as const, status: 'pending' as const }))
        await emit(client, sessionId, { sessionUpdate: 'plan', entries }, true)
        continue
      }
      const sessionUpdate = kind === 'thought' ? 'agent_thought_chunk' : 'agent_message_chunk'
      const messageId = `m-${randomUUID()}`
      for (let at = 0; at < body.length; at += size) {
        await sleep(pauseMs, signal)
        if (signal.aborted) return 'cancelled'
        await emit(client, sessionId, { sessionUpdate, messageId, content: { type: 'text', text: body.slice(at, at + size) } }, true)
      }
    }
    return 'end_turn'
  }

  async function stampedSteps(client: AgentContext, sessionId: string, parent: string, tag: string, command: string, interleaved: boolean): Promise<void> {
    const meta = { _meta: { claudeCode: { parentToolUseId: parent } } }
    const callId = `t-${randomUUID()}`
    await emit(client, sessionId, { sessionUpdate: 'agent_thought_chunk', messageId: `th-${randomUUID()}`, content: { type: 'text', text: `${tag} is looking around.` }, ...meta }, true)
    await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId: callId, title: `Run ${command}`, kind: 'execute', status: 'in_progress', rawInput: { command }, ...meta }, true)
    await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: 'completed', rawOutput: `${tag} ran ${command}`, ...meta }, true)
    if (interleaved) {
      await emit(client, sessionId, { sessionUpdate: 'agent_message_chunk', messageId: `m-${randomUUID()}`, content: { type: 'text', text: `${tag} finished scanning. I will read the file now.` }, ...meta }, true)
    }
    const readId = `t-${randomUUID()}`
    await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId: readId, title: `Read ${tag}.ts`, kind: 'read', status: 'completed', rawInput: { file_path: `${tag}.ts` }, rawOutput: 'contents', ...meta }, true)
    await emit(client, sessionId, { sessionUpdate: 'agent_message_chunk', messageId: `m-${randomUUID()}`, content: { type: 'text', text: `${tag} found what it needed.` }, ...meta }, true)
  }

  async function subagentFlow(client: AgentContext, sessionId: string, options: string, signal: AbortSignal): Promise<StopReason> {
    const launches = [['Explore', 'Find the routes'], ['Plan', 'Draft the plan']] as const
    const ids = launches.map(() => `t-${randomUUID()}`)
    await say(client, sessionId, 'Starting two subagents.')
    for (const [i, [type, description]] of launches.entries()) {
      await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId: ids[i] ?? '', title: 'Task', kind: 'think', status: 'pending', rawInput: {} }, true)
      await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId: ids[i] ?? '', status: 'in_progress', rawInput: { subagent_type: type, description, prompt: `${description} in this repository.` } }, true)
    }
    const interleaved = /\binterleaved\b/.test(options)
    await Promise.all(launches.map(([type], i) => stampedSteps(client, sessionId, ids[i] ?? '', type, `scan ${type.toLowerCase()}`, interleaved)))
    if (/\bhold\b/.test(options)) await sleep(60_000, signal)
    if (signal.aborted) return 'cancelled'
    for (const [i, [type]] of launches.entries()) await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId: ids[i] ?? '', status: 'completed', rawOutput: `${type} is done` }, true)
    await say(client, sessionId, 'Both subagents finished.')
    return 'end_turn'
  }

  function agentWork(client: AgentContext, sessionId: string, options: string, signal: AbortSignal): Promise<StopReason> {
    return agentWorkFlow(
      {
        emit: (update) => emit(client, sessionId, update, true),
        say: (text) => say(client, sessionId, text),
        sleep: (ms) => sleep(ms, signal),
        aborted: () => signal.aborted,
        later: (ms, run) => {
          setTimeout(() => { void run() }, ms).unref()
        },
      },
      options,
    )
  }

  async function workFlow(client: AgentContext, sessionId: string, options: string, signal: AbortSignal): Promise<StopReason> {
    const pause = () => sleep(40, signal)
    const tool = async (title: string, kind: 'read' | 'execute', rawInput: Record<string, string>, status: 'completed' | 'failed'): Promise<void> => {
      const toolCallId = `t-${randomUUID()}`
      await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId, title, kind, status: 'in_progress', rawInput }, true)
      await pause()
      await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status, rawOutput: status === 'failed' ? 'exit status 1' : 'ok' }, true)
    }
    await emit(client, sessionId, { sessionUpdate: 'agent_thought_chunk', messageId: `th-${randomUUID()}`, content: { type: 'text', text: 'Looking at the config first.' } }, true)
    await say(client, sessionId, 'Let me read the config.')
    await tool('Read config.json', 'read', { file_path: 'config.json' }, 'completed')
    await say(client, sessionId, 'Now the tests.')
    await tool('Run npm test', 'execute', { command: 'npm test' }, 'completed')
    const reads = /\blong\b/.test(options) ? 40 : /\bbatch\b/.test(options) ? 2 : 0
    for (let index = 1; index <= reads && !signal.aborted; index += 1) {
      const path = 'fixture-' + String(index) + '.txt'
      await tool('Read ' + path, 'read', { file_path: path }, 'completed')
    }
    if (/\bfail\b/.test(options)) await tool('Run npm run lint', 'execute', { command: 'npm run lint' }, 'failed')
    if (/\bretry\b/.test(options)) {
      await tool('Run npm run lint', 'execute', { command: 'npm run lint' }, 'failed')
      await tool('Run npm run lint', 'execute', { command: 'npm run lint' }, 'completed')
    }
    if (/\bask\b/.test(options)) {
      const stopped = await editFlow(client, sessionId, signal)
      if (stopped === 'cancelled') return stopped
    }
    if (/\bhold\b/.test(options)) {
      const toolCallId = `t-${randomUUID()}`
      await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId, title: 'Run npm run watch', kind: 'execute', status: 'in_progress', rawInput: { command: 'npm run watch' } }, true)
      await sleep(60_000, signal)
      if (signal.aborted) return 'cancelled'
    }
    await say(client, sessionId, 'All done.')
    return 'end_turn'
  }

  async function ignoreStopFlow(client: AgentContext, sessionId: string, totalMs: number): Promise<StopReason> {
    const toolCallId = `t-${randomUUID()}`
    const messageId = `m-${randomUUID()}`
    const thoughtId = `th-${randomUUID()}`
    await emit(client, sessionId, { sessionUpdate: 'tool_call', toolCallId, title: 'ignore-stop tool', kind: 'execute', status: 'in_progress' }, true)
    const until = Date.now() + totalMs
    for (let i = 1; Date.now() < until; i++) {
      await new Promise((resolve) => setTimeout(resolve, 40))
      await emit(client, sessionId, { sessionUpdate: 'agent_thought_chunk', messageId: thoughtId, content: { type: 'text', text: `late thought ${String(i)} ` } }, true)
      await emit(client, sessionId, { sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text: `late text ${String(i)} ` } }, true)
    }
    await emit(client, sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', rawOutput: 'late tool output' }, true)
    return 'end_turn'
  }

  async function hookFlow(client: AgentContext, sessionId: string, hook: string, text: string, signal: AbortSignal): Promise<StopReason | undefined> {
    const ran = await runHook(hook, find(sessionId).cwd, text, signal)
    if (signal.aborted) return 'cancelled'
    if (ran.code === PROMPT_HOOK_PASS) return undefined
    if (ran.code === PROMPT_HOOK_FAIL) throw RequestError.internalError(undefined, ran.stderr.trim())
    if (ran.code === PROMPT_HOOK_PARK) return parkFlow(client, sessionId, Number(ran.stdout.trim()))
    await say(client, sessionId, ran.code === 0 ? ran.stdout.trim() : `prompt hook exit ${String(ran.code)}: ${ran.stderr.trim()}`)
    return 'end_turn'
  }

  async function runPrompt(client: AgentContext, sessionId: string, text: string, signal: AbortSignal, otherwise?: () => Promise<StopReason>): Promise<StopReason> {
    const hooked = promptHook === undefined ? undefined : await hookFlow(client, sessionId, promptHook, text, signal)
    if (hooked !== undefined) return hooked
    const ignoreStop = IGNORE_STOP_PROMPT.exec(text)
    if (ignoreStop?.[1] !== undefined) return ignoreStopFlow(client, sessionId, Number(ignoreStop[1]))
    const subagents = SUBAGENT_PROMPT.exec(text)
    if (subagents) return subagentFlow(client, sessionId, subagents[1] ?? '', signal)
    const agentWorkDirective = AGENT_WORK_PROMPT.exec(text)
    if (agentWorkDirective) return agentWork(client, sessionId, agentWorkDirective[1] ?? '', signal)
    const work = WORK_PROMPT.exec(text)
    if (work) return workFlow(client, sessionId, work[1] ?? '', signal)
    const stream = STREAM_PROMPT.exec(text)
    if (stream?.[1] !== undefined && stream[2] !== undefined && stream[3] !== undefined && stream[4] !== undefined) {
      return streamFlow(client, sessionId, Math.max(1, Number(stream[1])), Number(stream[2]), stream[3].split(','), stream[4], signal)
    }
    const ask = /\bask (now|after-stop) (wait|abandon)\b/.exec(text)
    if (ask) return askFlow(client, sessionId, ask[1] === 'now' ? 'now' : 'after-stop', ask[2] === 'wait', signal)
    const uiReply = a2uiReply(text)
    if (uiReply) {
      await say(client, sessionId, uiReply.said)
      return toolFlow(client, sessionId, 'show_ui', uiReply.args, signal)
    }
    const directive = parseToolDirective(text)
    if (directive) return toolFlow(client, sessionId, directive.tool, directive.args, signal)
    const shellCommand = SHELL_PROMPT.exec(text)?.[1]
    if (shellCommand !== undefined) return shellFlow(client, sessionId, shellCommand, signal)
    const lower = text.toLowerCase()
    const session = find(sessionId)
    if (lower.includes('crash')) process.exit(3)
    if (text.includes('[skill-review]')) {
      return reviewFlow(client, sessionId, signal)
    }
    if (await scriptedFlow(client, sessionId, text)) return 'end_turn'
    if (lower.includes('title')) {
      await emit(client, sessionId, { sessionUpdate: 'session_info_update', title: 'Fake title' }, false)
      await say(client, sessionId, 'titled')
      return 'end_turn'
    }
    if (lower.includes('fail')) throw RequestError.internalError(undefined, 'scripted failure')
    if (lower.includes('slow')) {
      let messageId = `m-${randomUUID()}`
      let steersSeen = find(sessionId).steers
      for (let i = 1; i <= slowChunks; i++) {
        await sleep(slowChunkMs, signal)
        if (signal.aborted) return 'cancelled'
        const steers = find(sessionId).steers
        if (steers !== steersSeen) {
          steersSeen = steers
          messageId = `m-${randomUUID()}`
        }
        await emit(client, sessionId, { sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text: `part ${String(i)} ` } }, true)
      }
      return 'end_turn'
    }
    if (lower.includes('termout')) {
      await terminalFlow(client, sessionId)
      await say(client, sessionId, 'terminal done')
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
    if (lower.includes('silenterr')) {
      await reportSystemError(client, sessionId)
      return 'end_turn'
    }
    if (lower.includes('syserr')) {
      await reportSystemError(client, sessionId)
      await say(client, sessionId, 'rate limit reached')
      return 'end_turn'
    }
    if (lower.includes('ratelimit')) {
      await reportSystemError(client, sessionId)
      await sendTextChunk(client, sessionId, `Warning: Falling back from WebSockets to HTTPS transport. ${TPM_ERROR}\n\n`)
      await sendTextChunk(client, sessionId, `${TPM_ERROR}\n\n`)
      return 'end_turn'
    }
    if (lower.includes('settings')) {
      await say(client, sessionId, `settings: model=${session.model} effort=${currentEffort(session)} fast=${String(session.fast === true)} mode=${session.mode}`)
      return 'end_turn'
    }
    if (lower.includes('retune')) {
      session.effort = 'low'
      persist(sessionId, session)
      await emit(client, sessionId, { sessionUpdate: 'config_option_update', configOptions: configOptions(session) }, false)
      await say(client, sessionId, 'retuned')
      return 'end_turn'
    }
    if (lower.includes('list directories')) {
      await say(client, sessionId, `directories: ${(session.directories ?? []).join('|')}`)
      return 'end_turn'
    }
    if (lower.includes('model')) {
      await say(client, sessionId, `model: ${session.model}`)
      return 'end_turn'
    }
    if (RECALL_PROMPT.test(text)) {
      await say(client, sessionId, recalled(session.updates))
      return 'end_turn'
    }
    if (lower.includes('pong')) {
      await say(client, sessionId, 'pong')
      return 'end_turn'
    }
    if (otherwise) return otherwise()
    await say(client, sessionId, `echo: ${text}`)
    return 'end_turn'
  }

  return agent({ name: 'mishu-fake-agent' })
    .onRequest(methods.agent.initialize, ({ params }) => {
      booleanOptions = params.clientCapabilities?.session?.configOptions?.boolean != null
      terminalOutput = params.clientCapabilities?._meta?.['terminal_output'] === true
      return {
        protocolVersion: 1,
        agentInfo: { name: 'mishu-fake-agent', version: '0.0.0' },
        ...(steering ? { _meta: { steering: { supported: true } } } : {}),
        agentCapabilities: {
          loadSession,
          promptCapabilities: { image: images, audio: false, embeddedContext: false },
          mcpCapabilities: { http: true, sse: false },
          ...(fork || additionalDirectories || codex || list ? { sessionCapabilities: { ...(fork ? FORK_CAPABILITY : {}), ...(additionalDirectories ? { additionalDirectories: {} } : {}), ...(codex ? { close: {} } : {}), ...(list ? { list: {} } : {}) } } : {}),
        },
      }
    })
    .onRequest(methods.agent.session.new, async ({ params, client }) => {
      const sessionId = `fake-${randomUUID()}`
      const session: Live = { cwd: params.cwd, model: DEFAULT_MODEL, mode: defaultMode, updates: [], turn: null, steers: 0, directories: params.additionalDirectories ?? [], mcpUrls: httpServers(params.mcpServers) }
      sessions.set(sessionId, session)
      persist(sessionId, session)
      await announceCommands(client, sessionId, session)
      return { sessionId, configOptions: configOptions(session), ...modeState(session) }
    })
    .onRequest('session/fork', ForkParams, ({ params }) => {
      if (!fork) throw RequestError.methodNotFound('session/fork')
      const source = find(params.sessionId)
      const sessionId = `fake-${randomUUID()}`
      const at = params._meta?.jetbrains?.air?.fork?.messageId
      let updates = [...source.updates]
      if (at !== undefined) {
        const last = updates.findLastIndex((update) => update.sessionUpdate === 'agent_message_chunk' && update.messageId === at)
        if (last < 0) throw RequestError.invalidParams({ messageId: at }, `Fork point message ${at} was not found in session ${params.sessionId}`)
        updates = updates.slice(0, last + 1)
      }
      const copy: Live = { cwd: params.cwd, model: source.model, mode: source.mode, updates, turn: null, steers: 0, mcpUrls: [] }
      sessions.set(sessionId, copy)
      persist(sessionId, copy)
      return { sessionId, configOptions: configOptions(copy), ...modeState(copy) }
    })
    .onRequest(methods.agent.session.list, ({ params }) => {
      if (!list) throw RequestError.methodNotFound('session/list')
      const start = Number(params.cursor ?? 0)
      const all = storedSessions().filter(({ stored }) => params.cwd === null || params.cwd === undefined || stored.cwd === params.cwd)
      const page = listPageSize > 0 ? all.slice(start, start + listPageSize) : all.slice(start)
      const next = start + page.length
      return {
        sessions: page.map(({ id, stored, modified }) => ({ sessionId: id, cwd: stored.cwd, title: stored.title ?? firstUserText(stored.updates), updatedAt: stored.updatedAt ?? modified.toISOString(), _meta: { messageCount: stored.updates.filter((update) => update.sessionUpdate === 'user_message_chunk').length } })),
        ...(next < all.length ? { nextCursor: String(next) } : {}),
      }
    })
    .onRequest(methods.agent.session.load, async ({ params, client }) => {
      const session = find(params.sessionId)
      if (session.unloadable !== undefined) throw RequestError.internalError({ details: session.unloadable })
      if (codex && session.updates.length === 0) {
        throw RequestError.internalError({ details: `no rollout found for thread id ${params.sessionId}` })
      }
      session.model = DEFAULT_MODEL
      session.mode = defaultMode
      delete session.effort
      delete session.fast
      delete session.collaboration
      session.mcpUrls = httpServers(params.mcpServers)
      session.directories = params.additionalDirectories ?? []
      for (const update of session.updates) await emit(client, params.sessionId, update, false)
      await announceCommands(client, params.sessionId, session)
      return { configOptions: configOptions(session), ...modeState(session) }
    })
    .onRequest(methods.agent.session.setConfigOption, ({ params }) => {
      const session = find(params.sessionId)
      const { value } = params
      const text = typeof value === 'string' ? value : undefined
      if (codex && params.configId === 'mode' && isCodexMode(text)) {
        session.mode = text
      } else if (params.configId === 'model' && isModel(text)) {
        session.model = text
        session.effort = currentEffort(session)
        if (text !== 'fake-smart') session.fast = false
      } else if (params.configId === effortId && text !== undefined && effortValues(session.model).includes(text)) {
        session.effort = text
      } else if (codex && params.configId === 'collaboration_mode' && isCollaboration(text)) {
        session.collaboration = text
      } else if (!codex && params.configId === 'fast' && (typeof value === 'boolean' || text === 'on' || text === 'off')) {
        session.fast = (typeof value === 'boolean' ? value : text === 'on') && session.model === 'fake-smart'
      } else {
        throw RequestError.invalidParams(undefined, 'unknown config option or value')
      }
      persist(params.sessionId, session)
      return { configOptions: configOptions(session) }
    })
    .onRequest(methods.agent.session.setMode, ({ params }) => {
      const session = find(params.sessionId)
      if (!hasModes || !CODEX_MODES.some((mode) => mode.id === params.modeId)) throw RequestError.invalidParams(undefined, `unknown mode ${params.modeId}`)
      session.mode = params.modeId
      persist(params.sessionId, session)
      return {}
    })
    .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
      const session = find(params.sessionId)
      const text = promptText(params.prompt)
      const sent = promptImages(params.prompt)
      const links = promptLinks(params.prompt)
      if (sent.length > 0 && (rejectImages || /\brejectimages?\b/i.test(text))) {
        throw RequestError.invalidRequest(undefined, 'The current model does not support image input')
      }
      if (session.turn !== null) throw RequestError.invalidRequest(undefined, 'a prompt is already running in this session')
      const turn = new AbortController()
      session.turn = turn
      try {
        const userId = `u-${randomUUID()}`
        if (text !== '') session.updates.push({ sessionUpdate: 'user_message_chunk', messageId: userId, content: { type: 'text', text } })
        for (const image of sent) session.updates.push({ sessionUpdate: 'user_message_chunk', messageId: userId, content: codex ? { type: 'text', text: `[@image](data:${image.mimeType};base64,${image.data})` } : image })
        const refreshing = commands && REFRESH_COMMANDS.test(text)
        if (refreshing) session.commandsRefreshed = true
        persist(params.sessionId, session)
        if (refreshing) await announceCommands(client, params.sessionId, session)
        const echoLinksToo = links.length > 0 ? () => echoLinks(client, params.sessionId, links) : undefined
        const stopReason =
          sent.length > 0
            ? await echoImages(client, params.sessionId, sent).then((reason) => (echoLinksToo ? echoLinksToo() : reason))
            : await runPrompt(client, params.sessionId, text, turn.signal, echoLinksToo)
        const cost = /\bcost (\d+(?:\.\d+)?)\b/.exec(text)?.[1]
        await emit(client, params.sessionId, { sessionUpdate: 'usage_update', used: 120, size: 200000, ...(cost === undefined ? {} : { cost: { amount: Number(cost), currency: 'USD' } }) }, false)
        return { stopReason }
      } finally {
        session.turn = null
      }
    })
    .onRequest('_session/steering', SteerParams, ({ params, client }) => {
      if (!steering) throw RequestError.methodNotFound('_session/steering')
      const session = find(params.sessionId)
      if (session.turn === null || steerAnswersIdle) return { outcome: 'promptRequired', reason: 'noRunningTurn' }
      const text = promptText(params.prompt)
      if (/\brefuse-steer\b/i.test(text)) throw RequestError.invalidRequest(undefined, 'the agent refused the message')
      session.steers += 1
      const userId = `u-${randomUUID()}`
      if (text !== '') session.updates.push({ sessionUpdate: 'user_message_chunk', messageId: userId, content: { type: 'text', text } })
      persist(params.sessionId, session)
      setImmediate(() => {
        void say(client, params.sessionId, `steered: ${text}`)
      })
      return { outcome: 'injected' }
    })
    .onRequest(methods.agent.session.close, ({ params }) => {
      for (const child of shellChildren.get(params.sessionId) ?? []) {
        if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL')
      }
      shellChildren.delete(params.sessionId)
      sessions.delete(params.sessionId)
      return {}
    })
    .onNotification(methods.agent.session.cancel, ({ params }) => {
      sessions.get(params.sessionId)?.turn?.abort()
    })
}
