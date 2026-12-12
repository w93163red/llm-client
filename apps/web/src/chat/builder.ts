import type { FinishReason } from 'ai'
import type { MishuChunk, MishuMessage, MishuMetadata, MishuPart } from './types.ts'

type TextPart = Extract<MishuPart, { type: 'text' }>
type ReasoningPart = Extract<MishuPart, { type: 'reasoning' }>
type ToolPart = Extract<MishuPart, { type: 'dynamic-tool' }>
type DataChunk = Extract<MishuChunk, { type: `data-${string}` }>

const isData = (chunk: MishuChunk): chunk is DataChunk => chunk.type.startsWith('data-')

function without<T extends object>(value: T, keys: readonly string[]): T {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key))) as T
}

export function emptyMessage(id: string): MishuMessage {
  return { id, role: 'assistant', parts: [] }
}

/**
 * Applies the chunks Mishu emits to a UIMessage without mutating anything it has handed out.
 * The AI SDK builds the message in flight by mutating it. This builder replaces the part that
 * changed and keeps every other part by identity, so a snapshot can share parts with the one before it.
 */
export class MessageBuilder {
  #base: MishuMessage
  #parts: MishuPart[]
  #snapshot: MishuMessage | null = null
  readonly #open = new Map<string, number>()
  readonly #tools = new Map<string, number>()
  readonly #data = new Map<string, number>()
  finishReason: FinishReason | undefined

  constructor(seed: MishuMessage) {
    this.#base = seed
    this.#parts = seed.parts.slice()
    this.#parts.forEach((part, index) => {
      if (part.type === 'dynamic-tool') this.#tools.set(part.toolCallId, index)
      else if (part.type.startsWith('data-') && 'id' in part && typeof part.id === 'string') this.#data.set(`${part.type}:${part.id}`, index)
    })
  }

  get message(): MishuMessage {
    this.#snapshot ??= { ...this.#base, parts: this.#parts.slice() }
    return this.#snapshot
  }

  #put(index: number, part: MishuPart): void {
    this.#parts[index] = part
    this.#snapshot = null
  }

  #add(part: MishuPart): number {
    this.#parts.push(part)
    this.#snapshot = null
    return this.#parts.length - 1
  }

  #metadata(metadata: MishuMetadata | undefined): void {
    if (metadata === undefined) return
    this.#base = { ...this.#base, metadata: { ...this.#base.metadata, ...metadata } }
    this.#snapshot = null
  }

  #tool(toolCallId: string): { index: number; part: ToolPart } {
    const index = this.#tools.get(toolCallId)
    const part = index === undefined ? undefined : this.#parts[index]
    if (index === undefined || part?.type !== 'dynamic-tool') throw new Error(`no tool call ${toolCallId} in message ${this.#base.id}`)
    return { index, part }
  }

  #text(kind: 'text' | 'reasoning', id: string): { index: number; part: TextPart | ReasoningPart } {
    const index = this.#open.get(`${kind}:${id}`)
    const part = index === undefined ? undefined : this.#parts[index]
    if (index === undefined || (part?.type !== 'text' && part?.type !== 'reasoning')) throw new Error(`no open ${kind} part ${id} in message ${this.#base.id}`)
    return { index, part }
  }

  apply(chunk: MishuChunk): void {
    switch (chunk.type) {
      case 'start':
        if (chunk.messageId !== undefined) {
          this.#base = { ...this.#base, id: chunk.messageId }
          this.#snapshot = null
        }
        this.#metadata(chunk.messageMetadata)
        return
      case 'finish':
        if (chunk.finishReason !== undefined) this.finishReason = chunk.finishReason
        this.#metadata(chunk.messageMetadata)
        return
      case 'text-start':
        this.#open.set(`text:${chunk.id}`, this.#add({ type: 'text', text: '', state: 'streaming', ...(chunk.providerMetadata === undefined ? {} : { providerMetadata: chunk.providerMetadata }) }))
        return
      case 'text-delta': {
        const { index, part } = this.#text('text', chunk.id)
        this.#put(index, { ...part, text: (part as TextPart).text + chunk.delta })
        return
      }
      case 'text-end': {
        const { index, part } = this.#text('text', chunk.id)
        this.#put(index, { ...part, state: 'done' })
        this.#open.delete(`text:${chunk.id}`)
        return
      }
      case 'reasoning-start':
        this.#open.set(`reasoning:${chunk.id}`, this.#add({ type: 'reasoning', id: chunk.id, text: '', state: 'streaming' }))
        return
      case 'reasoning-delta': {
        const { index, part } = this.#text('reasoning', chunk.id)
        this.#put(index, { ...part, text: (part as ReasoningPart).text + chunk.delta })
        return
      }
      case 'reasoning-end': {
        const { index, part } = this.#text('reasoning', chunk.id)
        this.#put(index, { ...part, state: 'done' })
        this.#open.delete(`reasoning:${chunk.id}`)
        return
      }
      case 'tool-input-start':
        this.#tools.set(chunk.toolCallId, this.#add({
          type: 'dynamic-tool',
          toolName: chunk.toolName,
          toolCallId: chunk.toolCallId,
          state: 'input-streaming',
          input: undefined,
          ...(chunk.title === undefined ? {} : { title: chunk.title }),
          ...(chunk.toolMetadata === undefined ? {} : { toolMetadata: chunk.toolMetadata }),
        }))
        return
      case 'tool-input-available': {
        const known = this.#tools.get(chunk.toolCallId)
        const existing = known === undefined ? undefined : this.#parts[known]
        const next: ToolPart = {
          ...(existing?.type === 'dynamic-tool' ? without(existing, ['output', 'errorText', 'preliminary']) : {}),
          type: 'dynamic-tool',
          toolName: chunk.toolName,
          toolCallId: chunk.toolCallId,
          state: 'input-available',
          input: chunk.input,
          ...(chunk.title === undefined ? {} : { title: chunk.title }),
          ...(chunk.toolMetadata === undefined ? {} : { toolMetadata: chunk.toolMetadata }),
        } as ToolPart
        if (known === undefined) this.#tools.set(chunk.toolCallId, this.#add(next))
        else this.#put(known, next)
        return
      }
      case 'tool-output-available': {
        const { index, part } = this.#tool(chunk.toolCallId)
        this.#put(index, {
          ...without(part, ['errorText', 'preliminary']),
          state: 'output-available',
          output: chunk.output,
          ...(chunk.preliminary === undefined ? {} : { preliminary: chunk.preliminary }),
          ...(chunk.toolMetadata === undefined ? {} : { toolMetadata: chunk.toolMetadata }),
        } as ToolPart)
        return
      }
      case 'tool-output-error': {
        const { index, part } = this.#tool(chunk.toolCallId)
        this.#put(index, {
          ...without(part, ['output', 'preliminary']),
          state: 'output-error',
          errorText: chunk.errorText,
          ...(chunk.toolMetadata === undefined ? {} : { toolMetadata: chunk.toolMetadata }),
        } as ToolPart)
        return
      }
      case 'tool-output-denied': {
        const { index, part } = this.#tool(chunk.toolCallId)
        this.#put(index, { ...part, state: 'output-denied' } as ToolPart)
        return
      }
      case 'tool-approval-request': {
        const { index, part } = this.#tool(chunk.toolCallId)
        this.#put(index, {
          ...part,
          state: 'approval-requested',
          approval: { id: chunk.approvalId, ...(chunk.approvalDescriptor == null ? {} : { descriptor: chunk.approvalDescriptor }) },
        } as ToolPart)
        return
      }
      case 'tool-approval-response': {
        const index = this.#parts.findIndex((part) => part.type === 'dynamic-tool' && 'approval' in part && part.approval.id === chunk.approvalId)
        const part = this.#parts[index]
        if (part?.type !== 'dynamic-tool') throw new Error(`no tool call with approval ${chunk.approvalId} in message ${this.#base.id}`)
        const approval = 'approval' in part ? part.approval : { id: chunk.approvalId }
        this.#put(index, {
          ...part,
          state: 'approval-responded',
          approval: { ...approval, id: chunk.approvalId, approved: chunk.approved, ...(chunk.reason === undefined ? {} : { reason: chunk.reason }) },
        } as ToolPart)
        return
      }
      case 'steering-message':
        this.#add({ type: 'steering-message', id: chunk.id, parts: chunk.parts })
        return
      default:
        if (isData(chunk) && chunk.transient !== true) this.#applyData(chunk)
    }
  }

  #applyData(chunk: DataChunk): void {
    const key = chunk.id === undefined ? null : `${chunk.type}:${chunk.id}`
    const known = key === null ? undefined : this.#data.get(key)
    if (known !== undefined) {
      this.#put(known, { ...this.#parts[known], data: chunk.data } as MishuPart)
      return
    }
    const index = this.#add({ type: chunk.type, ...(chunk.id === undefined ? {} : { id: chunk.id }), data: chunk.data } as MishuPart)
    if (key !== null) this.#data.set(key, index)
  }
}
