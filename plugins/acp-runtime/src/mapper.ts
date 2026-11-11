import type { SessionUpdate, ToolCallContent, ToolCallUpdate } from '@agentclientprotocol/sdk'
import type { EventDraft, StopReason, ToolContent, ToolKind, ToolStatus, TranscriptEvent } from '@mishu/protocol'
import { previewOutput } from './preview.ts'

interface OpenTool {
  readonly startedAt: number
  status: ToolStatus
  output: string
}

interface Accumulating {
  readonly id: string
  text: string
}

const FAILED_TURN_STOP_REASON: StopReason = 'cancelled'

type IdlessKind = 'message' | 'thought'

class IdlessIds {
  #count = { message: 0, thought: 0 }
  #current: { message: string | null; thought: string | null } = { message: null, thought: null }

  ofThisTurn(kind: IdlessKind): string {
    return (this.#current[kind] ??= `${kind}-${String(++this.#count[kind])}`)
  }

  endTurn(): void {
    this.#current = { message: null, thought: null }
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
  #message: Accumulating | null = null
  readonly #closedText = new Map<string, string>()
  #user: Accumulating | null = null
  #anonymousUsers = 0
  readonly #idless = new IdlessIds()
  #systemError = false
  #replay: { readonly known: KnownHistory; usersSeen: number } | null = null

  constructor(now: () => number = Date.now) {
    this.#now = now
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

  endTurn(): EventDraft[] {
    const drafts = this.#closeAgentOutput()
    if (this.#systemError) {
      this.#systemError = false
      drafts.push({ kind: 'error', message: 'The agent reported a system error.', source: 'agent' })
    }
    for (const [toolCallId, tool] of this.#open) drafts.push(this.#end(toolCallId, tool, false))
    this.#open.clear()
    return drafts
  }

  // Every turn end writes the same closing `status`, so a client never has to infer idle from an error.
  // A failed prompt reports `cancelled`: the turn did not complete, and the error event says why.
  finishTurn(stopReason: StopReason): EventDraft[] {
    return [...this.endTurn(), { kind: 'status', status: { state: 'idle', stopReason } }]
  }

  failTurn(message: string, source: 'prompt' | 'agent'): EventDraft[] {
    return [...this.endTurn(), { kind: 'error', message, source }, { kind: 'status', status: { state: 'idle', stopReason: FAILED_TURN_STOP_REASON } }]
  }

  #mapUserChunk(update: Extract<SessionUpdate, { sessionUpdate: 'user_message_chunk' }>): EventDraft[] {
    if (this.#replay === null || update.content.type !== 'text') return []
    const id = update.messageId ?? this.#user?.id ?? `user-${String(++this.#anonymousUsers)}`
    const startsUser = this.#user?.id !== id
    const drafts = this.#user && this.#user.id !== id ? this.#closeUser() : []
    if (startsUser) drafts.push(...this.#closeAgentOutput())
    this.#user ??= { id, text: '' }
    this.#user.text += update.content.text
    return drafts
  }

  #closeUser(): EventDraft[] {
    const user = this.#user
    this.#user = null
    if (user === null || this.#replay === null) return []
    const index = this.#replay.usersSeen++
    if (index < this.#replay.known.userMessages) return []
    return [{ kind: 'user', id: user.id, text: user.text, images: [] }]
  }

  #mapOther(update: SessionUpdate): EventDraft[] {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
        return update.content.type === 'text' ? this.#chunk(update.messageId, update.content.text, false) : []
      case 'agent_thought_chunk':
        return update.content.type === 'text' ? this.#chunk(update.messageId, update.content.text, true) : []
      case 'tool_call':
        return this.#toolCall(update)
      case 'tool_call_update':
        return this.#toolUpdate(update)
      case 'plan':
        return [{ kind: 'plan', entries: update.entries.map(({ content, priority, status }) => ({ content, priority, status })) }]
      case 'available_commands_update':
        return [{ kind: 'commands', commands: update.availableCommands.map((c) => ({ name: c.name, description: c.description })) }]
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

  #chunk(messageId: string | null | undefined, text: string, thought: boolean): EventDraft[] {
    if (thought) {
      const id = messageId ?? this.#idless.ofThisTurn('thought')
      return this.#replay?.known.thoughtIds.has(id) ? [] : [{ kind: 'reasoning.delta', messageId: id, text }]
    }
    const id = messageId ?? this.#message?.id ?? this.#idless.ofThisTurn('message')
    if (this.#replay?.known.messageIds.has(id)) return []
    const drafts = this.#message && this.#message.id !== id ? this.#closeMessage() : []
    this.#message ??= { id, text: this.#closedText.get(id) ?? '' }
    this.#message.text += text
    drafts.push({ kind: 'assistant.delta', messageId: id, text })
    return drafts
  }

  #closeAgentOutput(): EventDraft[] {
    this.#idless.endTurn()
    const drafts = this.#closeMessage()
    this.#closedText.clear()
    return drafts
  }

  #closeMessage(): EventDraft[] {
    const message = this.#message
    this.#message = null
    if (message === null) return []
    this.#closedText.set(message.id, message.text)
    const drafts: EventDraft[] = [{ kind: 'assistant', messageId: message.id, text: message.text }]
    if (this.#systemError) {
      this.#systemError = false
      drafts.push({ kind: 'error', message: message.text, source: 'agent' })
    }
    return drafts
  }

  #toolCall(update: Extract<SessionUpdate, { sessionUpdate: 'tool_call' }>): EventDraft[] {
    const { toolCallId } = update
    if (this.#replay?.known.toolCallIds.has(toolCallId) || this.#open.has(toolCallId) || this.#ended.has(toolCallId)) return []
    const tool: OpenTool = { startedAt: this.#now(), status: update.status ?? 'pending', output: outputOf(update) ?? '' }
    this.#open.set(toolCallId, tool)
    const drafts: EventDraft[] = [
      { kind: 'tool.start', toolCallId, title: update.title, toolKind: update.kind ?? 'other', rawInput: update.rawInput },
    ]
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
      tool = { startedAt: this.#now(), status: 'pending', output: '' }
      this.#open.set(toolCallId, tool)
      drafts.push({ kind: 'tool.start', toolCallId, title: update.title ?? toolCallId, toolKind: kind, rawInput: update.rawInput })
    }
    tool.status = update.status ?? tool.status
    const output = outputOf(update)
    if (output !== undefined) tool.output = output
    drafts.push({
      kind: 'tool.update',
      toolCallId,
      status: tool.status,
      content: contentOf(update.content),
      ...(output === undefined ? {} : { output: previewOutput(output).output }),
    })
    if (tool.status === 'completed' || tool.status === 'failed') {
      drafts.push(this.#end(toolCallId, tool, tool.status === 'completed'))
      this.#open.delete(toolCallId)
    }
    return drafts
  }

  #end(toolCallId: string, tool: OpenTool, ok: boolean): EventDraft {
    this.#ended.add(toolCallId)
    const { output, fullOutputLength } = previewOutput(tool.output)
    return { kind: 'tool.end', toolCallId, ok, output, fullOutputLength, durationMs: this.#now() - tool.startedAt }
  }
}
