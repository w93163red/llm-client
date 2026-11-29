import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { constants } from 'node:os'
import * as pty from '@lydell/node-pty'
import { TerminalId } from '@mishu/protocol'
import type { SessionId, TerminalExit, TerminalInfo } from '@mishu/protocol'
import { Ring } from './ring.ts'
import type { Replay } from './ring.ts'

const TICKET_TTL_MS = 60_000
export const MAX_TERMINALS_PER_SESSION = 8
const KILL_GRACE_MS = 1000

export class TerminalError extends Error {
  readonly code: 'not-found' | 'bad-request' | 'conflict'

  constructor(code: TerminalError['code'], message: string) {
    super(message)
    this.name = 'TerminalError'
    this.code = code
  }
}

export interface TerminalSessions {
  get(id: string): { readonly cwd: string } | undefined
}

export interface TerminalServiceOptions {
  readonly sessions: TerminalSessions
  readonly shell: string
  readonly shellArgs?: readonly string[]
  readonly env: NodeJS.ProcessEnv
  readonly now?: () => number
  readonly ticketTtlMs?: number
}

export interface TerminalListener {
  onOutput(chunk: Buffer): void
  onExit(exit: TerminalExit): void
  onClosed(): void
}

interface Entry {
  readonly info: Omit<TerminalInfo, 'cursor' | 'exit' | 'cols' | 'rows'>
  readonly process: pty.IPty
  readonly ring: Ring
  readonly listeners: Set<TerminalListener>
  readonly exited: Promise<void>
  cols: number
  rows: number
  exit: TerminalExit | undefined
  stopped: Promise<void> | undefined
}

function childEnvironment(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && !key.startsWith('MISHU_')) out[key] = value
  }
  return { ...out, TERM: 'xterm-256color', COLORTERM: 'truecolor' }
}

function tolerant(send: () => void): void {
  try {
    send()
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && (error.code === 'ESRCH' || error.code === 'EPERM'))) throw error
  }
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  tolerant(() => process.kill(-pid, signal))
}

function descendantsOf(root: number): number[] {
  let table: string
  try {
    table = execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' })
  } catch {
    return []
  }
  const children = new Map<number, number[]>()
  for (const line of table.split('\n')) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number)
    if (pid === undefined || parent === undefined || Number.isNaN(pid) || Number.isNaN(parent)) continue
    children.set(parent, [...(children.get(parent) ?? []), pid])
  }
  const found: number[] = []
  for (let queue = [root]; queue.length > 0; ) {
    const next = queue.flatMap((pid) => children.get(pid) ?? [])
    found.push(...next)
    queue = next
  }
  return found
}

export class TerminalService {
  readonly #sessions: TerminalSessions
  readonly #shell: string
  readonly #shellArgs: readonly string[]
  readonly #env: NodeJS.ProcessEnv
  readonly #now: () => number
  readonly #ticketTtlMs: number
  readonly #entries = new Map<TerminalId, Entry>()
  readonly #tickets = new Map<string, { readonly terminal: TerminalId; readonly expiresAt: number }>()

  constructor(options: TerminalServiceOptions) {
    this.#sessions = options.sessions
    this.#shell = options.shell
    this.#shellArgs = options.shellArgs ?? ['-l']
    this.#env = options.env
    this.#now = options.now ?? Date.now
    this.#ticketTtlMs = options.ticketTtlMs ?? TICKET_TTL_MS
  }

  create(sessionId: string, size: { cols: number; rows: number }): TerminalInfo {
    const session = this.#sessions.get(sessionId)
    if (!session) throw new TerminalError('not-found', `no session ${sessionId}`)
    if (!existsSync(session.cwd)) throw new TerminalError('bad-request', `the session folder ${session.cwd} no longer exists`)
    if (this.list(sessionId).length >= MAX_TERMINALS_PER_SESSION) {
      throw new TerminalError('conflict', `a session can have at most ${String(MAX_TERMINALS_PER_SESSION)} terminals`)
    }
    let shell: pty.IPty
    try {
      shell = pty.spawn(this.#shell, [...this.#shellArgs], {
        name: 'xterm-256color',
        cwd: session.cwd,
        env: childEnvironment(this.#env),
        cols: size.cols,
        rows: size.rows,
        encoding: null,
      })
    } catch (error) {
      throw new TerminalError('bad-request', `could not start ${this.#shell}: ${error instanceof Error ? error.message : String(error)}`)
    }
    const id = TerminalId.parse(randomUUID())
    const ring = new Ring()
    let finish: () => void = () => undefined
    const exited = new Promise<void>((resolve) => {
      finish = resolve
    })
    const entry: Entry = {
      info: { id, sessionId: sessionId as SessionId, cwd: session.cwd, shell: this.#shell, pid: shell.pid, startedAt: new Date(this.#now()).toISOString() },
      process: shell,
      ring,
      listeners: new Set(),
      exited,
      cols: size.cols,
      rows: size.rows,
      exit: undefined,
      stopped: undefined,
    }
    shell.onData((data) => {
      const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data)
      ring.append(chunk)
      for (const listener of entry.listeners) listener.onOutput(chunk)
    })
    shell.onExit(({ exitCode, signal }) => {
      entry.exit = { code: exitCode, signal: signal === undefined || signal === 0 ? null : signalName(signal) }
      for (const listener of entry.listeners) listener.onExit(entry.exit)
      finish()
    })
    this.#entries.set(id, entry)
    return this.#infoOf(entry)
  }

  hasRunningTerminal(): boolean {
    return [...this.#entries.values()].some((entry) => entry.exit === undefined)
  }

  list(sessionId: string): TerminalInfo[] {
    return [...this.#entries.values()].filter((entry) => entry.info.sessionId === sessionId && entry.stopped === undefined).map((entry) => this.#infoOf(entry))
  }

  get(id: string): TerminalInfo | undefined {
    const entry = this.#live(id)
    return entry ? this.#infoOf(entry) : undefined
  }

  write(id: string, data: Buffer): void {
    const entry = this.#entry(id)
    if (entry && entry.exit === undefined) entry.process.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    const entry = this.#entry(id)
    if (!entry || entry.exit !== undefined) return
    entry.cols = cols
    entry.rows = rows
    entry.process.resize(cols, rows)
  }

  issueTicket(id: string): string {
    if (this.get(id) === undefined) throw new TerminalError('not-found', `no terminal ${id}`)
    const now = this.#now()
    for (const [ticket, { expiresAt }] of this.#tickets) if (expiresAt <= now) this.#tickets.delete(ticket)
    const ticket = randomBytes(24).toString('base64url')
    this.#tickets.set(ticket, { terminal: id as TerminalId, expiresAt: now + this.#ticketTtlMs })
    return ticket
  }

  redeemTicket(ticket: string, id: string): boolean {
    const found = this.#tickets.get(ticket)
    this.#tickets.delete(ticket)
    return found !== undefined && found.terminal === id && found.expiresAt > this.#now()
  }

  attach(id: string, cursor: number | undefined, listener: TerminalListener): { replay: Replay; cursor: number; exit: TerminalExit | undefined; detach: () => void } {
    const entry = this.#live(id)
    if (!entry) throw new TerminalError('not-found', `no terminal ${id}`)
    const replay = entry.ring.replayFrom(cursor)
    entry.listeners.add(listener)
    return {
      replay,
      cursor: entry.ring.cursor,
      exit: entry.exit,
      detach: () => {
        entry.listeners.delete(listener)
      },
    }
  }

  async kill(id: string): Promise<boolean> {
    const entry = this.#entry(id)
    if (!entry) return false
    const first = entry.stopped === undefined
    entry.stopped ??= this.#stop(entry)
    await entry.stopped
    return first
  }

  async killSession(sessionId: string): Promise<void> {
    const ids = [...this.#entries.values()].filter((entry) => entry.info.sessionId === sessionId).map((entry) => entry.info.id)
    await Promise.all(ids.map((id) => this.kill(id)))
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.#entries.keys()].map((id) => this.kill(id)))
  }

  async #stop(entry: Entry): Promise<void> {
    for (const [ticket, { terminal }] of this.#tickets) if (terminal === entry.info.id) this.#tickets.delete(ticket)
    await stop(entry)
    this.#entries.delete(entry.info.id)
  }

  #entry(id: string): Entry | undefined {
    return this.#entries.get(id as TerminalId)
  }

  #live(id: string): Entry | undefined {
    const entry = this.#entry(id)
    return entry && entry.stopped === undefined ? entry : undefined
  }

  #infoOf(entry: Entry): TerminalInfo {
    return { ...entry.info, cols: entry.cols, rows: entry.rows, cursor: entry.ring.cursor, ...(entry.exit ? { exit: entry.exit } : {}) }
  }
}

async function stop(entry: Entry): Promise<void> {
  const { pid } = entry.info
  if (entry.exit === undefined) {
    const known = new Set(descendantsOf(pid))
    const signalAll = (signal: NodeJS.Signals) => {
      signalGroup(pid, signal)
      for (const child of known) tolerant(() => process.kill(child, signal))
    }
    signalAll('SIGHUP')
    entry.process.kill('SIGHUP')
    const timer = setTimeout(() => {
      for (const child of descendantsOf(pid)) known.add(child)
      signalAll('SIGKILL')
    }, KILL_GRACE_MS)
    await entry.exited
    clearTimeout(timer)
    signalAll('SIGKILL')
  }
  for (const listener of entry.listeners) listener.onClosed()
  entry.listeners.clear()
}

function signalName(number: number): string {
  return Object.entries(constants.signals).find(([, value]) => value === number)?.[0] ?? String(number)
}
