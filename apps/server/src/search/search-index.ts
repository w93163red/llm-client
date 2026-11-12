import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { MARK_CLOSE, MARK_OPEN, MAX_HITS_PER_GROUP } from '@mishu/protocol'
import type { SearchGroup, SearchHit, SearchHitKind, SearchResponse, TranscriptEvent } from '@mishu/protocol'
import { docOf } from './extract.ts'
import { ftsPhrase, likePattern, markedWindow, usesFts } from './query.ts'

const SCHEMA_VERSION = '1'

const FLUSH_MS = 150
const CATCH_UP_CHUNK = 100
const RAW_ROWS = 200
const MAX_GROUPS = 20

export interface SearchSource {
  list(): readonly { readonly id: string; readonly title: string }[]
  events(id: string): readonly TranscriptEvent[]
  lastSeq(id: string): number
  observe(observer: (id: string, events: readonly TranscriptEvent[]) => void): () => void
}

export interface SearchIndexOptions {
  readonly path: string
  readonly source: SearchSource
  readonly onProblem?: (message: string) => void
}

interface Row {
  readonly session_id: string
  readonly seq: number
  readonly kind: SearchHitKind
  readonly ts: string
  readonly anchor: string
  readonly snippet: string
}

const SCHEMA = `
  CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE cursor(session_id TEXT PRIMARY KEY, seq INTEGER NOT NULL);
  CREATE TABLE doc(
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    ts TEXT NOT NULL,
    anchor TEXT NOT NULL,
    text TEXT NOT NULL,
    UNIQUE(session_id, seq)
  );
  CREATE VIRTUAL TABLE doc_fts USING fts5(text, content='doc', content_rowid='id', tokenize='trigram');
  CREATE TRIGGER doc_ai AFTER INSERT ON doc BEGIN
    INSERT INTO doc_fts(rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER doc_ad AFTER DELETE ON doc BEGIN
    INSERT INTO doc_fts(doc_fts, rowid, text) VALUES ('delete', old.id, old.text);
  END;
`

function removeFiles(path: string): void {
  for (const suffix of ['', '-wal', '-shm']) rmSync(`${path}${suffix}`, { force: true })
}

type Rebuild = { readonly because: string | null }

function openDatabase(path: string): DatabaseSync | Rebuild {
  mkdirSync(dirname(path), { recursive: true })
  // -wal and -shm beside a missing main file belong to a database that is gone.
  if (!existsSync(path)) removeFiles(path)
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = NORMAL')
  const hasMeta = db.prepare("SELECT 1 AS found FROM sqlite_master WHERE name = 'meta'").get() !== undefined
  const version = hasMeta ? (db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string } | undefined)?.value : undefined
  if (version === SCHEMA_VERSION) return db
  db.close()
  return { because: version === undefined && !hasMeta ? null : `schema version ${version ?? 'missing'}` }
}

function freshDatabase(path: string): DatabaseSync {
  removeFiles(path)
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = NORMAL')
  db.exec(SCHEMA)
  db.prepare("INSERT INTO meta(key, value) VALUES ('schema_version', ?)").run(SCHEMA_VERSION)
  return db
}

function firstAfter(events: readonly TranscriptEvent[], seq: number): number {
  let low = 0
  let high = events.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((events[middle]?.seq ?? 0) > seq) high = middle
    else low = middle + 1
  }
  return low
}

export class SearchIndex {
  readonly #db: DatabaseSync
  readonly #source: SearchSource
  readonly #onProblem: (message: string) => void
  readonly #pending = new Map<string, TranscriptEvent[]>()
  readonly #catching = new Set<string>()
  readonly #stopObserving: () => void
  #timer: NodeJS.Timeout | null = null
  #indexing = true
  #closed = false
  readonly #caughtUp: Promise<void>

  private constructor(db: DatabaseSync, source: SearchSource, onProblem: (message: string) => void) {
    this.#db = db
    this.#source = source
    this.#onProblem = onProblem
    this.#stopObserving = source.observe((id, events) => {
      this.#observed(id, events)
    })
    const ids = source.list().map((session) => session.id)
    for (const id of ids) this.#catching.add(id)
    this.#caughtUp = this.#catchUp(ids).catch((error: unknown) => {
      this.#onProblem(`search catch-up failed: ${error instanceof Error ? error.message : String(error)}`)
    }).finally(() => {
      this.#indexing = false
    })
  }

  static open({ path, source, onProblem = (message) => { console.error(message) } }: SearchIndexOptions): SearchIndex {
    let opened: DatabaseSync | Rebuild
    try {
      opened = openDatabase(path)
    } catch (error) {
      opened = { because: error instanceof Error ? error.message : String(error) }
    }
    if (opened instanceof DatabaseSync) return new SearchIndex(opened, source, onProblem)
    if (opened.because !== null) onProblem(`rebuilding ${path}: ${opened.because}`)
    return new SearchIndex(freshDatabase(path), source, onProblem)
  }

  get indexing(): boolean {
    return this.#indexing
  }

  whenCaughtUp(): Promise<void> {
    return this.#caughtUp
  }

  search(rawQuery: string, limit = RAW_ROWS): SearchResponse {
    const query = rawQuery.trim()
    this.#flush()
    const sessions = this.#source.list()
    this.#forgetMissing(new Set(sessions.map((session) => session.id)))
    if (query === '') return { indexing: this.#indexing, groups: [] }

    const groups = new Map<string, SearchGroup>()
    for (const session of sessions) {
      const titleSnippet = markedWindow(session.title, query)
      if (titleSnippet !== null) groups.set(session.id, { sessionId: session.id, title: session.title, titleSnippet, hits: [] })
    }
    const titles = new Map(sessions.map((session) => [session.id, session.title]))
    for (const row of this.#rows(query, Math.min(limit, RAW_ROWS))) {
      const title = titles.get(row.session_id)
      if (title === undefined) continue
      let group = groups.get(row.session_id)
      if (group === undefined) {
        if (groups.size >= MAX_GROUPS) continue
        group = { sessionId: row.session_id, title, titleSnippet: null, hits: [] }
        groups.set(row.session_id, group)
      }
      if (group.hits.length >= MAX_HITS_PER_GROUP) continue
      const hit: SearchHit = { seq: row.seq, kind: row.kind, ts: row.ts, anchor: row.anchor, snippet: row.snippet }
      group.hits.push(hit)
    }
    return { indexing: this.#indexing, groups: [...groups.values()] }
  }

  async close(): Promise<void> {
    if (this.#closed) return
    this.#closed = true
    this.#stopObserving()
    if (this.#timer !== null) clearTimeout(this.#timer)
    await this.#caughtUp
    this.#flush()
    this.#db.close()
  }

  #rows(query: string, limit: number): Row[] {
    if (usesFts(query)) {
      return this.#db
        .prepare(
          `SELECT d.session_id, d.seq, d.kind, d.ts, d.anchor,
                  snippet(doc_fts, 0, '${MARK_OPEN}', '${MARK_CLOSE}', '…', 40) AS snippet
           FROM doc_fts JOIN doc d ON d.id = doc_fts.rowid
           WHERE doc_fts MATCH ?
           ORDER BY rank, d.ts DESC LIMIT ?`,
        )
        .all(ftsPhrase(query), limit) as unknown as Row[]
    }
    const rows = this.#db
      .prepare("SELECT session_id, seq, kind, ts, anchor, text FROM doc WHERE text LIKE ? ESCAPE '\\' ORDER BY ts DESC, seq DESC LIMIT ?")
      .all(likePattern(query), limit) as unknown as (Omit<Row, 'snippet'> & { text: string })[]
    return rows.map(({ text, ...row }) => ({ ...row, snippet: markedWindow(text, query) ?? text.slice(0, 120) }))
  }

  #forgetMissing(known: ReadonlySet<string>): void {
    const stale = (this.#db.prepare('SELECT session_id FROM cursor').all() as { session_id: string }[]).map((row) => row.session_id).filter((id) => !known.has(id))
    for (const id of stale) this.#forget(id)
  }

  #forget(id: string): void {
    this.#transaction(() => {
      this.#db.prepare('DELETE FROM doc WHERE session_id = ?').run(id)
      this.#db.prepare('DELETE FROM cursor WHERE session_id = ?').run(id)
    })
  }

  #observed(id: string, events: readonly TranscriptEvent[]): void {
    if (this.#closed || this.#catching.has(id)) return
    const queued = this.#pending.get(id)
    if (queued === undefined) this.#pending.set(id, [...events])
    else queued.push(...events)
    this.#timer ??= setTimeout(() => {
      this.#timer = null
      this.#flush()
    }, FLUSH_MS)
    this.#timer.unref()
  }

  #flush(): void {
    if (this.#pending.size === 0) return
    const batches = [...this.#pending]
    this.#pending.clear()
    try {
      this.#transaction(() => {
        for (const [id, events] of batches) this.#write(id, events)
      })
    } catch (error) {
      this.#onProblem(`search index write failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  #write(id: string, events: readonly TranscriptEvent[]): void {
    const insert = this.#db.prepare('INSERT OR IGNORE INTO doc(session_id, seq, kind, ts, anchor, text) VALUES (?, ?, ?, ?, ?, ?)')
    for (const event of events) {
      const doc = docOf(event)
      if (doc !== null) insert.run(id, doc.seq, doc.kind, doc.ts, doc.anchor, doc.text)
    }
    const last = events.at(-1)
    if (last === undefined) return
    this.#db
      .prepare('INSERT INTO cursor(session_id, seq) VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET seq = MAX(seq, excluded.seq)')
      .run(id, last.seq)
  }

  #transaction(work: () => void): void {
    this.#db.exec('BEGIN')
    try {
      work()
      this.#db.exec('COMMIT')
    } catch (error) {
      this.#db.exec('ROLLBACK')
      throw error
    }
  }

  async #catchUp(ids: readonly string[]): Promise<void> {
    this.#forgetMissing(new Set(ids))
    for (const id of ids) {
      try {
        await this.#catchUpSession(id)
      } finally {
        this.#catching.delete(id)
      }
    }
  }

  async #catchUpSession(id: string): Promise<void> {
    const last = this.#source.lastSeq(id)
    const row = this.#db.prepare('SELECT seq FROM cursor WHERE session_id = ?').get(id) as { seq: number } | undefined
    let cursor = row?.seq ?? 0
    if (cursor > last) {
      this.#transaction(() => {
        this.#db.prepare('DELETE FROM doc WHERE session_id = ? AND seq > ?').run(id, last)
        this.#db.prepare('UPDATE cursor SET seq = ? WHERE session_id = ?').run(last, id)
      })
      cursor = last
    }
    for (;;) {
      const events = this.#source.events(id)
      const start = firstAfter(events, cursor)
      const chunk = events.slice(start, start + CATCH_UP_CHUNK)
      const end = chunk.at(-1)
      if (end === undefined) return
      this.#transaction(() => {
        this.#write(id, chunk)
      })
      cursor = end.seq
      await new Promise<void>((resolve) => {
        setImmediate(resolve)
      })
    }
  }
}
