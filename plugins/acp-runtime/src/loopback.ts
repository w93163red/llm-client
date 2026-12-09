import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { createMcpHandler, hostHeaderValidationResponse, localhostAllowedHostnames, localhostAllowedOrigins, originValidationResponse } from '@modelcontextprotocol/server'
import type { McpHttpHandler, McpServer } from '@modelcontextprotocol/server'

const MAX_BODY_BYTES = 1024 * 1024
const PATH_PREFIX = '/mcp/'

export type ServerFor = (callerId: string) => McpServer

function textResponse(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' })
  res.end(text)
}

async function readBody(req: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buffer.length
    if (size > MAX_BODY_BYTES) return null
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

export class LoopbackServer {
  readonly #server: Server
  readonly #tokens = new Map<string, string>()
  readonly #tokenOf = new Map<string, string>()
  readonly #handlers = new Map<string, McpHttpHandler>()
  readonly #serverFor: ServerFor
  #port = 0

  private constructor(serverFor: ServerFor) {
    this.#serverFor = serverFor
    this.#server = createServer((req, res) => {
      this.#handle(req, res).catch((error: unknown) => {
        if (res.headersSent) res.destroy()
        else textResponse(res, 500, error instanceof Error ? error.message : String(error))
      })
    })
  }

  static async start(serverFor: ServerFor): Promise<LoopbackServer> {
    const loopback = new LoopbackServer(serverFor)
    await new Promise<void>((resolve, reject) => {
      loopback.#server.once('error', reject)
      loopback.#server.listen(0, '127.0.0.1', resolve)
    })
    loopback.#port = (loopback.#server.address() as AddressInfo).port
    return loopback
  }

  urlFor(sessionId: string): string {
    let token = this.#tokenOf.get(sessionId)
    if (token === undefined) {
      token = randomBytes(24).toString('base64url')
      this.#tokenOf.set(sessionId, token)
      this.#tokens.set(token, sessionId)
    }
    return `http://127.0.0.1:${String(this.#port)}${PATH_PREFIX}${token}`
  }

  async close(): Promise<void> {
    this.#server.closeAllConnections()
    await Promise.all([...this.#handlers.values()].map((handler) => handler.close()))
    await new Promise<void>((resolve) => this.#server.close(() => { resolve() }))
  }

  #handlerFor(callerId: string): McpHttpHandler {
    let handler = this.#handlers.get(callerId)
    if (handler === undefined) {
      handler = createMcpHandler(() => this.#serverFor(callerId))
      this.#handlers.set(callerId, handler)
    }
    return handler
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const gone = new AbortController()
    res.once('close', () => {
      if (!res.writableFinished) gone.abort()
    })
    const method = req.method ?? 'GET'
    const body = method === 'GET' || method === 'HEAD' ? undefined : await readBody(req)
    if (body === null) {
      textResponse(res, 413, 'request body is larger than 1 MiB')
      return
    }
    const request = new Request(`http://${req.headers.host ?? '127.0.0.1'}${req.url ?? '/'}`, {
      method,
      headers: req.headers as Record<string, string>,
      signal: gone.signal,
      ...(body === undefined ? {} : { body }),
    })
    const rejected = hostHeaderValidationResponse(request, localhostAllowedHostnames()) ?? originValidationResponse(request, localhostAllowedOrigins())
    const path = new URL(request.url).pathname
    const callerId = path.startsWith(PATH_PREFIX) ? this.#tokens.get(path.slice(PATH_PREFIX.length)) : undefined
    const response = rejected ?? (callerId === undefined ? new Response('not found', { status: 404 }) : await this.#handlerFor(callerId).fetch(request))
    res.writeHead(response.status, Object.fromEntries(response.headers))
    if (response.body === null) {
      res.end()
      return
    }
    Readable.fromWeb(response.body as WebReadableStream<Uint8Array>).pipe(res)
  }
}
