import { generateId } from 'ai'
import type { FileUIPart } from 'ai'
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
import type { MishuChunk, MishuMessage, SessionMeta } from './types.ts'

interface Draft {
  readonly text: string
  readonly attachments: PromptAttachments
  readonly settle: PromiseWithResolvers<undefined>
}

const never = () => undefined

export type ChatApi = Pick<Api, 'openEvents' | 'attachmentUrl' | 'prompt' | 'cancel' | 'answerPermission' | 'editQueued' | 'removeQueued' | 'resumeQueue'>

export class SessionChat {
  readonly sessionId: string
  readonly chat: MishuChat
  readonly #api: ChatApi
  #translator: EventTranslator
  #synced = false
  #syncs = 0
  #meta: SessionMeta
  #translatorMeta: EventMeta
  readonly #listeners = new Set<() => void>()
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
    this.#meta = { ...this.#translator.meta, synced: false, syncs: 0 }
    const transport = new MishuChatTransport({
      expectTurn: () => this.#expectTurn(),
      abandonTurn: (channel) => { this.#abandonTurn(channel) },
      unclaimedTurn: () => (this.#channel !== null && !this.#channel.claimed ? this.#channel : null),
      post: (message) => this.#post(message),
    })
    this.chat = new MishuChat({ id: sessionId, transport })
  }

  get retained(): number {
    return this.#retained
  }

  getMeta = (): SessionMeta => this.#meta

  subscribeMeta = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  #publish(): void {
    const next = this.#translator.meta
    if (next === this.#translatorMeta && this.#meta.synced === this.#synced && this.#meta.syncs === this.#syncs) return
    this.#translatorMeta = next
    this.#meta = { ...next, synced: this.#synced, syncs: this.#syncs }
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
        onReset: () => { this.#enqueue(() => { this.#reset() }) },
        onSynced: () => {
          const held = this.#held.splice(0)
          this.#replaying = false
          this.#enqueue(async () => {
            await this.#integrate(held)
            this.#synced = true
            this.#syncs += 1
            this.#publish()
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
    this.#work = this.#work.then(task).catch((error: unknown) => {
      console.error('the session chat failed to apply an event', error)
    })
  }

  #reset(): void {
    this.#channel?.close()
    this.#channel = null
    this.#consumer = null
    this.#ambient = null
    this.#pending = null
    this.#held = []
    this.#replaying = true
    this.#epoch = ''
    this.#synced = false
    this.#translator = new EventTranslator({ attachmentUrl: (id) => this.#api.attachmentUrl(id) })
    this.chat.store.messages = []
    this.#publish()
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
      this.#attach(channel)
    }
    this.#publish()
  }

  async #live(event: TranscriptEvent): Promise<void> {
    await this.#apply(this.#translator.push(event))
    this.#publish()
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

  /**
   * Sends a prompt. An idle session takes it as a Chat message, so the reply streams into that Chat's state.
   * A running session keeps Mishu's own routes: the server steers the message into the turn or queues it,
   * and the log brings the result back.
   */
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
