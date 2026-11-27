import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { readJsonlCuttingTornTail, syncToDisk } from '@mishu/acp-runtime'
import { CommsMessage, IsoTime, SessionId } from '@mishu/protocol'
import type { CommsMessageState, LiveStatus } from '@mishu/protocol'
import { z } from 'zod'

export const COMPACT_ABOVE_LINES = 5000
export const KEEP_SETTLED = 500

const LogRecord = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('sent'),
    id: z.string().min(1),
    from: SessionId,
    to: SessionId,
    kind: CommsMessage.shape.kind,
    origin: CommsMessage.shape.origin,
    text: z.string(),
    createdAt: IsoTime,
    key: z.string().min(1).optional(),
  }),
  z.object({ op: z.literal('delivered'), id: z.string().min(1), at: IsoTime }),
  z.object({ op: z.literal('hold'), to: SessionId, at: IsoTime }),
  z.object({ op: z.literal('resume'), to: SessionId, at: IsoTime }),
  z.object({ op: z.literal('failed'), id: z.string().min(1), at: IsoTime, reason: z.string() }),
])
type LogRecord = z.infer<typeof LogRecord>

export interface NewMessage {
  readonly from: SessionId
  readonly to: SessionId
  readonly kind: CommsMessage['kind']
  readonly origin?: CommsMessage['origin']
  readonly text: string
  readonly key?: string
}

interface Stored {
  message: CommsMessage
  readonly key: string | undefined
}

export interface QueueOptions {
  readonly clock: () => string
  readonly onProblem: (message: string) => void
}

function waitingState(receiver: LiveStatus | undefined, held: boolean): CommsMessageState {
  if (held) return 'held'
  return receiver === 'needs-permission' ? 'blocked' : 'queued'
}

function isWaiting(message: CommsMessage): boolean {
  return message.state === 'queued' || message.state === 'blocked' || message.state === 'held'
}

function recordsOf({ message, key }: Stored): LogRecord[] {
  const { id, from, to, kind, origin, text, createdAt } = message
  const sent: LogRecord = { op: 'sent', id, from, to, kind, ...(origin === undefined ? {} : { origin }), text, createdAt, ...(key === undefined ? {} : { key }) }
  if (message.state === 'delivered') return [sent, { op: 'delivered', id, at: message.deliveredAt ?? createdAt }]
  if (message.state === 'failed') return [sent, { op: 'failed', id, at: createdAt, reason: message.reason ?? '' }]
  return [sent]
}

function parseLine(line: string): unknown {
  try {
    return JSON.parse(line)
  } catch {
    return undefined
  }
}

const lineOf = (record: LogRecord): string => `${JSON.stringify(record)}\n`

export class MessageQueue {
  readonly #path: string
  readonly #clock: () => string
  readonly #onProblem: (message: string) => void
  readonly #messages = new Map<string, Stored>()
  readonly #keys = new Set<string>()
  readonly #claimed = new Set<string>()
  readonly #held = new Set<string>()
  readonly #readyListeners = new Set<(to: string) => void>()
  #lines = 0
  #writes: Promise<void> = Promise.resolve()
  #dirSynced = false

  private constructor(path: string, options: QueueOptions) {
    this.#path = path
    this.#clock = options.clock
    this.#onProblem = options.onProblem
  }

  static async open(path: string, options: QueueOptions): Promise<MessageQueue> {
    const queue = new MessageQueue(path, options)
    await mkdir(dirname(path), { recursive: true })
    for (const [index, line] of (await readJsonlCuttingTornTail(path)).split('\n').entries()) {
      if (line === '') continue
      queue.#lines += 1
      const record = LogRecord.safeParse(parseLine(line))
      if (record.success) queue.#apply(record.data)
      else options.onProblem(`skipped ${path}:${String(index + 1)}: ${record.error.issues[0]?.message ?? 'not a comms record'}`)
    }
    for (const to of queue.#held) queue.refresh(to, undefined)
    return queue
  }

  async compact(pinned: (key: string) => boolean): Promise<void> {
    if (this.#lines <= COMPACT_ABOVE_LINES) return
    const settled = [...this.#messages.values()].filter((stored) => !isWaiting(stored.message))
    for (const stored of settled.slice(0, -KEEP_SETTLED)) {
      if (stored.key !== undefined && pinned(stored.key)) continue
      this.#messages.delete(stored.message.id)
      if (stored.key !== undefined) this.#keys.delete(stored.key)
    }
    const at = this.#clock()
    const records = [...this.#messages.values()].flatMap(recordsOf).concat([...this.#held].map((to): LogRecord => ({ op: 'hold', to: SessionId.parse(to), at })))
    await writeFile(`${this.#path}.tmp`, records.map(lineOf).join(''))
    await syncToDisk(`${this.#path}.tmp`)
    await rename(`${this.#path}.tmp`, this.#path)
    await this.#syncDir()
    this.#lines = records.length
  }

  async enqueue(message: NewMessage, receiver: LiveStatus | undefined): Promise<CommsMessage | undefined> {
    const { key, ...fields } = message
    if (key !== undefined) {
      if (this.#keys.has(key)) return undefined
      this.#keys.add(key)
    }
    const id = randomUUID()
    const createdAt = this.#clock()
    try {
      await this.#append({ op: 'sent', id, ...fields, createdAt, ...(key === undefined ? {} : { key }) })
    } catch (error) {
      if (key !== undefined) this.#keys.delete(key)
      throw error
    }
    const created: CommsMessage = { id, ...fields, state: waitingState(receiver, this.#held.has(message.to)), createdAt }
    this.#messages.set(id, { message: created, key })
    this.#ready(message.to)
    return created
  }

  list(session?: string): CommsMessage[] {
    return [...this.#messages.values()].map((stored) => stored.message).filter((m) => session === undefined || m.from === session || m.to === session)
  }

  waiting(): CommsMessage[] {
    return this.list().filter(isWaiting)
  }

  oldestWaiting(to: string): CommsMessage | undefined {
    return this.waiting().find((m) => m.to === to)
  }

  refresh(to: string, receiver: LiveStatus | undefined): void {
    for (const stored of this.#messages.values()) {
      if (stored.message.to === to && isWaiting(stored.message)) stored.message = { ...stored.message, state: waitingState(receiver, this.#held.has(to)) }
    }
  }

  hold(to: string, receiver: LiveStatus | undefined): void {
    if (this.#held.has(to)) return
    this.#held.add(to)
    void this.#append({ op: 'hold', to: SessionId.parse(to), at: this.#clock() })
    this.refresh(to, receiver)
  }

  resume(to: string, receiver: LiveStatus | undefined): void {
    if (!this.#held.delete(to)) return
    void this.#append({ op: 'resume', to: SessionId.parse(to), at: this.#clock() })
    this.refresh(to, receiver)
  }

  isHeld(to: string): boolean {
    return this.#held.has(to)
  }

  markDelivered(id: string, at = this.#clock()): void {
    if (this.#settle(id, { state: 'delivered', deliveredAt: at })) void this.#append({ op: 'delivered', id, at })
  }

  markFailedDurably(id: string, reason: string): Promise<void> {
    if (this.#settle(id, { state: 'failed', reason })) void this.#append({ op: 'failed', id, at: this.#clock(), reason })
    return this.#writes
  }

  drained(): Promise<void> {
    return this.#writes
  }

  claim(to: string): boolean {
    if (this.#claimed.has(to)) return false
    this.#claimed.add(to)
    return true
  }

  isClaimed(to: string): boolean {
    return this.#claimed.has(to)
  }

  release(to: string): void {
    this.#claimed.delete(to)
    this.#ready(to)
  }

  onReady(listener: (to: string) => void): () => void {
    this.#readyListeners.add(listener)
    return () => {
      this.#readyListeners.delete(listener)
    }
  }

  #ready(to: string): void {
    for (const listener of this.#readyListeners) listener(to)
  }

  async #makeDurable(): Promise<void> {
    await syncToDisk(this.#path)
    if (!this.#dirSynced) await this.#syncDir()
  }

  async #syncDir(): Promise<void> {
    await syncToDisk(dirname(this.#path))
    this.#dirSynced = true
  }

  #settle(id: string, change: Pick<CommsMessage, 'state' | 'deliveredAt' | 'reason'>): boolean {
    const stored = this.#messages.get(id)
    if (!stored || !isWaiting(stored.message)) return false
    stored.message = { ...stored.message, ...change }
    return true
  }

  #apply(record: LogRecord): void {
    if (record.op === 'hold') {
      this.#held.add(record.to)
      return
    }
    if (record.op === 'resume') {
      this.#held.delete(record.to)
      return
    }
    if (record.op === 'sent') {
      if (this.#messages.has(record.id)) return
      const { id, from, to, kind, origin, text, createdAt, key } = record
      this.#messages.set(id, { message: { id, from, to, kind, ...(origin === undefined ? {} : { origin }), text, createdAt, state: 'queued' }, key })
      if (key !== undefined) this.#keys.add(key)
      return
    }
    this.#settle(record.id, record.op === 'delivered' ? { state: 'delivered', deliveredAt: record.at } : { state: 'failed', reason: record.reason })
  }

  #append(record: LogRecord): Promise<void> {
    const written = this.#writes.then(async () => {
      await appendFile(this.#path, lineOf(record))
      if (record.op !== 'delivered') await this.#makeDurable()
    })
    this.#writes = written.catch((error: unknown) => {
      this.#onProblem(`could not write ${this.#path}: ${error instanceof Error ? error.message : String(error)}`)
    })
    this.#lines += 1
    return written
  }
}
