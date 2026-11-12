import type { IncomingMessage, ServerResponse } from 'node:http'
import { formatCursor, resolveCursor } from '@mishu/protocol'
import type { Epoch, ResetFrame, SyncedFrame, TranscriptEvent } from '@mishu/protocol'

export const BACKLOG_LIMIT_BYTES = 16 * 1024 * 1024

export interface EventAttachment {
  readonly snapshot: readonly TranscriptEvent[]
  detach(): void
}

export interface EventSource {
  attach(listener: (events: readonly TranscriptEvent[]) => void): EventAttachment
}

export interface SseOptions {
  readonly epoch: Epoch
  readonly heartbeatMs: number
}

function eventFrame(epoch: Epoch, event: TranscriptEvent): string {
  return `id: ${formatCursor({ epoch, seq: event.seq })}\ndata: ${JSON.stringify(event)}\n\n`
}

function namedFrame(name: 'reset' | 'synced', data: ResetFrame | SyncedFrame): string {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
}

function startOf(req: IncomingMessage, url: URL, epoch: Epoch, lastSeq: number): { afterSeq: number; reset: ResetFrame | null } {
  const header = req.headers['last-event-id']
  const raw = (Array.isArray(header) ? header[0] : header) || url.searchParams.get('after')
  if (!raw) return { afterSeq: 0, reset: null }
  const resolved = resolveCursor(raw, epoch)
  if (resolved.kind === 'reset') return { afterSeq: 0, reset: { reason: resolved.reason } }
  if (resolved.afterSeq > lastSeq) return { afterSeq: 0, reset: { reason: 'out-of-range' } }
  return { afterSeq: resolved.afterSeq, reset: null }
}

export interface EventStream {
  readonly send: (frame: string) => void
  readonly end: (detach: () => void) => () => void
}

export function openEventStream(res: ServerResponse, heartbeatMs: number): EventStream {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  })
  res.flushHeaders()

  const send = (frame: string) => {
    if (res.writableLength > BACKLOG_LIMIT_BYTES) {
      res.destroy()
      return
    }
    res.write(frame)
  }
  const heartbeat = setInterval(() => {
    send(': heartbeat\n\n')
  }, heartbeatMs)
  return {
    send,
    end(detach) {
      const stop = () => {
        clearInterval(heartbeat)
        detach()
      }
      res.once('close', stop)
      return () => {
        stop()
        res.end()
      }
    },
  }
}

export function serveEvents(req: IncomingMessage, res: ServerResponse, url: URL, source: EventSource, options: SseOptions): () => void {
  const { epoch, heartbeatMs } = options
  const { send, end } = openEventStream(res, heartbeatMs)

  const attachment = source.attach((events) => {
    for (const event of events) send(eventFrame(epoch, event))
  })
  const { snapshot } = attachment
  const lastSeq = snapshot.at(-1)?.seq ?? 0
  const { afterSeq, reset } = startOf(req, url, epoch, lastSeq)
  if (reset) send(namedFrame('reset', reset))
  for (const event of snapshot) if (event.seq > afterSeq) send(eventFrame(epoch, event))
  send(namedFrame('synced', { cursor: formatCursor({ epoch, seq: lastSeq }) }))
  return end(() => { attachment.detach() })
}
