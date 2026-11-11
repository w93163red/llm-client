import { appendFile, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { IsoTime, Session, TranscriptEvent } from '@mishu/protocol'
import type { EventDraft } from '@mishu/protocol'
import { z } from 'zod'

const SAFE_ID = /^[A-Za-z0-9_-]+$/

export interface StoreOptions {
  readonly dir: string
  readonly onProblem?: (message: string) => void
}

type Listener = (events: readonly TranscriptEvent[]) => void
type Observer = (id: string, events: readonly TranscriptEvent[]) => void

interface Entry {
  session: Session
  events: TranscriptEvent[]
  readonly listeners: Set<Listener>
}

const StoredFields = z.object({
  started: z.boolean().optional(),
  firstMessageSent: z.boolean().optional(),
  unseen: z.boolean().optional(),
  seenAt: IsoTime.optional(),
  finishedAt: IsoTime.optional(),
})

export function parseStoredSession(raw: unknown): Session {
  const stored = StoredFields.parse(raw)
  const unseenByTimes = stored.finishedAt !== undefined && (stored.seenAt === undefined || stored.finishedAt > stored.seenAt)
  return Session.parse({
    ...z.record(z.string(), z.unknown()).parse(raw),
    started: stored.started ?? stored.firstMessageSent,
    unseen: stored.unseen ?? unseenByTimes,
  })
}

function parseEvents(text: string, path: string): TranscriptEvent[] {
  const lines = text.split('\n')
  const events: TranscriptEvent[] = []
  for (const [index, line] of lines.entries()) {
    if (line === '') continue
    let json: unknown
    try {
      json = JSON.parse(line)
    } catch {
      if (index === lines.length - 1) break
      throw new Error(`${path}:${String(index + 1)} is not valid JSON`)
    }
    const parsed = TranscriptEvent.safeParse(json)
    if (!parsed.success) throw new Error(`${path}:${String(index + 1)}: ${parsed.error.issues[0]?.message ?? 'invalid event'}`)
    events.push(parsed.data)
  }
  return events
}

export class SessionStore {
  readonly #dir: string
  readonly #entries = new Map<string, Entry>()
  readonly #onProblem: (message: string) => void
  readonly #observers = new Set<Observer>()
  #queue: Promise<void> = Promise.resolve()

  private constructor(dir: string, onProblem: (message: string) => void) {
    this.#dir = dir
    this.#onProblem = onProblem
  }

  static async open({ dir, onProblem = (message) => { console.error(message) } }: StoreOptions): Promise<SessionStore> {
    const store = new SessionStore(join(dir, 'sessions'), onProblem)
    await mkdir(store.#dir, { recursive: true })
    for (const name of await readdir(store.#dir)) {
      if (!name.endsWith('.json')) continue
      const path = join(store.#dir, name)
      try {
        const session = parseStoredSession(JSON.parse(await readFile(path, 'utf8')))
        let events: TranscriptEvent[] = []
        try {
          events = parseEvents(await readFile(store.#eventsPath(session.id), 'utf8'), store.#eventsPath(session.id))
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
        }
        store.#entries.set(session.id, { session, events, listeners: new Set() })
      } catch (error) {
        onProblem(`skipped ${path}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return store
  }

  list(): Session[] {
    return [...this.#entries.values()].map((entry) => entry.session)
  }

  get(id: string): Session | undefined {
    return this.#entries.get(id)?.session
  }

  save(session: Session): void {
    if (!SAFE_ID.test(session.id)) throw new Error(`session id "${session.id}" is not usable as a file name`)
    const entry = this.#entries.get(session.id)
    if (entry) entry.session = session
    else this.#entries.set(session.id, { session, events: [], listeners: new Set() })
    const path = join(this.#dir, `${session.id}.json`)
    this.#enqueue(async () => {
      await writeFile(`${path}.tmp`, JSON.stringify(session, null, 2))
      await rename(`${path}.tmp`, path)
    })
  }

  events(id: string): readonly TranscriptEvent[] {
    return this.#entries.get(id)?.events ?? []
  }

  lastSeq(id: string): number {
    return this.#entries.get(id)?.events.at(-1)?.seq ?? 0
  }

  append(id: string, drafts: readonly EventDraft[], ts: string): TranscriptEvent[] {
    const entry = this.#entries.get(id)
    if (!entry) throw new Error(`unknown session ${id}`)
    if (drafts.length === 0) return []
    let seq = entry.events.at(-1)?.seq ?? 0
    const added = drafts.map((draft) => TranscriptEvent.parse({ ...draft, seq: ++seq, ts }))
    entry.events.push(...added)
    const lines = added.map((event) => `${JSON.stringify(event)}\n`).join('')
    this.#enqueue(() => appendFile(this.#eventsPath(id), lines))
    for (const listener of entry.listeners) listener(added)
    for (const observer of this.#observers) observer(id, added)
    return added
  }

  subscribe(id: string, listener: Listener): () => void {
    const entry = this.#entries.get(id)
    if (!entry) throw new Error(`unknown session ${id}`)
    entry.listeners.add(listener)
    return () => {
      entry.listeners.delete(listener)
    }
  }

  observe(observer: Observer): () => void {
    this.#observers.add(observer)
    return () => {
      this.#observers.delete(observer)
    }
  }

  flush(): Promise<void> {
    return this.#queue
  }

  #eventsPath(id: string): string {
    return join(this.#dir, `${id}.events.jsonl`)
  }

  #enqueue(write: () => Promise<void>): void {
    this.#queue = this.#queue.then(write).catch((error: unknown) => {
      this.#onProblem(`write failed: ${error instanceof Error ? error.message : String(error)}`)
    })
  }
}
