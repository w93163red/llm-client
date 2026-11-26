import type { ImageContent } from '@earendil-works/pi-ai'
import type { AgentSession, AgentSessionEvent } from '@earendil-works/pi-coding-agent'

// Every Pi type this package names is derived from the SDK's own declarations, so a Pi upgrade that changes one fails the typecheck here.
export type PiEvent = AgentSessionEvent
export type PiEventType = PiEvent['type']
export type PiEventOf<T extends PiEventType> = Extract<PiEvent, { type: T }>

export type PiStreamEvent = PiEventOf<'message_update'>['assistantMessageEvent']
export type PiStreamEventType = PiStreamEvent['type']
export type PiStreamEventOf<T extends PiStreamEventType> = Extract<PiStreamEvent, { type: T }>

export type PiMessage = AgentSession['messages'][number]
export type PiAssistantMessage = Extract<PiMessage, { role: 'assistant' }>
export type PiUserMessage = Extract<PiMessage, { role: 'user' }>
export type PiToolResultMessage = Extract<PiMessage, { role: 'toolResult' }>
export type PiModel = NonNullable<AgentSession['model']>
export type PiThinkingLevel = AgentSession['thinkingLevel']
export type PiImage = ImageContent

export interface PiUsage {
  readonly used: number
  readonly size: number
  readonly cost: number
}

// What one tool call asks the gate. `readOnlyHint` is the MCP annotation the tool's server declared.
export interface GateCall {
  readonly toolCallId: string
  readonly name: string
  readonly input: unknown
  readonly readOnlyHint: boolean
  readonly nested: boolean
}

export type GateVerdict = { readonly allow: true } | { readonly allow: false; readonly reason: string }

export type ToolGate = (call: GateCall, signal: AbortSignal | undefined) => Promise<GateVerdict>

// An MCP server in the shape Pi's `registerMcpServer` takes.
export type PiMcpConfig =
  | { readonly url: string; readonly headers: Readonly<Record<string, string>>; readonly exposure: 'direct'; readonly timeout: number }
  | { readonly command: string; readonly args: readonly string[]; readonly env: Readonly<Record<string, string>>; readonly exposure: 'direct'; readonly timeout: number }

export interface PiMcpServer {
  readonly name: string
  readonly config: PiMcpConfig
}

export interface PiSessionRequest {
  readonly cwd: string
  readonly mcpServers: readonly PiMcpServer[]
  readonly gate: ToolGate
}

// The part of an AgentSession this package uses. The ACP agent depends on this, never on the SDK's class, so the mapping runs against a stub.
export interface PiSessionPort {
  readonly id: string
  subscribe(listener: (event: PiEvent) => void): () => void
  prompt(text: string, images: readonly PiImage[]): Promise<void>
  abort(): Promise<void>
  waitForIdle(): Promise<void>
  model(): PiModel | undefined
  setModel(model: PiModel): Promise<void>
  thinkingLevel(): PiThinkingLevel
  thinkingLevels(): readonly PiThinkingLevel[]
  setThinkingLevel(level: PiThinkingLevel): void
  usage(): PiUsage | undefined
  history(): readonly PiMessage[]
  // Ends the session and everything it started, such as the stdio MCP servers.
  close(): Promise<void>
}

export interface PiHost {
  models(): Promise<readonly PiModel[]>
  create(request: PiSessionRequest): Promise<PiSessionPort>
  open(id: string, request: PiSessionRequest): Promise<PiSessionPort | undefined>
}
