import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { reserveFreePort } from './ports.ts'

export interface VerifyServerOptions {
  readonly repo: string
  readonly dataDir: string
  readonly log: string
  readonly pidFile?: string
  readonly env?: Readonly<Record<string, string>>
  readonly args?: readonly string[]
}

export class VerifyServer {
  #child: ChildProcess | null = null
  // Reserved by the first start and kept, so a page opened on url before a restart still points at the server after it.
  #port = 0

  readonly dataDir: string
  readonly #repo: string
  readonly #log: string
  readonly #pidFile: string | undefined
  readonly #env: Readonly<Record<string, string>>
  readonly #args: readonly string[]

  constructor({ repo, dataDir, log, pidFile, env, args }: VerifyServerOptions) {
    this.dataDir = dataDir
    this.#repo = repo
    this.#log = log
    this.#pidFile = pidFile
    this.#env = env ?? {}
    this.#args = args ?? []
    mkdirSync(dirname(log), { recursive: true })
  }

  async start(): Promise<void> {
    if (this.#port === 0) this.#port = await reserveFreePort()
    const child = spawn('node', ['apps/server/src/main.ts', ...this.#args], {
      cwd: this.#repo,
      env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1', MISHU_DATA_DIR: this.dataDir, MISHU_PORT: String(this.#port), ...this.#env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.#child = child
    child.stdout.on('data', (chunk: Buffer) => { appendFileSync(this.#log, chunk) })
    child.stderr.on('data', (chunk: Buffer) => { appendFileSync(this.#log, chunk) })
    if (this.#pidFile !== undefined) writeFileSync(this.#pidFile, `${String(child.pid)}\n`)
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error(`the server exited with ${String(child.exitCode)}; see ${this.#log}`)
      try {
        if ((await fetch(`${this.url}/api/agents`)).ok) return
      } catch {
        await new Promise((done) => setTimeout(done, 100))
      }
    }
    throw new Error(`the server did not answer; see ${this.#log}`)
  }

  get url(): string {
    return `http://127.0.0.1:${String(this.#port)}`
  }

  get port(): number {
    return this.#port
  }

  async stop(): Promise<void> {
    await this.#end('SIGTERM')
  }

  async crash(): Promise<void> {
    await this.#end('SIGKILL')
  }

  async #end(signal: 'SIGTERM' | 'SIGKILL'): Promise<void> {
    const child = this.#child
    this.#child = null
    if (child === null || child.exitCode !== null) return
    const exited = new Promise<void>((done) => child.once('exit', () => { done() }))
    child.kill(signal)
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000)
    await exited
    clearTimeout(timer)
  }
}
