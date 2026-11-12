import { TerminalInfo, TerminalServerControl, TerminalsResponse, TerminalTicketResponse } from '@mishu/protocol'
import type { CreateTerminalRequest, TerminalExit } from '@mishu/protocol'

export interface TerminalHandlers {
  onOutput(bytes: Uint8Array): void
  onSynced(cursor: number): void
  onExit(exit: TerminalExit): void
  onClosed(reason: 'terminal-closed' | 'lost'): void
}

export interface TerminalConnection {
  input(bytes: Uint8Array): void
  resize(cols: number, rows: number): void
  close(): void
}

export interface TerminalApi {
  list(sessionId: string): Promise<TerminalInfo[]>
  create(sessionId: string, size: CreateTerminalRequest): Promise<TerminalInfo>
  close(terminalId: string): Promise<void>
  connect(terminalId: string, cursor: number | undefined, handlers: TerminalHandlers): Promise<TerminalConnection>
}

export type Send = (path: string, method: 'GET' | 'POST' | 'DELETE', body?: unknown) => Promise<unknown>

const NORMAL_CLOSE = 1000

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function socketUrl(terminalId: string, ticket: string, cursor: number | undefined): string {
  const url = new URL(`/api/terminals/${encodeURIComponent(terminalId)}/connect`, window.location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('ticket', ticket)
  if (cursor !== undefined) url.searchParams.set('cursor', String(cursor))
  return url.toString()
}

export function createHttpTerminalApi(send: Send): TerminalApi {
  const sessionPath = (id: string) => `/api/sessions/${encodeURIComponent(id)}/terminals`
  return {
    list: async (sessionId) => TerminalsResponse.parse(await send(sessionPath(sessionId), 'GET')).terminals,
    create: async (sessionId, size) => TerminalInfo.parse(await send(sessionPath(sessionId), 'POST', size)),
    close: async (terminalId) => { await send(`/api/terminals/${encodeURIComponent(terminalId)}`, 'DELETE') },
    async connect(terminalId, cursor, handlers) {
      const { ticket } = TerminalTicketResponse.parse(await send(`/api/terminals/${encodeURIComponent(terminalId)}/ticket`, 'POST', {}))
      const socket = new WebSocket(socketUrl(terminalId, ticket, cursor))
      socket.binaryType = 'arraybuffer'
      await new Promise<void>((resolve, reject) => {
        socket.addEventListener('open', () => { resolve() }, { once: true })
        socket.addEventListener('error', () => { reject(new Error('could not open the terminal connection')) }, { once: true })
      })
      socket.addEventListener('message', (message: MessageEvent<string | ArrayBuffer>) => {
        if (typeof message.data !== 'string') {
          handlers.onOutput(new Uint8Array(message.data))
          return
        }
        const control = TerminalServerControl.safeParse(parseJson(message.data))
        if (!control.success) return
        if (control.data.type === 'synced') handlers.onSynced(control.data.cursor)
        else handlers.onExit(control.data.exit)
      })
      socket.addEventListener('close', (event) => { handlers.onClosed(event.code === NORMAL_CLOSE ? 'terminal-closed' : 'lost') })
      return {
        input: (bytes) => {
          if (socket.readyState === WebSocket.OPEN) socket.send(new Uint8Array(bytes))
        },
        resize: (cols, rows) => {
          if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'resize', cols, rows }))
        },
        close: () => { socket.close(NORMAL_CLOSE) },
      }
    },
  }
}
