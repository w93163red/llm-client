import { generateId } from 'ai'
import type { ChatStatus, FileUIPart } from 'ai'
import type { PermissionOptionKind, PromptDelivery, TranscriptEvent } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { releaseWhileHidden } from '../api/tab-visibility.ts'
import { NO_ATTACHMENTS } from '../attachments/prompt.ts'
import type { PromptAttachments } from '../attachments/prompt.ts'
import { emptyMessage, MessageBuilder } from './builder.ts'
import { replay } from './replay.ts'
import type { Replayed } from './replay.ts'
import { MishuChat } from './state.ts'
import { EventTranslator } from './translate.ts'
import type { Emission, EventMeta } from './translate.ts'
import { MishuChatTransport, TurnChannel } from './transport.ts'
import type { MishuChunk, MishuMessage, MishuPart, SessionMeta } from './types.ts'

interface Draft {
  readonly text: string
  readonly attachments: PromptAttachments
  readonly settle: PromiseWithResolvers<undefined>
}

const never = () => undefined

/** What a screen reads: the Chat and the translator's state, always from the same moment. */
export interface SessionSnapshot extends SessionMeta {
  readonly messages: MishuMessage[]
  readonly status: ChatStatus
  readonly error: Error | undefined
}

export type ChatApi = Pick<Api, 'openEvents' | 'attachmentUrl' | 'prompt' | 'cancel' | 'answerPermission' | 'editQueued' | 'removeQueued' | 'resumeQueue'>

export class SessionChat {
  readonly sessionId: string
  readonly chat: MishuChat
  readonly #api: ChatApi
  #translator: EventTranslator
  #synced = false
  #syncs = 0
  #current: SessionSnapshot
  #translatorMeta: EventMeta
  readonly #listeners = new Set<() => void>()
  readonly #barriers = new Map<string, () => void>()
  readonly #unsubscribe: (() => void)[]
  #tasks = 0
  #barrierCount = 0
  #unread = false
  #channel: TurnChannel | null = null
  #consumer: Promise<void> | null = null
  #ambient: MessageBuilder | null = null
  #work: Promise<unknown> = Promise.resolve()
  readonly #outbox = new Map<string, Draft>()
  #pending: string | null = null
  #epoch = ''
  #close: (() => void) | null = null
  #replaying = true
  #held: TranscriptEvent[] = []
  #retained = 0
  #unwatch: (() => void) | null = null

  constructor(api: ChatApi, sessionId: string) {
    this.#api = api
    this.sessionId = sessionId
    this.#translator = new EventTranslator({ attachmentUrl: (id) => api.attachmentUrl(id) })
    this.#translatorMeta = this.#translator.meta
    const transport = new MishuChatTransport({
      expectTurn: () => this.#expectTurn(),
      abandonTurn: (channel) => { this.#abandonTurn(channel) },
      unclaimedTurn: () => (this.#channel !== null && !this.#channel.claimed ? this.#channel : null),
      post: (message) => this.#post(message),
    })
    this.chat = new MishuChat({ id: sessionId, transport, onData: (part) => { this.#reached(part) } })
    const publish = () => { this.#publish() }
    this.#unsubscribe = [this.chat.store.onMessages(publish), this.chat.store.onStatus(publish), this.chat.store.onError(publish)]
    this.#current = this.#read()
  }

  get retained(): number {
    return this.#retained
  }

  getSnapshot = (): SessionSnapshot => this.#current

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  #read(): SessionSnapshot {
    const { messages, status, error } = this.chat.store
    return { ...this.#translator.meta, synced: this.#synced, syncs: this.#syncs, messages, status, error }
  }

  /**
   * One snapshot per drained burst of events: the Chat takes a turn's chunks through a stream, so the translator's
   * state is ahead of it until the queue is empty and `#drain` has seen the last chunk land.
   */
  #publish(): void {
    if (this.#tasks > 0) return
    const next = this.#translator.meta
    const { messages, status, error } = this.chat.store
    const held = this.#current
    if (next === this.#translatorMeta && held.synced === this.#synced && held.syncs === this.#syncs && held.messages === messages && held.status === status && held.error === error) return
    this.#translatorMeta = next
    this.#current = this.#read()
    this.#listeners.forEach((listener) => { listener() })
  }

  retain(): void {
    this.#retained += 1
    if (this.#retained !== 1) return
    this.#connect()
    const hide = () => { this.#leaveStream() }
    const show = (event: PageTransitionEvent) => { if (event.persisted) this.#connect() }
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', show)
    const stopWatching = releaseWhileHidden(hide, () => { this.#connect() })
    this.#unwatch = () => {
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', show)
      stopWatching()
    }
  }

  release(): void {
    this.#retained = Math.max(0, this.#retained - 1)
    if (this.#retained !== 0) return
    this.#unwatch?.()
    this.#unwatch = null
    this.#close?.()
    this.#close = null
    this.#held = []
  }

  dispose(): void {
    this.#retained = 0
    this.#unwatch?.()
    this.#unwatch = null
    this.#close?.()
    this.#close = null
    this.#channel?.close()
    this.#unsubscribe.forEach((stop) => { stop() })
    this.#listeners.clear()
    void this.chat.dispose()
  }

  #connect(): void {
    if (this.#close !== null) return
    this.#replaying = true
    const seen = this.#translator.meta.lastSeq
    this.#close = this.#api.openEvents(
      this.sessionId,
      {
        onEvent: (event) => {
          if (this.#replaying) this.#held.push(event)
          else this.#enqueue(() => this.#live(event))
        },
        onCursor: (cursor) => { this.#epoch = cursor.slice(0, cursor.lastIndexOf('.')) },
        onReset: () => {
          this.#held = []
          this.#replaying = true
          this.#epoch = ''
          this.#enqueue(() => { this.#reset() })
        },
        onSynced: () => {
          const held = this.#held.splice(0)
          this.#replaying = false
          this.#enqueue(async () => {
            await this.#integrate(held)
            this.#synced = true
            this.#syncs += 1
          })
        },
        onProblem: (message) => { this.#enqueue(() => this.#apply(this.#translator.problem(message))) },
      },
      seen >= 0 && this.#epoch !== '' ? `${this.#epoch}.${String(seen)}` : undefined,
    )
  }

  #leaveStream(): void {
    const held = this.#held.splice(0)
    if (held.length > 0) this.#enqueue(() => this.#integrate(held))
    this.#close?.()
    this.#close = null
  }

  #enqueue(task: () => unknown): void {
    this.#tasks += 1
    this.#work = this.#work.then(async () => {
      await task()
      await this.#drain()
    }).catch((error: unknown) => {
      console.error('the session chat failed to apply an event', error)
    }).finally(() => {
      this.#tasks -= 1
      this.#publish()
    })
  }

  async #drain(): Promise<void> {
    const channel = this.#channel
    if (channel === null || !this.#unread || !(channel.claimed || channel.requested)) return
    this.#unread = false
    if (channel.closed) {
      await this.#consumer
      return
    }
    this.#barrierCount += 1
    const id = `barrier-${String(this.#barrierCount)}`
    const reached = new Promise<void>((resolve) => { this.#barriers.set(id, resolve) })
    channel.push({ type: 'data-barrier', data: { id }, transient: true })
    await Promise.race([reached, this.#consumer])
    this.#barriers.delete(id)
  }

  #reached(part: MishuPart): void {
    if (part.type === 'data-barrier') this.#barriers.get(part.data.id)?.()
  }

  #reset(): void {
    this.#channel?.close()
    this.#channel = null
    this.#consumer = null
    this.#ambient = null
    this.#pending = null
    this.#synced = false
    this.#unread = false
    this.#translator = new EventTranslator({ attachmentUrl: (id) => this.#api.attachmentUrl(id) })
    this.chat.store.messages = []
  }

  async #integrate(events: readonly TranscriptEvent[]): Promise<void> {
    if (events.length === 0) return
    if (this.#translator.meta.lastSeq < 0 && this.chat.messages.length === 0) {
      this.#adopt(replay(events, { attachmentUrl: (id) => this.#api.attachmentUrl(id) }, this.#translator))
      return
    }
    for (const event of events) await this.#live(event)
  }

  #adopt(replayed: Replayed): void {
    this.#translator = replayed.translator
    this.#ambient = replayed.ambient
    this.chat.store.messages = replayed.running === null ? replayed.messages : [...replayed.messages, replayed.running]
    if (replayed.inflight !== null) {
      const channel = new TurnChannel(replayed.inflight)
      this.#channel = channel
      this.#unread = true
      this.#attach(channel)
    }
  }

  async #live(event: TranscriptEvent): Promise<void> {
    await this.#apply(this.#translator.push(event))
  }

  async #apply(emissions: readonly Emission[]): Promise<void> {
    for (const emission of emissions) {
      switch (emission.kind) {
        case 'user':
          await this.#settled()
          this.#userMessage(emission.message)
          break
        case 'chunk':
          if (emission.turn) this.#turnChunk(emission.chunk)
          else {
            await this.#settled()
            this.#ambientChunk(emission.chunk)
          }
          break
        case 'patch':
          if (!this.#translator.running) await this.#settled()
          this.#patch(emission.messageId, emission.chunks)
          break
        case 'snapshot':
          this.#snapshot(emission.userId, emission.snapshot)
          break
        case 'end':
          this.#channel?.close()
          break
      }
    }
  }

  async #settled(): Promise<void> {
    if (this.#channel?.closed === true && this.#consumer !== null) await this.#consumer
  }

  #turnChunk(chunk: MishuChunk): void {
    let channel = this.#channel
    if (channel === null || channel.closed) {
      channel = new TurnChannel()
      this.#channel = channel
    }
    channel.push(chunk)
    this.#unread = true
    if (!channel.claimed && !channel.requested) this.#attach(channel)
  }

  #attach(channel: TurnChannel): void {
    channel.requested = true
    const consumer = this.chat.resumeStream().catch(never).finally(() => {
      if (this.#consumer === consumer) this.#consumer = null
    })
    this.#consumer = consumer
  }

  #indexOf(id: string): number {
    return this.chat.messages.findLastIndex((message) => message.id === id)
  }

  #userMessage(message: MishuMessage): void {
    const at = this.#indexOf(message.id)
    if (at >= 0) {
      this.chat.store.replaceMessage(at, message)
      if (this.#pending === message.id) this.#pending = null
      return
    }
    const pending = this.#pending === null ? -1 : this.#indexOf(this.#pending)
    const sent = pending < 0 ? undefined : this.chat.messages[pending]
    if (sent !== undefined && textOfParts(sent) === textOfParts(message)) {
      this.chat.store.replaceMessage(pending, message)
      this.#pending = null
      return
    }
    this.chat.store.pushMessage(message)
  }

  #ambientChunk(chunk: MishuChunk): void {
    if (chunk.type === 'start') {
      const builder = new MessageBuilder(emptyMessage(chunk.messageId ?? ''))
      builder.apply(chunk)
      this.#ambient = builder
      this.chat.store.pushMessage(builder.message)
      return
    }
    const builder = this.#ambient
    if (builder === null) return
    const before = builder.message.id
    builder.apply(chunk)
    const at = this.#indexOf(before)
    if (at >= 0) this.chat.store.replaceMessage(at, builder.message)
    if (chunk.type === 'finish') this.#ambient = null
  }

  #patch(messageId: string, chunks: readonly MishuChunk[]): void {
    const at = this.#indexOf(messageId)
    const target = this.chat.messages[at]
    if (target === undefined) return
    const builder = new MessageBuilder(target)
    for (const chunk of chunks) builder.apply(chunk)
    this.chat.store.replaceMessage(at, builder.message)
  }

  #snapshot(userId: string, snapshot: boolean): void {
    const at = this.#indexOf(userId)
    const target = this.chat.messages[at]
    if (target?.role === 'user') this.chat.store.replaceMessage(at, { ...target, metadata: { ...target.metadata, snapshot } })
  }

  #expectTurn(): TurnChannel {
    const open = this.#channel !== null && !this.#channel.closed ? this.#channel : null
    const channel = open ?? new TurnChannel()
    channel.claimed = true
    this.#channel = channel
    return channel
  }

  #abandonTurn(channel: TurnChannel): void {
    if (channel === this.#channel && channel.size === 0) channel.close()
    if (this.#pending !== null) {
      const at = this.#indexOf(this.#pending)
      if (at >= 0) this.chat.store.messages = this.chat.messages.filter((_, index) => index !== at)
      this.#pending = null
    }
  }

  async #post(message: MishuMessage): Promise<void> {
    const draft = this.#outbox.get(message.id)
    this.#outbox.delete(message.id)
    if (draft === undefined) throw new Error(`no prompt was prepared for message ${message.id}`)
    try {
      await this.#api.prompt(this.sessionId, draft.text, draft.attachments, 'now', message.id)
      draft.settle.resolve(undefined)
    } catch (error) {
      draft.settle.reject(error)
      throw error
    }
  }

  get #idle(): boolean {
    const { run, permissions } = this.#translator.meta
    return run.state === 'idle' && permissions.length === 0 && (this.#channel === null || this.#channel.closed)
  }

  async send(text: string, attachments: PromptAttachments = NO_ATTACHMENTS, deliver: PromptDelivery = 'now'): Promise<void> {
    if (deliver !== 'now' || !this.#idle) {
      await this.#api.prompt(this.sessionId, text, attachments, deliver)
      return
    }
    const id = generateId()
    const settled = Promise.withResolvers<undefined>()
    this.#outbox.set(id, { text, attachments, settle: settled })
    this.#pending = id
    const turn = this.chat.sendMessage({
      id,
      parts: [...attachments.images.map((imageId): FileUIPart => ({ type: 'file', mediaType: 'image/*', url: this.#api.attachmentUrl(imageId) })), ...attachments.files.map((file): FileUIPart => ({ type: 'file', mediaType: 'application/pdf', url: this.#api.attachmentUrl(file.id), filename: file.name })), { type: 'text', text }],
      metadata: { at: new Date().toISOString(), ...(attachments.mentions.length === 0 ? {} : { mentions: attachments.mentions }) },
    }).catch(never)
    this.#consumer = turn
    try {
      await settled.promise
    } catch (error) {
      await turn
      this.chat.clearError()
      throw error
    }
  }

  stop(): Promise<void> {
    return this.#api.cancel(this.sessionId)
  }

  answerPermission(requestId: string, kind: PermissionOptionKind): Promise<void> {
    return this.#api.answerPermission(this.sessionId, { requestId, kind })
  }

  editQueued(messageId: string, text: string): Promise<void> {
    return this.#api.editQueued(this.sessionId, messageId, text)
  }

  removeQueued(messageId: string): Promise<void> {
    return this.#api.removeQueued(this.sessionId, messageId)
  }

  resumeQueue(): Promise<void> {
    return this.#api.resumeQueue(this.sessionId)
  }
}

function textOfParts(message: MishuMessage): string {
  return message.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
}
