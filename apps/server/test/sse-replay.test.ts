import { request, createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { Epoch } from '@mishu/protocol'
import type { TranscriptEvent } from '@mishu/protocol'
import { BACKLOG_LIMIT_BYTES, acceptsGzip, serveEvents } from '../src/sse.ts'
import { waitFor } from './helpers.ts'

const epoch = Epoch.parse('0a0b0c0d')
const servers: Server[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  }
})

function bigEvent(seq: number, bytes: number): TranscriptEvent {
  return { seq, ts: '2026-01-01T00:00:00.000Z', kind: 'assistant', messageId: `m${String(seq)}`, text: 'x'.repeat(bytes) }
}

function eventsOf(count: number, bytes: number, from = 1): TranscriptEvent[] {
  return Array.from({ length: count }, (_, i) => bigEvent(from + i, bytes))
}

class FakeSource {
  readonly snapshot: TranscriptEvent[]
  detached = 0
  #listener: ((events: readonly TranscriptEvent[]) => void) | null = null

  constructor(snapshot: TranscriptEvent[]) {
    this.snapshot = snapshot
  }

  attach(listener: (events: readonly TranscriptEvent[]) => void) {
    this.#listener = listener
    return {
      snapshot: this.snapshot,
      detach: () => {
        this.detached += 1
      },
    }
  }

  push(events: readonly TranscriptEvent[]): void {
    this.#listener?.(events)
  }
}

async function serve(source: FakeSource, extra: { backlogLimitBytes?: number; compactAboveEvents?: number } = {}): Promise<string> {
  const server = createServer((req, res) => {
    serveEvents(req, res, new URL(req.url ?? '/', 'http://localhost'), source, {
      epoch,
      heartbeatMs: 60_000,
      ...extra,
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`
}

interface Read {
  readonly bodies: Map<number, TranscriptEvent>
  readonly seqs: number[]
  readonly names: string[]
  readonly headers: Headers
}

async function read(url: string, until: (read: Read) => boolean, headers: Record<string, string> = {}, onSynced: () => void = () => undefined): Promise<Read> {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, 20_000)
  const response = await fetch(url, { headers, signal: controller.signal })
  if (response.body === null) throw new Error('no body')
  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader()
  const decoder = new TextDecoder()
  const out: Read = { bodies: new Map(), seqs: [], names: [], headers: response.headers }
  let buffer = ''
  try {
    while (!until(out)) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let cut = buffer.indexOf('\n\n')
      while (cut !== -1) {
        const frame = buffer.slice(0, cut)
        buffer = buffer.slice(cut + 2)
        const id = /^id: \S+\.(\d+)$/m.exec(frame)
        if (id?.[1] !== undefined) {
          out.seqs.push(Number(id[1]))
          out.bodies.set(Number(id[1]), JSON.parse(/^data: (.*)$/m.exec(frame)?.[1] ?? 'null') as TranscriptEvent)
        }
        const name = /^event: (\S+)$/m.exec(frame)
        if (name?.[1] !== undefined) out.names.push(`${name[1]}@${String(out.seqs.length)}`)
        if (name?.[1] === 'synced') onSynced()
        cut = buffer.indexOf('\n\n')
      }
    }
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
  return out
}

const synced = (r: Read) => r.names.some((n) => n.startsWith('synced'))
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const IDENTITY = { 'accept-encoding': 'identity' }

describe('SSE replay of a snapshot larger than the backlog limit', () => {
  const count = 22
  const bytes = 1024 * 1024
  it('is larger than the limit this test is about', () => {
    expect(count * bytes).toBeGreaterThan(BACKLOG_LIMIT_BYTES)
  })

  it('delivers every event and synced to a client that reads, uncompressed', async () => {
    const url = await serve(new FakeSource(eventsOf(count, bytes)))
    const got = await read(url, synced, IDENTITY)
    expect(got.headers.get('content-encoding')).toBeNull()
    expect(got.seqs).toEqual(range(1, count))
    expect(got.names).toEqual([`synced@${String(count)}`])
  })

  it('delivers every event and synced to a client that reads, gzip', async () => {
    const url = await serve(new FakeSource(eventsOf(count, bytes)))
    const got = await read(url, synced, { 'accept-encoding': 'gzip' })
    expect(got.headers.get('content-encoding')).toBe('gzip')
    expect(got.headers.get('vary')).toBe('Accept-Encoding')
    expect(got.headers.get('cache-control')).toBe('no-cache, no-transform')
    expect(got.headers.get('x-accel-buffering')).toBe('no')
    expect(got.seqs).toEqual(range(1, count))
    expect(got.names).toEqual([`synced@${String(count)}`])
  })

  it('resumes after a cursor with exactly the events after it', async () => {
    const url = await serve(new FakeSource(eventsOf(count, bytes)))
    const got = await read(url, synced, { ...IDENTITY, 'last-event-id': `${epoch}.17` })
    expect(got.seqs).toEqual(range(18, count))
    expect(got.names).toEqual([`synced@${String(count - 17)}`])
  })
})

describe('SSE live events', () => {
  it('queues events that arrive during the replay and sends them after synced in seq order', async () => {
    const source = new FakeSource(eventsOf(8, 1024 * 1024))
    const url = await serve(source)
    const response = await fetch(url, { headers: IDENTITY })
    if (response.body === null) throw new Error('no body')
    const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader()
    source.push([bigEvent(9, 10), bigEvent(10, 10)])
    source.push([bigEvent(11, 10)])
    const decoder = new TextDecoder()
    let text = ''
    while (!text.includes('id: 0a0b0c0d.11')) {
      const { done, value } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
    await reader.cancel()
    const order = [...text.matchAll(/^(?:id: \S+\.(\d+)|event: (synced))$/gm)].map((m) => m[1] ?? m[2])
    expect(order).toEqual([...range(1, 8).map(String), 'synced', '9', '10', '11'])
  })

  it('flushes a live event through gzip at once, without waiting for the stream to end', async () => {
    const source = new FakeSource(eventsOf(3, 100))
    const url = await serve(source)
    const got = await read(url, (r) => r.seqs.includes(4), { 'accept-encoding': 'gzip' }, () => { source.push([bigEvent(4, 100)]) })
    expect(got.seqs).toEqual([1, 2, 3, 4])
  })

  it('drops a live client that stops reading once its backlog passes the limit', async () => {
    const source = new FakeSource(eventsOf(2, 100))
    const url = await serve(source, { backlogLimitBytes: 256 * 1024 })
    const req = request(url, { headers: IDENTITY })
    const opened = new Promise<void>((resolve) => {
      req.once('response', (res) => {
        res.pause()
        resolve()
      })
    })
    req.on('error', () => undefined)
    req.end()
    await opened
    await new Promise((resolve) => setTimeout(resolve, 100))
    for (let i = 0; i < 400; i++) source.push([bigEvent(3 + i, 64 * 1024)])
    await waitFor(() => Promise.resolve(source.detached > 0), 'the stalled client to be dropped')
    req.destroy()
  })

  it('drops a client whose queue of live events during the replay passes the limit', async () => {
    const source = new FakeSource(eventsOf(40, 1024 * 1024))
    const url = await serve(source, { backlogLimitBytes: 4 * 1024 * 1024 })
    const req = request(url, { headers: IDENTITY })
    const opened = new Promise<void>((resolve) => {
      req.once('response', (res) => {
        res.pause()
        resolve()
      })
    })
    req.on('error', () => undefined)
    req.end()
    await opened
    for (let i = 0; i < 6; i++) source.push([bigEvent(41 + i, 1024 * 1024)])
    await waitFor(() => Promise.resolve(source.detached > 0), 'the held queue to pass the limit')
    req.destroy()
  })

  it('stops replaying and detaches when the client leaves mid-replay', async () => {
    const source = new FakeSource(eventsOf(30, 1024 * 1024))
    const url = await serve(source)
    const response = await fetch(url, { headers: IDENTITY })
    const reader = response.body?.getReader()
    await reader?.read()
    await reader?.cancel()
    await waitFor(() => Promise.resolve(source.detached > 0), 'detach after the client left')
    expect(source.detached).toBe(1)
  })
})

const at = (seq: number) => ({ seq, ts: '2026-01-01T00:00:00.000Z' })
const update = (seq: number, data: string): TranscriptEvent => ({ ...at(seq), kind: 'tool.update', toolCallId: 't', status: 'in_progress', content: [], terminal: { id: 't', data } })
const delta = (seq: number, text: string): TranscriptEvent => ({ ...at(seq), kind: 'assistant.delta', messageId: 'm', text })
const usage = (seq: number): TranscriptEvent => ({ ...at(seq), kind: 'usage', used: seq, size: 100 })
const run = (): TranscriptEvent[] => [
  { ...at(1), kind: 'tool.start', toolCallId: 't', title: 'Run', toolKind: 'execute' },
  update(2, 'a'),
  update(3, 'b'),
  update(4, 'c'),
  usage(5),
  delta(6, 'x'),
  delta(7, 'y'),
  delta(8, 'z'),
  usage(9),
  { ...at(10), kind: 'tool.end', toolCallId: 't', ok: true, output: '', fullOutputLength: 0, durationMs: 1 },
]

describe('SSE replay of a long history', () => {
  it('folds superseded events when the replay is longer than the threshold, and keeps the cursor exact', async () => {
    const url = await serve(new FakeSource(run()), { compactAboveEvents: 5 })
    const got = await read(url, synced, IDENTITY)
    expect(got.seqs).toEqual([1, 4, 6, 8, 9, 10])
    expect(got.bodies.get(4)).toMatchObject({ kind: 'tool.update', terminal: { data: 'abc' } })
    expect(got.bodies.get(8)).toMatchObject({ kind: 'assistant.delta', text: 'yz' })
    expect(got.names).toEqual(['synced@6'])
  })

  it('sends every event as it is when the replay is no longer than the threshold', async () => {
    const url = await serve(new FakeSource(run()), { compactAboveEvents: 10 })
    const got = await read(url, synced, IDENTITY)
    expect(got.seqs).toEqual(range(1, 10))
  })

  it('folds only what comes after the cursor, and starts with the first event after it', async () => {
    const url = await serve(new FakeSource(run()), { compactAboveEvents: 5 })
    const got = await read(url, synced, { ...IDENTITY, 'last-event-id': `${epoch}.2` })
    expect(got.seqs).toEqual([3, 4, 6, 8, 9, 10])
    expect(got.bodies.get(4)).toMatchObject({ terminal: { data: 'c' } })
  })
})

describe('acceptsGzip', () => {
  it.each([
    ['gzip, deflate', true],
    ['deflate, gzip;q=0.5', true],
    ['gzip;q=0', false],
    ['identity', false],
    ['br', false],
    ['x-gzip', true],
    [undefined, false],
  ])('%s -> %s', (header, expected) => {
    expect(acceptsGzip(header)).toBe(expected)
  })
})
