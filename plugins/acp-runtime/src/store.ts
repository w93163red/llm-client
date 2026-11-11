import { appendFile, mkdir, readdir, readFile, rename, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Session, TranscriptEvent } from '@mishu/protocol'
import type { EventDraft } from '@mishu/protocol'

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

function parseStoredSession(raw: unknown): Session {
  const parsed = Session.strict().safeParse(raw)
  if (parsed.success) return parsed.data
  throw new Error(`not a current session file: ${parsed.error.issues.map((issue) => `${issue.path.join('.') || 'file'}: ${issue.message}`).join('; ')}`)
}

function parseEvents(text: string, path: string): TranscriptEvent[] {
  const events: TranscriptEvent[] = []
  for (const [index, line] of text.split('\n').entries()) {
    if (line === '') continue
    let json: unknown
    try {
      json = JSON.parse(line)
    } catch {
      throw new Error(`${path}:${String(index + 1)} is not valid JSON`)
    }
    const parsed = TranscriptEvent.safeParse(json)
    if (!parsed.success) throw new Error(`${path}:${String(index + 1)}: ${parsed.error.issues[0]?.message ?? 'invalid event'}`)
    events.push(parsed.data)
  }
  return events
}

// Torn-tail recovery as in Kafka's LogSegment.recover (truncate to the last valid entry) and the
// SQLite WAL (frames after the last valid one are ignored and overwritten): a record counts once its
// newline is on disk, and what follows the last newline is cut off before the first append.
async function readEvents(path: string): Promise<TranscriptEvent[]> {
  let bytes: Buffer
  try {
    bytes = await readFile(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  }
  const end = bytes.lastIndexOf('\n') + 1
  const events = parseEvents(bytes.toString('utf8', 0, end), path)
  if (end < bytes.length) await truncate(path, end)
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
        const events = await readEvents(store.#eventsPath(session.id))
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
