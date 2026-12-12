import type { ChatTransport } from 'ai'
import type { MishuChunk, MishuMessage } from './types.ts'

/**
 * The chunks of one turn. A reader gets every chunk since the turn began, then the live ones,
 * so a Chat that attaches halfway through a turn (a reload, a turn another browser started) rebuilds the whole reply.
 */
export class TurnChannel {
  readonly #chunks: MishuChunk[]
  readonly #readers = new Set<ReadableStreamDefaultController<MishuChunk>>()
  #closed = false
  claimed = false
  requested = false

  constructor(initial: readonly MishuChunk[] = []) {
    this.#chunks = [...initial]
  }

  get closed(): boolean {
    return this.#closed
  }

  get size(): number {
    return this.#chunks.length
  }

  push(chunk: MishuChunk): void {
    if (this.#closed) return
    this.#chunks.push(chunk)
    for (const reader of this.#readers) reader.enqueue(chunk)
  }

  close(): void {
    if (this.#closed) return
    this.#closed = true
    for (const reader of this.#readers) reader.close()
    this.#readers.clear()
  }

  stream(): ReadableStream<MishuChunk> {
    this.claimed = true
    let controller: ReadableStreamDefaultController<MishuChunk> | null = null
    return new ReadableStream<MishuChunk>({
      start: (started) => {
        controller = started
        for (const chunk of this.#chunks) started.enqueue(chunk)
        if (this.#closed) started.close()
        else this.#readers.add(started)
      },
      cancel: () => {
        if (controller !== null) this.#readers.delete(controller)
      },
    })
  }
}

export class RegenerateUnsupportedError extends Error {
  constructor() {
    super('Mishu retries a message by branching the session, not by regenerating it in place')
    this.name = 'RegenerateUnsupportedError'
  }
}

export interface TransportHost {
  expectTurn(): TurnChannel
  abandonTurn(channel: TurnChannel): void
  unclaimedTurn(): TurnChannel | null
  post(message: MishuMessage): Promise<void>
}

/**
 * Sends a prompt through Mishu's own route and answers with the chunks of the turn it starts.
 * The events come from the session's event stream, which the session's SessionChat already reads.
 */
export class MishuChatTransport implements ChatTransport<MishuMessage> {
  readonly resumeStreamIsReplay = true
  readonly #host: TransportHost

  constructor(host: TransportHost) {
    this.#host = host
  }

  sendMessages: ChatTransport<MishuMessage>['sendMessages'] = async ({ trigger, messages }) => {
    if (trigger === 'regenerate-message') throw new RegenerateUnsupportedError()
    const message = messages.at(-1)
    if (message?.role !== 'user') throw new Error('a prompt needs a user message to send')
    const channel = this.#host.expectTurn()
    try {
      await this.#host.post(message)
    } catch (error) {
      this.#host.abandonTurn(channel)
      throw error
    }
    return channel.stream()
  }

  reconnectToStream: ChatTransport<MishuMessage>['reconnectToStream'] = () => {
    const channel = this.#host.unclaimedTurn()
    return Promise.resolve(channel === null ? null : channel.stream())
  }
}
