import type { IncomingMessage, ServerResponse } from 'node:http'
import { formatCursor, resolveCursor } from '@mishu/protocol'
import type { Epoch, ResetFrame, SyncedFrame, TranscriptEvent } from '@mishu/protocol'

export const BACKLOG_LIMIT_BYTES = 16 * 1024 * 1024

export interface EventSource {
  lastSeq(): number
  history(afterSeq: number): readonly TranscriptEvent[]
  subscribe(listener: (events: readonly TranscriptEvent[]) => void): () => void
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

// Where a client starts reading. The Last-Event-ID header wins over `after`.
function startOf(req: IncomingMessage, url: URL, epoch: Epoch, lastSeq: number): { afterSeq: number; reset: ResetFrame | null } {
  const header = req.headers['last-event-id']
  const raw = (Array.isArray(header) ? header[0] : header) || url.searchParams.get('after')
  if (!raw) return { afterSeq: 0, reset: null }
  const resolved = resolveCursor(raw, epoch)
  if (resolved.kind === 'reset') return { afterSeq: 0, reset: { reason: resolved.reason } }
  if (resolved.afterSeq > lastSeq) return { afterSeq: 0, reset: { reason: 'out-of-range' } }
  return { afterSeq: resolved.afterSeq, reset: null }
}

// Returns a function that ends the stream.
export function serveEvents(req: IncomingMessage, res: ServerResponse, url: URL, source: EventSource, options: SseOptions): () => void {
  const { epoch, heartbeatMs } = options
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  })
  res.flushHeaders()

  const send = (frame: string) => {
    // A reader that cannot keep up is cut; it resumes by cursor.
    if (res.writableLength > BACKLOG_LIMIT_BYTES) {
      res.destroy()
      return
    }
    res.write(frame)
  }

  // Snapshot and subscription happen in one tick, so no event falls between them.
  const lastSeq = source.lastSeq()
  const { afterSeq, reset } = startOf(req, url, epoch, lastSeq)
  if (reset) send(namedFrame('reset', reset))
  for (const event of source.history(afterSeq)) send(eventFrame(epoch, event))
  send(namedFrame('synced', { cursor: formatCursor({ epoch, seq: lastSeq }) }))
  const unsubscribe = source.subscribe((events) => {
    for (const event of events) send(eventFrame(epoch, event))
  })
  const heartbeat = setInterval(() => {
    send(': heartbeat\n\n')
  }, heartbeatMs)

  const stop = () => {
    clearInterval(heartbeat)
    unsubscribe()
  }
  res.once('close', stop)
  return () => {
    stop()
    res.end()
  }
}
