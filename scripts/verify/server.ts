import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { isolationEnv, isolationProblems, seedSkillReview } from './isolation.ts'
import { checkLoopback } from './loopback.ts'
import { reserveFreePort } from './ports.ts'

export interface VerifyServerOptions {
  readonly repo: string
  readonly dataDir: string
  readonly scratch?: string
  readonly log: string
  readonly pidFile?: string
  readonly env?: Readonly<Record<string, string>>
  readonly args?: readonly string[]
  readonly readyPath?: string
}

export class VerifyServer {
  #child: ChildProcess | null = null
  #reservedPort = 0

  readonly dataDir: string
  readonly scratch: string
  readonly #repo: string
  readonly #log: string
  readonly #pidFile: string | undefined
  readonly #env: Readonly<Record<string, string>>
  readonly #args: readonly string[]
  readonly #readyPath: string

  constructor({ repo, dataDir, scratch, log, pidFile, env, args, readyPath }: VerifyServerOptions) {
    this.dataDir = dataDir
    this.scratch = scratch ?? dirname(dataDir)
    this.#repo = repo
    this.#log = log
    this.#pidFile = pidFile
    this.#env = env ?? {}
    this.#args = args ?? []
    this.#readyPath = readyPath ?? '/api/agents'
    mkdirSync(dirname(log), { recursive: true })
  }

  async start(): Promise<void> {
    if (this.#reservedPort === 0) this.#reservedPort = await reserveFreePort()
    seedSkillReview(this.dataDir, this.scratch)
    const child = spawn('node', ['apps/server/src/main.ts', ...this.#args], {
      cwd: this.#repo,
      env: { ...process.env, ...isolationEnv(this.scratch), MISHU_DEV_FAKE_AGENT: '1', MISHU_DATA_DIR: this.dataDir, MISHU_PORT: String(this.#reservedPort), ...this.#env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.#child = child
    child.stdout.on('data', (chunk: Buffer) => { appendFileSync(this.#log, chunk) })
    child.stderr.on('data', (chunk: Buffer) => { appendFileSync(this.#log, chunk) })
    if (this.#pidFile !== undefined) writeFileSync(this.#pidFile, `${String(child.pid)}\n`)
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error(`the server exited with ${String(child.exitCode)}; see ${this.#log}`)
      const answered = await fetch(`${this.url}${this.#readyPath}`).then((response) => response.ok, () => false)
      if (answered) {
        if (child.pid === undefined) throw new Error('the server has no pid')
        const wide = checkLoopback('tree', child.pid)
        if (wide.code !== 0) {
          await this.stop()
          throw new Error(`the server listens beyond loopback: ${wide.report.join('; ')}`)
        }
        const problems = await isolationProblems(this.url, this.scratch, this.dataDir)
        if (problems.length > 0) {
          await this.stop()
          throw new Error(`the server is not isolated: ${problems.join('; ')}`)
        }
        return
      }
      await new Promise((done) => setTimeout(done, 100))
    }
    throw new Error(`the server did not answer; see ${this.#log}`)
  }

  get url(): string {
    return `http://127.0.0.1:${String(this.#reservedPort)}`
  }

  get port(): number {
    return this.#reservedPort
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
