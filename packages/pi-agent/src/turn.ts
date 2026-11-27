import type { SessionConfigOption, ToolCallContent } from '@agentclientprotocol/sdk'
import type { PiAssistantMessage, PiForkPoint, PiUsage } from './pi.ts'
import type { FileReader } from './tools.ts'

export const messageId = (ordinal: number, contentIndex: number): string => `pi-${String(ordinal)}-${String(contentIndex)}`
export const thoughtId = (ordinal: number, contentIndex: number): string => `pi-${String(ordinal)}-${String(contentIndex)}t`

const MESSAGE_ID = /^pi-(\d+)-(\d+)(t?)$/

export function parseMessageId(id: string): PiForkPoint | undefined {
  const match = MESSAGE_ID.exec(id)
  if (match === null) return undefined
  return { ordinal: Number(match[1]), index: Number(match[2]), thought: match[3] === 't' }
}

export type TurnEnd = { readonly kind: 'stopped'; readonly stopReason: 'end_turn' | 'max_tokens' | 'cancelled' } | { readonly kind: 'failed'; readonly message: string }

export interface TurnSource {
  readonly cwd: string
  readonly reader: FileReader
  readonly usage: () => PiUsage | undefined
  readonly options: () => SessionConfigOption[]
}

export class Turn {
  readonly cwd: string
  readonly reader: FileReader
  readonly usage: () => PiUsage | undefined
  readonly options: () => SessionConfigOption[]
  #assistants = 0
  #last: Pick<PiAssistantMessage, 'stopReason' | 'errorMessage'> | undefined
  #aborted = false
  readonly #edits = new Map<string, ToolCallContent[]>()

  constructor(source: TurnSource) {
    this.cwd = source.cwd
    this.reader = source.reader
    this.usage = source.usage
    this.options = source.options
  }

  begin(assistantsBefore: number): void {
    this.#assistants = assistantsBefore
    this.#last = undefined
    this.#aborted = false
    this.#edits.clear()
  }

  rememberEdits(toolCallId: string, edits: ToolCallContent[]): void {
    this.#edits.set(toolCallId, edits)
  }

  edits(toolCallId: string): ToolCallContent[] {
    return this.#edits.get(toolCallId) ?? []
  }

  beginAssistant(): void {
    this.#assistants += 1
  }

  messageId(contentIndex: number): string {
    return messageId(this.#assistants - 1, contentIndex)
  }

  thoughtId(contentIndex: number): string {
    return thoughtId(this.#assistants - 1, contentIndex)
  }

  endAssistant(message: Pick<PiAssistantMessage, 'stopReason' | 'errorMessage'>): void {
    this.#last = message
  }

  settle(aborted: boolean): void {
    this.#aborted = aborted
  }

  end(): TurnEnd {
    if (this.#aborted) return { kind: 'stopped', stopReason: 'cancelled' }
    if (this.#last?.stopReason === 'error') return { kind: 'failed', message: this.#last.errorMessage ?? 'The model request failed.' }
    if (this.#last?.stopReason === 'length') return { kind: 'stopped', stopReason: 'max_tokens' }
    return { kind: 'stopped', stopReason: 'end_turn' }
  }
}
