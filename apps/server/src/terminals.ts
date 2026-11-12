import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { SessionError } from '@mishu/acp-runtime'
import type { SessionService } from '@mishu/acp-runtime'
import { CreateTerminalRequest, TerminalAttachQuery, TerminalClientControl } from '@mishu/protocol'
import type { OkResponse, TerminalServerControl, TerminalsResponse, TerminalTicketResponse } from '@mishu/protocol'
import { TerminalError } from '@mishu/terminal'
import type { TerminalService } from '@mishu/terminal'
import { WebSocketServer } from 'ws'
import type { WebSocket } from 'ws'
import { HttpError, readJson, sendJson } from './http.ts'
import { loopbackRejection } from './loopback.ts'
import type { RouteContext, Router } from './router.ts'

const OK: OkResponse = { ok: true }
const OUTPUT_BATCH_MS = 5
const REPLAY_FRAME_BYTES = 64 * 1024
const MAX_CLIENT_FRAME_BYTES = 1024 * 1024
const MAX_BUFFERED_BYTES = 16 * 1024 * 1024
const CONNECT_PATH = /^\/api\/terminals\/([^/]+)\/connect$/

export interface TerminalRoutes {
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void
  close(): Promise<void>
}

function toHttpError(error: unknown): unknown {
  if (error instanceof TerminalError || error instanceof SessionError) return new HttpError(error.code, error.message)
  return error
}

function frames(chunks: readonly Buffer[]): Buffer[] {
  const out: Buffer[] = []
  for (const chunk of chunks) {
    for (let at = 0; at < chunk.length; at += REPLAY_FRAME_BYTES) out.push(chunk.subarray(at, at + REPLAY_FRAME_BYTES))
  }
  return out
}

function sendControl(ws: WebSocket, control: TerminalServerControl): void {
  ws.send(JSON.stringify(control))
}

function refuse(socket: Duplex, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

export function registerTerminalRoutes(
  router: Router,
  options: { readonly terminals: TerminalService; readonly sessions: SessionService; readonly enabled: boolean },
): TerminalRoutes {
  const { terminals, sessions, enabled } = options
  const sockets = new Set<WebSocket>()
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_FRAME_BYTES })

  const rejection = (req: IncomingMessage): string | null =>
    enabled ? loopbackRejection(req) : 'terminals are off because this server listens beyond loopback'

  const handle = (run: (ctx: RouteContext, res: ServerResponse) => void | Promise<void>) =>
    async (ctx: RouteContext, res: ServerResponse): Promise<void> => {
      const rejected = rejection(ctx.req)
      if (rejected !== null) throw new HttpError('forbidden', rejected)
      try {
        await run(ctx, res)
      } catch (error) {
        throw toHttpError(error)
      }
    }

  router.add('POST', '/api/sessions/:id/terminals', handle(async ({ req, params }, res) => {
    const size = await readJson(req, CreateTerminalRequest)
    sendJson(res, 201, terminals.create(params['id'] ?? '', size))
  }))
  router.add('GET', '/api/sessions/:id/terminals', handle(({ params }, res) => {
    const id = params['id'] ?? ''
    if (!sessions.get(id)) throw new HttpError('not-found', `no session ${id}`)
    const body: TerminalsResponse = { terminals: terminals.list(id) }
    sendJson(res, 200, body)
  }))
  router.add('DELETE', '/api/terminals/:tid', handle(async ({ params }, res) => {
    const id = params['tid'] ?? ''
    if (!(await terminals.kill(id))) throw new HttpError('not-found', `no terminal ${id}`)
    sendJson(res, 200, OK)
  }))
  router.add('POST', '/api/terminals/:tid/ticket', handle(({ params }, res) => {
    const body: TerminalTicketResponse = { ticket: terminals.issueTicket(params['tid'] ?? '') }
    sendJson(res, 200, body)
  }))

  function attach(ws: WebSocket, id: string, cursor: number | undefined): void {
    let pending: Buffer[] = []
    let timer: NodeJS.Timeout | undefined
    const flush = () => {
      timer = undefined
      if (pending.length === 0) return
      ws.send(Buffer.concat(pending))
      pending = []
      if (ws.bufferedAmount > MAX_BUFFERED_BYTES) ws.close(1013, 'client is too slow')
    }
    const attached = terminals.attach(id, cursor, {
      onOutput(chunk) {
        pending.push(chunk)
        timer ??= setTimeout(flush, OUTPUT_BATCH_MS)
      },
      onExit(exit) {
        clearTimeout(timer)
        flush()
        sendControl(ws, { type: 'exit', exit })
      },
      onClosed() {
        clearTimeout(timer)
        ws.close(1000, 'terminal closed')
      },
    })
    for (const frame of frames(attached.replay.chunks)) ws.send(frame)
    sendControl(ws, { type: 'synced', from: attached.replay.from, cursor: attached.cursor })
    if (attached.exit) sendControl(ws, { type: 'exit', exit: attached.exit })
    ws.on('message', (data, isBinary) => {
      const bytes = Buffer.isBuffer(data) ? data : Buffer.concat(Array.isArray(data) ? data : [Buffer.from(data)])
      if (isBinary) {
        terminals.write(id, bytes)
        return
      }
      let json: unknown
      try {
        json = JSON.parse(bytes.toString('utf8'))
      } catch {
        return
      }
      const resize = TerminalClientControl.safeParse(json)
      if (resize.success) terminals.resize(id, resize.data.cols, resize.data.rows)
    })
    ws.once('close', () => {
      clearTimeout(timer)
      attached.detach()
      sockets.delete(ws)
    })
  }

  return {
    upgrade(req, socket, head) {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const id = CONNECT_PATH.exec(url.pathname)?.[1]
      if (id === undefined) {
        refuse(socket, '404 Not Found')
        return
      }
      if (rejection(req) !== null) {
        refuse(socket, '403 Forbidden')
        return
      }
      const query = TerminalAttachQuery.safeParse({
        ticket: url.searchParams.get('ticket'),
        ...(url.searchParams.has('cursor') ? { cursor: url.searchParams.get('cursor') } : {}),
      })
      if (!query.success) {
        refuse(socket, '401 Unauthorized')
        return
      }
      const terminalId = decodeURIComponent(id)
      if (!terminals.redeemTicket(query.data.ticket, terminalId)) {
        refuse(socket, '401 Unauthorized')
        return
      }
      if (terminals.get(terminalId) === undefined) {
        refuse(socket, '404 Not Found')
        return
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        sockets.add(ws)
        attach(ws, terminalId, query.data.cursor)
      })
    },
    async close() {
      for (const ws of sockets) ws.terminate()
      sockets.clear()
      wss.close()
      await terminals.dispose()
    },
  }
}
