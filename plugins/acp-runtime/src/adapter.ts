import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import { client, methods, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import type { ClientContext, RequestPermissionRequest, RequestPermissionResponse, SessionUpdate } from '@agentclientprotocol/sdk'
import { AgentCapabilities } from '@mishu/protocol'
import type { AgentRegistryEntry } from '@mishu/protocol'

export interface SessionSink {
  onUpdate(update: SessionUpdate): void
  onPermission(request: RequestPermissionRequest, signal: AbortSignal): Promise<RequestPermissionResponse>
}

const STDERR_TAIL = 2000
const MAX_ORPHAN_UPDATES = 200

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${what} did not answer within ${String(ms)} ms`))
    }, ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer)
  })
}

export class Adapter {
  readonly capabilities: AgentCapabilities
  readonly agent: ClientContext
  readonly closed: Promise<string>
  readonly #connectionClosed: AbortSignal
  readonly #child: ChildProcess
  readonly #sinks: Map<string, SessionSink>
  readonly #updatesBeforeRegistration: Map<string, SessionUpdate[]>
  #exited = false

  private constructor(parts: {
    child: ChildProcess
    agent: ClientContext
    capabilities: AgentCapabilities
    sinks: Map<string, SessionSink>
    updatesBeforeRegistration: Map<string, SessionUpdate[]>
    closed: Promise<string>
    connectionClosed: AbortSignal
  }) {
    this.#child = parts.child
    this.agent = parts.agent
    this.capabilities = parts.capabilities
    this.#sinks = parts.sinks
    this.#updatesBeforeRegistration = parts.updatesBeforeRegistration
    this.closed = parts.closed
    this.#connectionClosed = parts.connectionClosed
    void this.closed.then(() => {
      this.#exited = true
    })
  }

  static async start(entry: AgentRegistryEntry, env: NodeJS.ProcessEnv, initializeTimeoutMs = 120_000): Promise<Adapter> {
    const child = spawn(entry.command, entry.args, { env, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL)
    })
    child.stdin.on('error', () => undefined)
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve)
      child.once('error', reject)
    })

    const exited = new Promise<string>((resolve) => {
      child.once('exit', (code, signal) => {
        resolve(`${entry.command} exited (${signal ?? `code ${String(code)}`})${stderr === '' ? '' : `: ${stderr.trim()}`}`)
      })
    })
    const sinks = new Map<string, SessionSink>()
    const updatesBeforeRegistration = new Map<string, SessionUpdate[]>()
    const connection = client({ name: 'mishu' })
      .onNotification(methods.client.session.update, ({ params }) => {
        const sink = sinks.get(params.sessionId)
        if (sink) {
          sink.onUpdate(params.update)
          return
        }
        const held = updatesBeforeRegistration.get(params.sessionId) ?? []
        if (held.length < MAX_ORPHAN_UPDATES) held.push(params.update)
        updatesBeforeRegistration.set(params.sessionId, held)
      })
      .onRequest(methods.client.session.requestPermission, ({ params, signal }) => {
        const sink = sinks.get(params.sessionId)
        return sink ? sink.onPermission(params, signal) : { outcome: { outcome: 'cancelled' } }
      })
      .connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)))

    try {
      const init = await withTimeout(
        Promise.race([
          connection.agent.request(methods.agent.initialize, {
            protocolVersion: PROTOCOL_VERSION,
            clientCapabilities: {
              fs: { readTextFile: false, writeTextFile: false },
              terminal: false,
              session: { configOptions: { boolean: {} } },
              _meta: { terminal_output: true },
            },
            clientInfo: { name: 'mishu', version: '0.0.0' },
          }),
          exited.then((reason) => {
            throw new Error(reason)
          }),
        ]),
        initializeTimeoutMs,
        `${entry.command} initialize`,
      )
      return new Adapter({
        child,
        agent: connection.agent,
        capabilities: AgentCapabilities.parse({ ...init.agentCapabilities, steering: announcesSteering(init._meta) }),
        sinks,
        updatesBeforeRegistration,
        closed: Promise.race([exited, connection.closed.then(() => `${entry.command} closed its connection`)]),
        connectionClosed: connection.signal,
      })
    } catch (error) {
      killGroup(child, 'SIGKILL')
      throw new Error(`could not start ${entry.id}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
  }

  register(sessionId: string, sink: SessionSink): () => void {
    this.#sinks.set(sessionId, sink)
    const held = this.#updatesBeforeRegistration.get(sessionId) ?? []
    this.#updatesBeforeRegistration.delete(sessionId)
    for (const update of held) sink.onUpdate(update)
    return () => {
      if (this.#sinks.get(sessionId) === sink) this.#sinks.delete(sessionId)
    }
  }

  // The SDK aborts this signal before it rejects any pending request or failed write, so a caller that
  // sees such a rejection and reads it here finds it already aborted when the connection is the cause.
  lostReason(): Promise<string> | undefined {
    return this.#connectionClosed.aborted ? this.closed : undefined
  }

  async close(): Promise<void> {
    if (this.#exited) return
    killGroup(this.#child, 'SIGTERM')
    const timer = setTimeout(() => {
      killGroup(this.#child, 'SIGKILL')
    }, 2000)
    await this.closed
    clearTimeout(timer)
  }
}

// The ACP steering extension announces itself beside agentCapabilities, in the initialize response's own _meta.
function announcesSteering(meta: { readonly [key: string]: unknown } | null | undefined): boolean {
  const steering = meta?.['steering']
  return typeof steering === 'object' && steering !== null && 'supported' in steering && steering.supported === true
}

// The adapter may start the real agent as a child (npx does), so signal the whole group.
function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return
  try {
    process.kill(-child.pid, signal)
  } catch {
    child.kill(signal)
  }
}
