import type { IncomingMessage, ServerResponse } from 'node:http'
import { createGzip } from 'node:zlib'
import type { Gzip } from 'node:zlib'
import { compactReplay, formatCursor, resolveCursor } from '@mishu/protocol'
import type { Epoch, ResetFrame, SyncedFrame, TranscriptEvent } from '@mishu/protocol'

export const BACKLOG_LIMIT_BYTES = 16 * 1024 * 1024

export const COMPACT_ABOVE_EVENTS = 2000

const REPLAY_CHUNK_CHARS = 256 * 1024
const GZIP_LEVEL = 3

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
  readonly backlogLimitBytes?: number
  readonly compactAboveEvents?: number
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

export function acceptsGzip(header: string | undefined): boolean {
  if (header === undefined) return false
  return header.split(',').some((part) => {
    const [name = '', ...params] = part.split(';').map((piece) => piece.trim().toLowerCase())
    if (name !== 'gzip' && name !== 'x-gzip') return false
    const q = params.find((param) => param.startsWith('q='))
    return q === undefined || Number(q.slice(2)) > 0
  })
}

interface EventStream {
  readonly send: (frame: string) => void
  readonly replay: (frames: Iterable<string>) => Promise<boolean>
  readonly end: (detach: () => void) => () => void
}

interface StreamOptions {
  readonly gzip?: boolean
  readonly backlogLimitBytes?: number
}

export function openEventStream(res: ServerResponse, heartbeatMs: number, options: StreamOptions = {}): EventStream {
  const limit = options.backlogLimitBytes ?? BACKLOG_LIMIT_BYTES
  const gzip: Gzip | null = options.gzip === true ? createGzip({ level: GZIP_LEVEL }) : null
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
    ...(gzip === null ? {} : { 'content-encoding': 'gzip', vary: 'Accept-Encoding' }),
  })
  res.flushHeaders()
  gzip?.on('error', () => { res.destroy() })
  gzip?.pipe(res)
  const sink = gzip ?? res
  let flushQueued = false

  const closed = () => res.destroyed || res.writableEnded
  const backlog = () => res.writableLength + (gzip === null ? 0 : gzip.writableLength + gzip.readableLength)
  const write = (data: string): boolean => {
    const accepted = sink.write(data)
    if (gzip !== null && !flushQueued) {
      flushQueued = true
      queueMicrotask(() => {
        flushQueued = false
        if (!gzip.destroyed && !gzip.writableEnded) gzip.flush()
      })
    }
    return accepted
  }
  const send = (frame: string) => {
    if (closed()) return
    if (backlog() > limit) {
      res.destroy()
      return
    }
    write(frame)
  }
  const drained = () =>
    new Promise<boolean>((resolve) => {
      const settle = (open: boolean) => {
        sink.off('drain', onDrain)
        res.off('close', onClose)
        resolve(open)
      }
      const onDrain = () => { settle(true) }
      const onClose = () => { settle(false) }
      sink.once('drain', onDrain)
      res.once('close', onClose)
    })
  const replay = async (frames: Iterable<string>): Promise<boolean> => {
    let chunk = ''
    for (const frame of frames) {
      chunk += frame
      if (chunk.length < REPLAY_CHUNK_CHARS) continue
      if (closed()) return false
      if (!write(chunk) && !(await drained())) return false
      chunk = ''
      await new Promise<void>((resolve) => { setImmediate(resolve) })
    }
    if (closed()) return false
    if (chunk !== '') write(chunk)
    return true
  }
  const heartbeat = setInterval(() => {
    send(': heartbeat\n\n')
  }, heartbeatMs)
  return {
    send,
    replay,
    end(detach) {
      const stop = () => {
        clearInterval(heartbeat)
        detach()
      }
      res.once('close', () => {
        stop()
        gzip?.destroy()
      })
      return () => {
        stop()
        sink.end()
      }
    },
  }
}

export function serveEvents(req: IncomingMessage, res: ServerResponse, url: URL, source: EventSource, options: SseOptions): () => void {
  const { epoch, heartbeatMs } = options
  const limit = options.backlogLimitBytes ?? BACKLOG_LIMIT_BYTES
  const compactAbove = options.compactAboveEvents ?? COMPACT_ABOVE_EVENTS
  const { send, replay, end } = openEventStream(res, heartbeatMs, { gzip: acceptsGzip(req.headers['accept-encoding']), backlogLimitBytes: limit })

  const held: string[] = []
  let heldChars = 0
  let replaying = true
  const attachment = source.attach((events) => {
    for (const event of events) {
      const frame = eventFrame(epoch, event)
      if (!replaying) {
        send(frame)
        continue
      }
      heldChars += frame.length
      if (heldChars > limit) {
        res.destroy()
        return
      }
      held.push(frame)
    }
  })
  const close = end(() => { attachment.detach() })
  const { snapshot } = attachment
  const lastSeq = snapshot.at(-1)?.seq ?? 0
  const { afterSeq, reset } = startOf(req, url, epoch, lastSeq)

  function* history(): Generator<string> {
    if (reset) yield namedFrame('reset', reset)
    const tail = snapshot.filter((candidate) => candidate.seq > afterSeq)
    for (const event of tail.length > compactAbove ? compactReplay(tail) : tail) yield eventFrame(epoch, event)
    yield namedFrame('synced', { cursor: formatCursor({ epoch, seq: lastSeq }) })
  }
  replay(history())
    .then((open) => {
      replaying = false
      if (open) for (const frame of held.splice(0)) send(frame)
    })
    .catch(() => { res.destroy() })
  return close
}
