import { readFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { reserveFreePort } from '../../../../scripts/verify/ports.ts'
import { VerifyServer } from '../../../../scripts/verify/server.ts'

export interface StandInOptions {
  readonly repo: string
  readonly dataDir: string
  readonly webDir: string
  readonly logDir: string
  readonly holdMs: number
}

/**
 * Plays the part of the desktop shell for the page: one address in front of the
 * real server, a restart route that answers 202 and replaces the server, and a
 * 503 while no server runs, as the shell's proxy does. The Go supervisor and
 * proxy are proved by verify-mishu-shell; this proves the page and the server.
 */
export class ShellStandIn {
  readonly restartRequests: { safeMode: boolean }[] = []
  #current: VerifyServer
  #restarting = false
  #generation = 0
  #front: Server | undefined
  #port = 0
  readonly #options: StandInOptions

  constructor(options: StandInOptions) {
    this.#options = options
    this.#current = this.#spawn(false)
  }

  get url(): string {
    return `http://127.0.0.1:${String(this.#port)}`
  }

  get serverPid(): number {
    return Number(readFileSync(this.#pidFile(this.#generation), 'utf8'))
  }

  async start(): Promise<void> {
    await this.#current.start()
    this.#port = await reserveFreePort()
    const front = createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/__mishu/restart') void this.#restartRequested(req, res)
      else this.#forward(req, res)
    })
    this.#front = front
    await new Promise<void>((resolve) => front.listen(this.#port, '127.0.0.1', resolve))
  }

  async stop(): Promise<void> {
    this.#front?.closeAllConnections()
    await new Promise<void>((resolve) => { if (this.#front === undefined) resolve(); else this.#front.close(() => { resolve() }) })
    await this.#current.stop()
  }

  #pidFile(generation: number): string {
    return join(this.#options.logDir, `standin-server-${String(generation)}.pid`)
  }

  #spawn(safeMode: boolean): VerifyServer {
    this.#generation += 1
    return new VerifyServer({
      repo: this.#options.repo,
      dataDir: this.#options.dataDir,
      log: join(this.#options.logDir, `standin-server-${String(this.#generation)}.log`),
      pidFile: this.#pidFile(this.#generation),
      env: { MISHU_WEB_DIR: this.#options.webDir, MISHU_SHELL: '1', MISHU_SAFE_MODE: safeMode ? '1' : '0' },
    })
  }

  async #restartRequested(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const { safeMode } = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { safeMode: boolean }
    this.restartRequests.push({ safeMode })
    res.writeHead(202, { 'content-type': 'application/json' })
    res.end('{"ok":true}')
    this.#restarting = true
    await this.#current.stop()
    await new Promise((done) => setTimeout(done, this.#options.holdMs))
    this.#current = this.#spawn(safeMode)
    await this.#current.start()
    this.#restarting = false
  }

  #forward(req: IncomingMessage, res: ServerResponse): void {
    if (this.#restarting) {
      res.writeHead(503, { 'content-type': 'text/html', 'retry-after': '1' })
      res.end('Starting Mishu...')
      return
    }
    const upstream = request({ host: '127.0.0.1', port: this.#current.port, method: req.method, path: req.url, headers: { ...req.headers, host: `127.0.0.1:${String(this.#current.port)}` } }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
      res.on('close', () => { answer.destroy() })
    })
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(503)
      res.end()
    })
    req.pipe(upstream)
  }
}
