import type { TranscriptEvent } from '@mishu/protocol'
import { emptyMessage, MessageBuilder } from './builder.ts'
import { EventTranslator } from './translate.ts'
import type { Emission, TranslatorOptions } from './translate.ts'
import type { MishuChunk, MishuMessage } from './types.ts'

export interface Replayed {
  readonly messages: MishuMessage[]
  readonly translator: EventTranslator
  readonly inflight: readonly MishuChunk[] | null
  readonly running: MishuMessage | null
  readonly ambient: MessageBuilder | null
}

/**
 * Folds emissions into finished messages. It builds messages with MessageBuilder instead of the AI SDK's
 * readUIMessageStream, which structured-clones the whole message on every chunk.
 * A message whose turn is still running is not built: its chunks are kept so the Chat can replay them as a live stream.
 */
export class BatchSink {
  readonly messages: MishuMessage[] = []
  readonly #index = new Map<string, number>()
  #ambient: MessageBuilder | null = null
  #turn: MishuChunk[] | null = null

  apply(emissions: readonly Emission[]): void {
    for (const emission of emissions) this.#one(emission)
  }

  #push(message: MishuMessage): void {
    this.#index.set(message.id, this.messages.length)
    this.messages.push(message)
  }

  #replace(message: MishuMessage): void {
    const at = this.#index.get(message.id)
    if (at !== undefined) this.messages[at] = message
  }

  #one(emission: Emission): void {
    switch (emission.kind) {
      case 'user':
        this.#push(emission.message)
        return
      case 'chunk':
        if (emission.turn) this.#turnChunk(emission.chunk)
        else this.#ambientChunk(emission.chunk)
        return
      case 'patch': {
        const at = this.#index.get(emission.messageId)
        const target = at === undefined ? undefined : this.messages[at]
        if (target === undefined) return
        const builder = new MessageBuilder(target)
        for (const chunk of emission.chunks) builder.apply(chunk)
        this.messages[at ?? 0] = builder.message
        return
      }
      case 'snapshot': {
        const at = this.#index.get(emission.userId)
        const target = at === undefined ? undefined : this.messages[at]
        if (target?.role === 'user') this.messages[at ?? 0] = { ...target, metadata: { ...target.metadata, snapshot: emission.snapshot } }
        return
      }
      case 'end':
        return
    }
  }

  #turnChunk(chunk: MishuChunk): void {
    if (chunk.type === 'start') {
      this.#turn = [chunk]
      return
    }
    this.#turn?.push(chunk)
    if (chunk.type === 'finish' && this.#turn !== null) {
      const builder = new MessageBuilder(emptyMessage(''))
      for (const held of this.#turn) builder.apply(held)
      this.#push(builder.message)
      this.#turn = null
    }
  }

  #ambientChunk(chunk: MishuChunk): void {
    if (chunk.type === 'start') {
      this.#ambient = new MessageBuilder(emptyMessage(chunk.messageId ?? ''))
      this.#ambient.apply(chunk)
      this.#push(this.#ambient.message)
      return
    }
    const builder = this.#ambient
    if (builder === null) return
    builder.apply(chunk)
    this.#replace(builder.message)
    if (chunk.type === 'finish') this.#ambient = null
  }

  get inflight(): readonly MishuChunk[] | null {
    return this.#turn
  }

  get ambient(): MessageBuilder | null {
    return this.#ambient
  }
}

/**
 * Builds every message of a stored log in one pass and hands back the translator, so live events can continue from it.
 * `running` is the reply of a turn that has not ended yet, built from `inflight`; `messages` leaves it out.
 */
export function replay(events: readonly TranscriptEvent[], options: TranslatorOptions, translator: EventTranslator = new EventTranslator(options)): Replayed {
  const sink = new BatchSink()
  for (const event of events) sink.apply(translator.push(event))
  const held = sink.inflight
  let running: MishuMessage | null = null
  if (held !== null) {
    const builder = new MessageBuilder(emptyMessage(''))
    for (const chunk of held) builder.apply(chunk)
    running = builder.message
  }
  return { messages: sink.messages, translator, inflight: held, running, ambient: sink.ambient }
}
