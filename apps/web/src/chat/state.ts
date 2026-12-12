import { Chat } from '@ai-sdk/react'
import type { ChatInit, ChatState, ChatStatus } from 'ai'
import type { MishuMessage, MishuPart } from './types.ts'

function sameFields(a: object, b: object): boolean {
  const left = Object.keys(a)
  if (left.length !== Object.keys(b).length) return false
  const other = b as Record<string, unknown>
  return left.every((key) => Object.is((a as Record<string, unknown>)[key], other[key]))
}

/**
 * The AI SDK builds a reply by mutating one message in place and hands it to replaceMessage on every chunk.
 * React's own state copies every part of it each time, so every row of the message looks new to a memo.
 * This keeps the previous part object whenever the new one has the same fields.
 */
export function shareParts(previous: MishuMessage | undefined, next: MishuMessage): MishuMessage {
  const before = previous?.parts
  let same = before !== undefined && before.length === next.parts.length
  const parts = next.parts.map((part, index): MishuPart => {
    const old = before?.[index]
    if (old !== undefined && sameFields(old, part)) return old
    same = false
    return { ...part }
  })
  if (previous !== undefined && same && previous.id === next.id && previous.role === next.role && previous.metadata === next.metadata) return previous
  return { ...next, parts: same && before !== undefined ? before : parts }
}

function copyParts(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || !('parts' in value) || !Array.isArray(value.parts)) return value
  const message = value as MishuMessage
  return { ...message, parts: message.parts.map((part) => ({ ...part })) }
}

export class MishuChatState implements ChatState<MishuMessage> {
  #messages: MishuMessage[] = []
  #status: ChatStatus = 'ready'
  #error: Error | undefined = undefined
  #queued: MishuMessage[] = []
  readonly #messageCallbacks = new Set<() => void>()
  readonly #statusCallbacks = new Set<() => void>()
  readonly #errorCallbacks = new Set<() => void>()
  readonly #queueCallbacks = new Set<() => void>()

  get status(): ChatStatus { return this.#status }
  set status(next: ChatStatus) {
    this.#status = next
    this.#statusCallbacks.forEach((callback) => { callback() })
  }

  get error(): Error | undefined { return this.#error }
  set error(next: Error | undefined) {
    this.#error = next
    this.#errorCallbacks.forEach((callback) => { callback() })
  }

  get experimental_queuedMessages(): MishuMessage[] { return this.#queued }
  set experimental_queuedMessages(next: MishuMessage[]) {
    this.#queued = next
    this.#queueCallbacks.forEach((callback) => { callback() })
  }

  get messages(): MishuMessage[] { return this.#messages }
  set messages(next: MishuMessage[]) {
    this.#messages = [...next]
    this.#notify()
  }

  pushMessage = (message: MishuMessage): void => {
    this.#messages = this.#messages.concat(copyParts(message) as MishuMessage)
    this.#notify()
  }

  popMessage = (): void => {
    this.#messages = this.#messages.slice(0, -1)
    this.#notify()
  }

  replaceMessage = (index: number, message: MishuMessage): void => {
    const previous = this.#messages[index]
    const next = shareParts(previous, message)
    if (next === previous) return
    this.#messages = [...this.#messages.slice(0, index), next, ...this.#messages.slice(index + 1)]
    this.#notify()
  }

  snapshot = <T>(value: T): T => copyParts(value) as T

  #notify(): void {
    this.#messageCallbacks.forEach((callback) => { callback() })
  }

  onMessages(callback: () => void, throttleMs?: number): () => void {
    const run = throttleMs === undefined || throttleMs <= 0 ? callback : throttled(callback, throttleMs)
    this.#messageCallbacks.add(run)
    return () => { this.#messageCallbacks.delete(run) }
  }

  onStatus(callback: () => void): () => void {
    this.#statusCallbacks.add(callback)
    return () => { this.#statusCallbacks.delete(callback) }
  }

  onError(callback: () => void): () => void {
    this.#errorCallbacks.add(callback)
    return () => { this.#errorCallbacks.delete(callback) }
  }

  onQueue(callback: () => void): () => void {
    this.#queueCallbacks.add(callback)
    return () => { this.#queueCallbacks.delete(callback) }
  }
}

function throttled(callback: () => void, waitMs: number): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending = false
  return () => {
    if (timer !== null) {
      pending = true
      return
    }
    callback()
    timer = setTimeout(() => {
      timer = null
      if (pending) {
        pending = false
        callback()
      }
    }, waitMs)
  }
}

/**
 * @ai-sdk/react's Chat with Mishu's state in place of the React one. useChat({ chat }) subscribes
 * through the four registration methods below, so they point at the Mishu state.
 */
export class MishuChat extends Chat<MishuMessage> {
  readonly store: MishuChatState

  constructor(init: Omit<ChatInit<MishuMessage>, 'messages'>) {
    super(init)
    this.store = new MishuChatState()
    this.state = this.store
  }

  override '~registerMessagesCallback' = (onChange: () => void, throttleWaitMs?: number): (() => void) => this.store.onMessages(onChange, throttleWaitMs)
  override '~registerStatusCallback' = (onChange: () => void): (() => void) => this.store.onStatus(onChange)
  override '~registerErrorCallback' = (onChange: () => void): (() => void) => this.store.onError(onChange)
  override '~registerQueuedMessagesCallback' = (onChange: () => void): (() => void) => this.store.onQueue(onChange)
}
