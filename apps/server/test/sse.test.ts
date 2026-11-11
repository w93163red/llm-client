import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionView, TranscriptEvent } from '@mishu/protocol'
import type { MishuServer } from '../src/index.ts'
import { api, readFrames, removeDir, startServer, tempDir, waitFor } from './helpers.ts'
import type { Frame } from './helpers.ts'

let dir = ''
const servers: MishuServer[] = []

beforeEach(async () => {
  dir = await tempDir()
})
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
  await removeDir(dir)
})

async function start(heartbeatMs?: number): Promise<MishuServer> {
  const server = await startServer(dir, heartbeatMs === undefined ? {} : { heartbeatMs })
  servers.push(server)
  return server
}

async function stop(server: MishuServer): Promise<void> {
  servers.splice(servers.indexOf(server), 1)
  await server.close()
}

async function sessionWithTurn(server: MishuServer, text = 'pong'): Promise<string> {
  const created = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work' })
  const { id } = SessionView.parse(created.json)
  await promptAndWait(server, id, text)
  return id
}

async function promptAndWait(server: MishuServer, id: string, text: string): Promise<void> {
  await api(server, 'POST', `/api/sessions/${id}/prompt`, { text })
  await waitFor(async () => {
    const { json } = await api(server, 'GET', '/api/sessions')
    return (json as { sessions: { id: string; status: string }[] }).sessions.find((s) => s.id === id)?.status === 'idle'
  }, 'idle')
}

const synced = (frames: readonly Frame[]) => frames.some((f) => f.event === 'synced')
const eventFrames = (frames: readonly Frame[]) => frames.filter((f) => f.id !== undefined)
const seqOf = (frame: Frame) => TranscriptEvent.parse(JSON.parse(frame.data ?? 'null')).seq
const cursorOf = (frame: Frame) => frame.id ?? ''

describe('SSE event stream', () => {
  it('sends the whole history as plain id+data frames, then synced', async () => {
    const server = await start()
    const id = await sessionWithTurn(server)

    const frames = await readFrames(server, `/api/sessions/${id}/events`, synced)

    const events = eventFrames(frames)
    expect(events.map(seqOf)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(events.map(cursorOf)).toEqual([1, 2, 3, 4, 5, 6, 7].map((n) => `${server.epoch}.${String(n)}`))
    expect(frames.at(-1)).toEqual({ event: 'synced', data: `{"cursor":"${server.epoch}.7"}` })
    expect(frames.some((f) => f.event === 'reset')).toBe(false)
    expect(TranscriptEvent.parse(JSON.parse(events[0]?.data ?? 'null'))).toMatchObject({ kind: 'user', text: 'pong' })
  })

  it('resumes after a cut taken mid-turn with Last-Event-ID: no gap and no duplicate seq', async () => {
    const server = await start()
    const created = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work' })
    const { id } = SessionView.parse(created.json)
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'slow' })

    const firstPart = await readFrames(server, `/api/sessions/${id}/events`, (f) => eventFrames(f).length >= 4)
    const seen = eventFrames(firstPart)
    expect(seen.map(seqOf)).toEqual([1, 2, 3, 4])

    await waitFor(async () => {
      const { json } = await api(server, 'GET', '/api/sessions')
      return (json as { sessions: { status: string }[] }).sessions[0]?.status === 'idle'
    }, 'the slow turn to end')
    const rest = await readFrames(server, `/api/sessions/${id}/events`, synced, { 'last-event-id': cursorOf(seen.at(-1) ?? {}) })
    const everything = eventFrames(await readFrames(server, `/api/sessions/${id}/events`, synced))

    expect(rest.some((f) => f.event === 'reset')).toBe(false)
    expect(everything.length).toBeGreaterThan(12)
    expect([...seen, ...eventFrames(rest)].map(seqOf)).toEqual(everything.map(seqOf))
    expect(everything.map(seqOf)).toEqual(Array.from({ length: everything.length }, (_, i) => i + 1))
  })

  it('streams live events after synced, and keeps going across a cut taken mid-turn', async () => {
    const server = await start()
    const created = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work' })
    const { id } = SessionView.parse(created.json)

    const reading = readFrames(server, `/api/sessions/${id}/events`, (f) => eventFrames(f).some((x) => x.data?.includes('"stopReason":"end_turn"') === true))
    await new Promise((resolve) => setTimeout(resolve, 100))
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'pong' })
    const frames = await reading

    expect(frames[0]).toEqual({ event: 'synced', data: `{"cursor":"${server.epoch}.0"}` })
    expect(eventFrames(frames).map(seqOf)).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('lets Last-Event-ID win over ?after', async () => {
    const server = await start()
    const id = await sessionWithTurn(server)

    const frames = await readFrames(server, `/api/sessions/${id}/events?after=${server.epoch}.0`, synced, {
      'last-event-id': `${server.epoch}.5`,
    })

    expect(eventFrames(frames).map(seqOf)).toEqual([6, 7])
  })

  it('reads ?after when there is no header', async () => {
    const server = await start()
    const id = await sessionWithTurn(server)
    const frames = await readFrames(server, `/api/sessions/${id}/events?after=${server.epoch}.6`, synced)
    expect(eventFrames(frames).map(seqOf)).toEqual([7])
  })

  it('sends reset, then the full history, then synced for a cursor from before a server restart', async () => {
    const first = await start()
    const id = await sessionWithTurn(first)
    const before = eventFrames(await readFrames(first, `/api/sessions/${id}/events`, synced))
    const oldCursor = cursorOf(before[3] ?? {})
    await stop(first)

    const second = await start()
    expect(second.epoch).not.toBe(first.epoch)
    const frames = await readFrames(second, `/api/sessions/${id}/events`, synced, { 'last-event-id': oldCursor })

    expect(frames[0]).toEqual({ event: 'reset', data: '{"reason":"stale-epoch"}' })
    expect(eventFrames(frames).map(seqOf)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(eventFrames(frames).map(cursorOf)[0]).toBe(`${second.epoch}.1`)
    expect(frames.at(-1)).toEqual({ event: 'synced', data: `{"cursor":"${second.epoch}.7"}` })
  })

  it('resets for a cursor beyond the last event, and for a malformed one', async () => {
    const server = await start()
    const id = await sessionWithTurn(server)

    const beyond = await readFrames(server, `/api/sessions/${id}/events`, synced, { 'last-event-id': `${server.epoch}.99` })
    const malformed = await readFrames(server, `/api/sessions/${id}/events`, synced, { 'last-event-id': 'garbage' })

    expect(beyond[0]).toEqual({ event: 'reset', data: '{"reason":"out-of-range"}' })
    expect(eventFrames(beyond).length).toBe(7)
    expect(malformed[0]).toEqual({ event: 'reset', data: '{"reason":"malformed"}' })
    expect(eventFrames(malformed).length).toBe(7)
  })

  it('sends a heartbeat comment on the heartbeat interval', async () => {
    const server = await start(40)
    const id = await sessionWithTurn(server)
    const frames = await readFrames(server, `/api/sessions/${id}/events`, (f) => f.some((x) => x.comment === 'heartbeat'))
    expect(frames.at(-1)).toEqual({ comment: 'heartbeat' })
  })

  it('answers with event-stream headers', async () => {
    const server = await start()
    const id = await sessionWithTurn(server)
    const controller = new AbortController()
    const response = await fetch(`${server.url}/api/sessions/${id}/events`, { signal: controller.signal })
    controller.abort()
    expect(response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8')
    expect(response.headers.get('cache-control')).toBe('no-cache, no-transform')
    expect(response.headers.get('x-accel-buffering')).toBe('no')
  })
})
