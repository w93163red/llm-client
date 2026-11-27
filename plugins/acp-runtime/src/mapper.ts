import { stripVTControlCharacters } from 'node:util'
import type { SessionUpdate, ToolCallContent, ToolCallUpdate } from '@agentclientprotocol/sdk'
import type { EventDraft, ImageAttachment, StopReason, SubagentFacts, ToolContent, ToolKind, ToolStatus, ToolTerminal, TranscriptEvent } from '@mishu/protocol'
import { describeFailure } from './failure.ts'
import { PREVIEW_LIMIT, previewOutput } from './preview.ts'

interface OpenTool {
  readonly startedAt: number
  rawInput: string
  readonly toolKind: ToolKind
  status: ToolStatus
  output: string
  terminalOutput: string
  terminalLength: number
}

interface Accumulating {
  readonly id: string
  readonly parent: string | undefined
  text: string
}

interface AccumulatingUser {
  readonly id: string
  text: string
  readonly images: ImageAttachment[]
}

export interface ImageIntake {
  store(mimeType: string, base64: string): ImageAttachment | undefined
}

// Codex replays a sent image as the text `[@image](data:<mime>;base64,<data>)`, one chunk per image.
const CODEX_IMAGE_LINK = /^\[@image\]\(data:([^;,)]+);base64,([A-Za-z0-9+/=]+)\)$/

const SYSTEM_ERROR_TEXT = 'The agent reported a system error.'

type IdlessKind = 'message' | 'thought'

class IdlessIds {
  #count = { message: 0, thought: 0 }
  #current = new Map<string, string>()

  ofThisTurn(kind: IdlessKind, lane: string): string {
    const key = `${lane}\u0000${kind}`
    let id = this.#current.get(key)
    if (id === undefined) {
      id = `${kind}-${String(++this.#count[kind])}`
      this.#current.set(key, id)
    }
    return id
  }

  endTurn(): void {
    this.#current.clear()
  }

  restartCounting(): void {
    this.#count = { message: 0, thought: 0 }
    this.endTurn()
  }
}

export interface KnownHistory {
  readonly messageIds: ReadonlySet<string>
  readonly thoughtIds: ReadonlySet<string>
  readonly toolCallIds: ReadonlySet<string>
  readonly userMessages: number
}

export function knownHistory(events: readonly TranscriptEvent[]): KnownHistory {
  return {
    messageIds: new Set(events.flatMap((e) => (e.kind === 'assistant' ? [e.messageId] : []))),
    thoughtIds: new Set(events.flatMap((e) => (e.kind === 'reasoning.delta' ? [e.messageId] : []))),
    toolCallIds: new Set(events.flatMap((e) => (e.kind === 'tool.start' ? [e.toolCallId] : []))),
    userMessages: events.filter((e) => e.kind === 'user').length,
  }
}

function contentOf(blocks: readonly ToolCallContent[] | null | undefined): ToolContent[] {
  const out: ToolContent[] = []
  for (const block of blocks ?? []) {
    if (block.type === 'diff') {
      out.push({ type: 'diff', path: block.path, oldText: block.oldText ?? null, newText: block.newText })
    } else if (block.type === 'content' && block.content.type === 'text') {
      out.push({ type: 'text', text: block.content.text })
    }
  }
  return out
}

function outputOf(update: { rawOutput?: unknown; content?: readonly ToolCallContent[] | null }): string | undefined {
  const { rawOutput } = update
  if (typeof rawOutput === 'string') return rawOutput
  if (rawOutput !== undefined && rawOutput !== null) return JSON.stringify(rawOutput)
  const text = contentOf(update.content).flatMap((c) => (c.type === 'text' ? [c.text] : []))
  return text.length > 0 ? text.join('\n') : undefined
}

function keepTerminalText(tool: OpenTool, data: string | undefined): void {
  if (data === undefined) return
  tool.terminalLength += data.length
  if (tool.terminalOutput.length < PREVIEW_LIMIT) tool.terminalOutput += data.slice(0, PREVIEW_LIMIT - tool.terminalOutput.length)
}

function recordField(source: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  const value = source[key]
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
}

function terminalOf(meta: Record<string, unknown> | null | undefined): ToolTerminal | undefined {
  if (!meta) return undefined
  const info = recordField(meta, 'terminal_info')
  const output = recordField(meta, 'terminal_output')
  const exit = recordField(meta, 'terminal_exit')
  const id = [info, output, exit].map((part) => part?.['terminal_id']).find((value): value is string => typeof value === 'string' && value !== '')
  if (id === undefined) return undefined
  const data = output?.['data']
  const code = exit?.['exit_code']
  const signal = exit?.['signal']
  return {
    id,
    ...(typeof data === 'string' && data !== '' ? { data } : {}),
    ...(exit ? { exit: { code: typeof code === 'number' ? code : null, signal: typeof signal === 'string' ? signal : null } } : {}),
  }
}

const ROOT_LANE = ''

function parentOf(update: { readonly _meta?: { readonly [key: string]: unknown } | null }): string | undefined {
  const claude = update._meta?.['claudeCode']
  if (typeof claude !== 'object' || claude === null || !('parentToolUseId' in claude)) return undefined
  const { parentToolUseId } = claude
  return typeof parentToolUseId === 'string' && parentToolUseId !== '' ? parentToolUseId : undefined
}

const REPORT_LIMIT = 4000

const nonNegative = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined)
const nonEmpty = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)

function subagentOf(update: { readonly _meta?: { readonly [key: string]: unknown } | null }): SubagentFacts | undefined {
  const claude = update._meta?.['claudeCode']
  if (typeof claude !== 'object' || claude === null || !('toolResponse' in claude)) return undefined
  const { toolResponse } = claude
  if (typeof toolResponse !== 'object' || toolResponse === null) return undefined
  const response = toolResponse as Record<string, unknown>
  if (nonEmpty(response['agentId']) === undefined) return undefined
  const report = recordField(response, 'handbackReport')?.['text']
  const tokens = nonNegative(response['totalTokens'])
  const toolUses = nonNegative(response['totalToolUseCount'])
  const durationMs = nonNegative(response['totalDurationMs'])
  const status = nonEmpty(response['status'])
  const agentType = nonEmpty(response['agentType'])
  const model = nonEmpty(response['resolvedModel'])
  return {
    ...(response['isAsync'] === true ? { background: true } : {}),
    ...(status === undefined ? {} : { status }),
    ...(agentType === undefined ? {} : { agentType }),
    ...(durationMs === undefined ? {} : { durationMs }),
    ...(tokens === undefined ? {} : { tokens: Math.trunc(tokens) }),
    ...(toolUses === undefined ? {} : { toolUses: Math.trunc(toolUses) }),
    ...(model === undefined ? {} : { model }),
    ...(typeof report === 'string' && report !== '' ? { report: report.slice(0, REPORT_LIMIT) } : {}),
  }
}

interface ChildSession {
  readonly id: string
  readonly parentId: string | undefined
  readonly title: string | undefined
}

function childSessionOf(update: { readonly _meta?: { readonly [key: string]: unknown } | null }): ChildSession | undefined {
  const child = update._meta?.['opencode/child-session']
  if (typeof child !== 'object' || child === null) return undefined
  const { id, parentID, title } = child as Record<string, unknown>
  if (typeof id !== 'string' || id === '') return undefined
  return { id, parentId: typeof parentID === 'string' ? parentID : undefined, title: typeof title === 'string' ? title : undefined }
}

const scopeOf = (toolCallId: string): string => (toolCallId.includes(':') ? (toolCallId.split(':')[0] ?? ROOT_LANE) : ROOT_LANE)

function descriptionOf(rawInput: string): string | undefined {
  try {
    const input: unknown = JSON.parse(rawInput)
    const description = typeof input === 'object' && input !== null ? (input as Record<string, unknown>)['description'] : undefined
    return typeof description === 'string' ? description : undefined
  } catch {
    return undefined
  }
}

const withParent = (parent: string | undefined) => (parent === undefined ? {} : { parentToolCallId: parent })

function isSystemError(update: SessionUpdate): boolean {
  const meta = update._meta
  if (typeof meta !== 'object' || meta === null) return false
  const codex = meta['codex']
  if (typeof codex !== 'object' || codex === null || !('threadStatus' in codex)) return false
  const { threadStatus } = codex
  return typeof threadStatus === 'object' && threadStatus !== null && 'type' in threadStatus && threadStatus.type === 'systemError'
}

export class UpdateMapper {
  readonly #now: () => number
  readonly #open = new Map<string, OpenTool>()
  readonly #ended = new Set<string>()
  readonly #messages = new Map<string, Accumulating>()
  readonly #childParents = new Map<string, string>()
  readonly #claimed = new Set<string>()
  readonly #closedText = new Map<string, string>()
  #user: AccumulatingUser | null = null
  #anonymousUsers = 0
  readonly #idless = new IdlessIds()
  #systemError = false
  #replay: { readonly known: KnownHistory; usersSeen: number } | null = null
  readonly #intake: ImageIntake | undefined

  constructor(now: () => number = Date.now, intake?: ImageIntake) {
    this.#now = now
    this.#intake = intake
  }

  startReplay(known: KnownHistory): void {
    this.#replay = { known, usersSeen: 0 }
    this.#idless.restartCounting()
  }

  endReplay(): EventDraft[] {
    const drafts = [...this.#closeUser(), ...this.endTurn()]
    this.#replay = null
    return drafts
  }

  map(update: SessionUpdate): EventDraft[] {
    if (update.sessionUpdate !== 'user_message_chunk') {
      const closedUser = this.#closeUser()
      return [...closedUser, ...this.#mapOther(update)]
    }
    return this.#mapUserChunk(update)
  }

  get replaying(): boolean {
    return this.#replay !== null
  }

  settleMessages(): EventDraft[] {
    return [...this.#messages.keys()].flatMap((lane) => this.#closeMessage(lane))
  }

  runsCommand(): boolean {
    return [...this.#open.values()].some((tool) => tool.toolKind === 'execute')
  }

  endTurn(): EventDraft[] {
    const drafts = this.#closeAgentOutput()
    if (this.#systemError) {
      this.#systemError = false
      drafts.push({ kind: 'error', message: SYSTEM_ERROR_TEXT, source: 'agent' })
    }
    for (const [toolCallId, tool] of this.#open) drafts.push(this.#end(toolCallId, tool, false))
    this.#open.clear()
    this.#childParents.clear()
    this.#claimed.clear()
    return drafts
  }

  finishTurn(stopReason: StopReason): EventDraft[] {
    return [...this.endTurn(), { kind: 'status', status: { state: 'idle', stopReason } }]
  }

  failTurn(message: string, source: 'prompt' | 'agent'): EventDraft[] {
    return [...this.endTurn(), { kind: 'error', message, source }, { kind: 'status', status: { state: 'idle', stopReason: 'failed' } }]
  }

  #mapUserChunk(update: Extract<SessionUpdate, { sessionUpdate: 'user_message_chunk' }>): EventDraft[] {
    const { content } = update
    if (this.#replay === null || (content.type !== 'text' && content.type !== 'image')) return []
    const id = update.messageId ?? this.#user?.id ?? `user-${String(++this.#anonymousUsers)}`
    const startsUser = this.#user?.id !== id
    const drafts = this.#user && this.#user.id !== id ? this.#closeUser() : []
    if (startsUser) drafts.push(...this.#closeAgentOutput())
    this.#user ??= { id, text: '', images: [] }
    if (content.type === 'image') this.#addImage(content.mimeType, content.data)
    else {
      const link = CODEX_IMAGE_LINK.exec(content.text)
      if (link?.[1] !== undefined && link[2] !== undefined) this.#addImage(link[1], link[2])
      else this.#user.text += content.text
    }
    return drafts
  }

  #addImage(mimeType: string, base64: string): void {
    const replay = this.#replay
    const user = this.#user
    if (replay === null || user === null || replay.usersSeen < replay.known.userMessages) return
    const image = this.#intake?.store(mimeType, base64)
    if (image) user.images.push(image)
  }

  #closeUser(): EventDraft[] {
    const user = this.#user
    this.#user = null
    if (user === null || this.#replay === null) return []
    const index = this.#replay.usersSeen++
    if (index < this.#replay.known.userMessages) return []
    return [{ kind: 'user', id: user.id, text: user.text, images: user.images }]
  }

  #mapOther(update: SessionUpdate): EventDraft[] {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
        return update.content.type === 'text' ? this.#chunk(update.messageId, update.content.text, false, this.#parentOf(update)) : []
      case 'agent_thought_chunk':
        return update.content.type === 'text' ? this.#chunk(update.messageId, update.content.text, true, this.#parentOf(update)) : []
      case 'tool_call':
        return this.#toolCall(update)
      case 'tool_call_update':
        return this.#toolUpdate(update)
      case 'plan':
        return [{ kind: 'plan', entries: update.entries.map(({ content, priority, status }) => ({ content, priority, status })), ...withParent(this.#parentOf(update)) }]
      case 'available_commands_update':
        return [
          {
            kind: 'commands',
            commands: update.availableCommands.map(({ name, description, input }) => ({ name, description, ...(input?.hint ? { hint: input.hint } : {}) })),
          },
        ]
      case 'session_info_update':
        if (this.#replay === null && isSystemError(update)) this.#systemError = true
        return typeof update.title === 'string' ? [{ kind: 'title', text: update.title }] : []
      case 'usage_update':
        return [
          {
            kind: 'usage',
            used: update.used,
            size: update.size,
            ...(update.cost ? { cost: update.cost.amount } : {}),
          },
        ]
      default:
        return []
    }
  }

  #parentOf(update: { readonly _meta?: { readonly [key: string]: unknown } | null }): string | undefined {
    const stamped = parentOf(update)
    if (stamped !== undefined) return stamped
    const child = childSessionOf(update)
    if (child === undefined) return undefined
    const known = this.#childParents.get(child.id)
    if (known !== undefined) return known
    const scope = child.parentId !== undefined && this.#childParents.has(child.parentId) ? child.parentId : ROOT_LANE
    const open = [...this.#open].filter(([id, tool]) => tool.toolKind === 'think' && !this.#claimed.has(id) && scopeOf(id) === scope)
    const match = open.find(([, tool]) => child.title !== undefined && descriptionOf(tool.rawInput) === child.title) ?? (open.length === 1 ? open[0] : undefined)
    if (match === undefined) return undefined
    this.#claimed.add(match[0])
    this.#childParents.set(child.id, match[0])
    return match[0]
  }

  #chunk(messageId: string | null | undefined, text: string, thought: boolean, parent: string | undefined): EventDraft[] {
    const lane = parent ?? ROOT_LANE
    if (thought) {
      const id = messageId ?? this.#idless.ofThisTurn('thought', lane)
      return this.#replay?.known.thoughtIds.has(id) ? [] : [{ kind: 'reasoning.delta', messageId: id, text, ...withParent(parent) }]
    }
    const open = this.#messages.get(lane)
    const id = messageId ?? open?.id ?? this.#idless.ofThisTurn('message', lane)
    if (this.#replay?.known.messageIds.has(id)) return []
    const drafts = open && open.id !== id ? this.#closeMessage(lane) : []
    const message = this.#messages.get(lane) ?? { id, parent, text: this.#closedText.get(id) ?? '' }
    this.#messages.set(lane, message)
    message.text += text
    drafts.push({ kind: 'assistant.delta', messageId: id, text, ...withParent(parent) })
    return drafts
  }

  #closeAgentOutput(): EventDraft[] {
    this.#idless.endTurn()
    const drafts = [...this.#messages.keys()].flatMap((lane) => this.#closeMessage(lane))
    this.#closedText.clear()
    return drafts
  }

  #closeMessage(lane: string): EventDraft[] {
    const message = this.#messages.get(lane)
    this.#messages.delete(lane)
    if (message === undefined) return []
    this.#closedText.set(message.id, message.text)
    const drafts: EventDraft[] = [{ kind: 'assistant', messageId: message.id, text: message.text, ...withParent(message.parent) }]
    if (this.#systemError) {
      this.#systemError = false
      const { message: failure, notices, pickModel } = describeFailure(message.text)
      drafts.push({
        kind: 'error',
        message: failure === '' ? SYSTEM_ERROR_TEXT : failure,
        source: 'agent',
        messageId: message.id,
        ...(notices.length > 0 ? { notices } : {}),
        ...(pickModel ? { retry: { action: 'pick-model' } } : {}),
      })
    }
    return drafts
  }

  #openTool(toolKind: ToolKind, status: ToolStatus, output: string): OpenTool {
    return { startedAt: this.#now(), rawInput: '', toolKind, status, output, terminalOutput: '', terminalLength: 0 }
  }

  #toolCall(update: Extract<SessionUpdate, { sessionUpdate: 'tool_call' }>): EventDraft[] {
    const { toolCallId } = update
    if (this.#replay?.known.toolCallIds.has(toolCallId) || this.#open.has(toolCallId) || this.#ended.has(toolCallId)) return []
    const tool = this.#openTool(update.kind ?? 'other', update.status ?? 'pending', outputOf(update) ?? '')
    this.#open.set(toolCallId, tool)
    const drafts: EventDraft[] = [
      { kind: 'tool.start', toolCallId, title: update.title, toolKind: update.kind ?? 'other', rawInput: update.rawInput, ...withParent(this.#parentOf(update)) },
    ]
    tool.rawInput = JSON.stringify(update.rawInput ?? null)
    const terminal = terminalOf(update._meta)
    if (terminal !== undefined) {
      keepTerminalText(tool, terminal.data)
      drafts.push({ kind: 'tool.update', toolCallId, status: tool.status, content: [], terminal })
    }
    if (tool.status === 'completed' || tool.status === 'failed') {
      drafts.push(this.#end(toolCallId, tool, tool.status === 'completed'))
      this.#open.delete(toolCallId)
    }
    return drafts
  }

  #toolUpdate(update: ToolCallUpdate): EventDraft[] {
    const { toolCallId } = update
    if (this.#replay?.known.toolCallIds.has(toolCallId) || this.#ended.has(toolCallId)) return []
    const drafts: EventDraft[] = []
    let tool = this.#open.get(toolCallId)
    if (tool === undefined) {
      const kind: ToolKind = update.kind ?? 'other'
      tool = this.#openTool(kind, 'pending', '')
      this.#open.set(toolCallId, tool)
      drafts.push({ kind: 'tool.start', toolCallId, title: update.title ?? toolCallId, toolKind: kind, rawInput: update.rawInput, ...withParent(this.#parentOf(update)) })
      tool.rawInput = JSON.stringify(update.rawInput ?? null)
    }
    const input = update.rawInput === undefined || update.rawInput === null ? undefined : JSON.stringify(update.rawInput)
    const changedInput = input !== undefined && input !== tool.rawInput
    if (changedInput) tool.rawInput = input
    tool.status = update.status ?? tool.status
    const output = outputOf(update)
    if (output !== undefined) tool.output = output
    const terminal = terminalOf(update._meta)
    keepTerminalText(tool, terminal?.data)
    const subagent = subagentOf(update)
    drafts.push({
      kind: 'tool.update',
      toolCallId,
      status: tool.status,
      ...(changedInput ? { rawInput: update.rawInput } : {}),
      ...(subagent === undefined ? {} : { subagent }),
      content: contentOf(update.content),
      ...(output === undefined ? {} : { output: previewOutput(output).output }),
      ...(terminal === undefined ? {} : { terminal }),
    })
    if (tool.status === 'completed' || tool.status === 'failed') {
      drafts.push(this.#end(toolCallId, tool, tool.status === 'completed'))
      this.#open.delete(toolCallId)
    }
    return drafts
  }

  #end(toolCallId: string, tool: OpenTool, ok: boolean): EventDraft {
    this.#ended.add(toolCallId)
    const { output, fullOutputLength } =
      tool.output === '' && tool.terminalLength > 0
        ? { output: stripVTControlCharacters(tool.terminalOutput), fullOutputLength: tool.terminalLength }
        : previewOutput(tool.output)
    return { kind: 'tool.end', toolCallId, ok, output, fullOutputLength, durationMs: this.#now() - tool.startedAt }
  }
}
