import { constants } from 'node:fs'
import { appendFile, copyFile, mkdir, readdir, readFile, rename, rm, truncate, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { Session, TranscriptEvent } from '@mishu/protocol'
import type { EventDraft } from '@mishu/protocol'
import { hasCode, readJsonlBytes, syncToDisk } from './jsonl.ts'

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
  lastEventsWrite: Promise<void>
  lastSeq: number
  heldDuringDurableWrite: TranscriptEvent[] | null
}

const newEntry = (session: Session, events: TranscriptEvent[]): Entry => ({
  session,
  events,
  listeners: new Set(),
  lastEventsWrite: Promise.resolve(),
  lastSeq: events.at(-1)?.seq ?? 0,
  heldDuringDurableWrite: null,
})

function parseStoredSession(raw: unknown): Session {
  const parsed = Session.strict().safeParse(raw)
  if (parsed.success) return parsed.data
  throw new Error(`not a current session file: ${parsed.error.issues.map((issue) => `${issue.path.join('.') || 'file'}: ${issue.message}`).join('; ')}`)
}

function parseEventLine(line: string): TranscriptEvent | undefined {
  let json: unknown
  try {
    json = JSON.parse(line)
  } catch {
    return undefined
  }
  const parsed = TranscriptEvent.safeParse(json)
  return parsed.success ? parsed.data : undefined
}

interface Recovered {
  readonly events: TranscriptEvent[]
  readonly repair?: { readonly lines: readonly number[]; readonly backup: string }
}

function damagedLineMarker(seq: number, ts: string, line: number, backup: string): TranscriptEvent {
  return TranscriptEvent.parse({
    kind: 'error',
    source: 'app',
    seq,
    ts,
    message: `Line ${String(line)} of this conversation's saved log was damaged and could not be read. It was skipped and every other event was kept. The original file is saved as ${basename(backup)}.`,
  })
}

async function saveCopy(path: string): Promise<string> {
  const stamp = new Date().toISOString().replace(/[-:.]/g, '')
  for (let attempt = 1; ; attempt++) {
    const backup = `${path}.corrupt-${stamp}${attempt === 1 ? '' : `-${String(attempt)}`}`
    try {
      await copyFile(path, backup, constants.COPYFILE_EXCL)
      return backup
    } catch (error) {
      if (!hasCode(error, 'EEXIST')) throw error
    }
  }
}

async function recoverEvents(path: string, createdAt: string): Promise<Recovered> {
  const bytes = await readJsonlBytes(path)
  const end = bytes.lastIndexOf('\n') + 1
  const rows = bytes
    .toString('utf8', 0, end)
    .split('\n')
    .map((line, index) => ({ line, number: index + 1 }))
    .filter((row) => row.line !== '')
    .map((row) => ({ ...row, event: parseEventLine(row.line) }))
  const damaged = rows.filter((row) => row.event === undefined).map((row) => row.number)
  if (damaged.length === 0) {
    if (end < bytes.length) await truncate(path, end)
    return { events: rows.flatMap((row) => (row.event ? [row.event] : [])) }
  }
  const backup = await saveCopy(path)
  const events: TranscriptEvent[] = []
  const kept: string[] = []
  for (const row of rows) {
    const event = row.event ?? damagedLineMarker((events.at(-1)?.seq ?? 0) + 1, events.at(-1)?.ts ?? createdAt, row.number, backup)
    events.push(event)
    kept.push(row.event ? row.line : JSON.stringify(event))
  }
  await writeFile(`${path}.tmp`, kept.map((line) => `${line}\n`).join(''))
  await rename(`${path}.tmp`, path)
  return { events, repair: { lines: damaged, backup } }
}

export class SessionStore {
  readonly #dir: string
  readonly #entries = new Map<string, Entry>()
  readonly #onProblem: (message: string) => void
  readonly #observers = new Set<Observer>()
  readonly #sessionDirsSynced = new Set<string>()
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
        const { events, repair } = await recoverEvents(store.#eventsPath(session.id), session.createdAt)
        store.#entries.set(session.id, newEntry(session, events))
        if (repair) onProblem(`repaired ${store.#eventsPath(session.id)}: line ${repair.lines.join(', ')} could not be read and was replaced by a marker; the original is saved as ${repair.backup}`)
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
    else this.#entries.set(session.id, newEntry(session, []))
    const path = join(this.#dir, `${session.id}.json`)
    void this.#enqueue(async () => {
      await writeFile(`${path}.tmp`, JSON.stringify(session, null, 2))
      await rename(`${path}.tmp`, path)
    })
  }

  delete(id: string): void {
    if (!this.#entries.delete(id)) return
    void this.#enqueue(async () => {
      await rm(join(this.#dir, `${id}.json`), { force: true })
      await rm(this.#eventsPath(id), { force: true })
      const backups = (await readdir(this.#dir)).filter((name) => name.startsWith(`${id}.events.jsonl.corrupt-`))
      await Promise.all(backups.map((name) => rm(join(this.#dir, name), { force: true })))
    })
  }

  events(id: string): readonly TranscriptEvent[] {
    return this.#entries.get(id)?.events ?? []
  }

  lastSeq(id: string): number {
    return this.#entries.get(id)?.events.at(-1)?.seq ?? 0
  }

  append(id: string, drafts: readonly EventDraft[], ts: string): TranscriptEvent[] {
    const entry = this.#entry(id)
    if (drafts.length === 0) return []
    const added = this.#write(entry, drafts, ts)
    if (entry.heldDuringDurableWrite) entry.heldDuringDurableWrite.push(...added)
    else this.#publish(entry, added)
    return added
  }

  seed(id: string, events: readonly TranscriptEvent[]): void {
    const entry = this.#entry(id)
    if (entry.events.length > 0 || entry.listeners.size > 0) throw new Error(`session ${id} already has a transcript`)
    const parsed = events.map((event) => TranscriptEvent.parse(event))
    entry.events.push(...parsed)
    entry.lastSeq = parsed.at(-1)?.seq ?? 0
    const lines = parsed.map((event) => `${JSON.stringify(event)}\n`).join('')
    if (lines !== '') entry.lastEventsWrite = this.#enqueue(() => appendFile(this.#eventsPath(id), lines))
  }

  async appendDurably(id: string, drafts: readonly EventDraft[], ts: string): Promise<void> {
    const entry = this.#entry(id)
    if (drafts.length === 0) return
    if (entry.heldDuringDurableWrite) throw new Error(`a durable append to session ${id} is still pending`)
    const added = this.#write(entry, drafts, ts)
    entry.heldDuringDurableWrite = []
    let committed: TranscriptEvent[] = []
    try {
      await this.syncEvents(id)
      committed = added
    } finally {
      const later = entry.heldDuringDurableWrite
      entry.heldDuringDurableWrite = null
      this.#publish(entry, [...committed, ...later])
    }
  }

  #entry(id: string): Entry {
    const entry = this.#entries.get(id)
    if (!entry) throw new Error(`unknown session ${id}`)
    return entry
  }

  #write(entry: Entry, drafts: readonly EventDraft[], ts: string): TranscriptEvent[] {
    const added = drafts.map((draft) => TranscriptEvent.parse({ ...draft, seq: ++entry.lastSeq, ts }))
    const lines = added.map((event) => `${JSON.stringify(event)}\n`).join('')
    entry.lastEventsWrite = this.#enqueue(() => appendFile(this.#eventsPath(entry.session.id), lines))
    return added
  }

  #publish(entry: Entry, events: readonly TranscriptEvent[]): void {
    if (events.length === 0) return
    entry.events.push(...events)
    for (const listener of entry.listeners) listener(events)
    for (const observer of this.#observers) observer(entry.session.id, events)
  }

  subscribe(id: string, listener: Listener): () => void {
    const entry = this.#entry(id)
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

  async syncEvents(id: string): Promise<void> {
    await this.#entries.get(id)?.lastEventsWrite
    await syncToDisk(this.#eventsPath(id))
    if (this.#sessionDirsSynced.has(id)) return
    await syncToDisk(this.#dir)
    this.#sessionDirsSynced.add(id)
  }

  #eventsPath(id: string): string {
    return join(this.#dir, `${id}.events.jsonl`)
  }

  #enqueue(write: () => Promise<void>): Promise<void> {
    const written = this.#queue.then(write)
    this.#queue = written.catch((error: unknown) => {
      this.#onProblem(`write failed: ${error instanceof Error ? error.message : String(error)}`)
    })
    return written
  }
}
