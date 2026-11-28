import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MishuServer } from '../src/index.ts'
import { api, removeDir, startServer, tempDir, waitFor } from './helpers.ts'

const CANNOT_STEER = (dataDir: string): NodeJS.ProcessEnv => ({ ...process.env, HOME: join(dataDir, 'home'), CLAUDE_CONFIG_DIR: join(dataDir, 'home', '.claude'), PI_CODING_AGENT_DIR: join(dataDir, 'home', '.pi', 'agent'), MISHU_DEV_FAKE_AGENT: '1', MISHU_FAKE_NO_STEERING: '1' })

let dir = ''
let server: MishuServer | undefined

beforeEach(async () => {
  dir = await tempDir()
})
afterEach(async () => {
  await server?.close()
  server = undefined
  await removeDir(dir)
})

interface QueuedView {
  readonly id: string
  readonly text: string
}

async function runningSession(running: MishuServer): Promise<string> {
  const created = await api(running, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work' })
  const { id } = created.json as { id: string }
  expect((await api(running, 'POST', `/api/sessions/${id}/prompt`, { text: 'slow' })).status).toBe(202)
  await waitFor(async () => (await sessionOf(running, id)).status === 'running', 'the turn to run')
  return id
}

async function sessionOf(running: MishuServer, id: string) {
  const list = (await api(running, 'GET', '/api/sessions')).json as { sessions: { id: string; status: string; unsent: QueuedView[] }[] }
  const found = list.sessions.find((s) => s.id === id)
  if (!found) throw new Error('no session')
  return found
}

const userTexts = async (id: string): Promise<string[]> => {
  const lines = (await readFile(join(dir, 'sessions', `${id}.events.jsonl`), 'utf8')).split('\n').filter((line) => line !== '')
  return lines.map((line) => JSON.parse(line) as { kind: string; text?: string }).flatMap((event) => (event.kind === 'user' && event.text !== undefined ? [event.text] : []))
}

describe('POST /api/sessions/:id/prompt while a turn runs', () => {
  it('answers 202 with the queued message, lists it in the session, and sends it after the turn', async () => {
    server = await startServer(dir, { env: CANNOT_STEER(dir) })
    const id = await runningSession(server)

    const queued = await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'pong' })

    expect(queued.status).toBe(202)
    expect(queued.json).toMatchObject({ ok: true, queued: { text: 'pong' } })
    expect((await sessionOf(server, id)).unsent).toMatchObject([{ text: 'pong' }])
    await waitFor(async () => (await sessionOf(server as MishuServer, id)).unsent.length === 0 && (await sessionOf(server as MishuServer, id)).status === 'idle', 'the queue to drain')
    await waitFor(async () => (await userTexts(id)).join('|') === 'slow|pong', 'the queued message in the log')
  })

  it('answers 202 without a queued message when the session is idle', async () => {
    server = await startServer(dir, { env: CANNOT_STEER(dir) })
    const created = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work' })
    const { id } = created.json as { id: string }

    const sent = await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'pong' })

    expect(sent.status).toBe(202)
    expect(sent.json).toEqual({ ok: true })
  })

  it('edits and removes a queued message, and answers 404 with the reason once it is gone', async () => {
    server = await startServer(dir, { env: CANNOT_STEER(dir) })
    const id = await runningSession(server)
    const first = ((await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'first' })).json as { queued: QueuedView }).queued
    const second = ((await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'second' })).json as { queued: QueuedView }).queued

    const edited = await api(server, 'POST', `/api/sessions/${id}/queue/${first.id}`, { text: 'first, changed' })
    const removed = await api(server, 'DELETE', `/api/sessions/${id}/queue/${second.id}`)
    const again = await api(server, 'DELETE', `/api/sessions/${id}/queue/${second.id}`)
    const blank = await api(server, 'POST', `/api/sessions/${id}/queue/${first.id}`, { text: '   ' })

    expect(edited.status).toBe(200)
    expect(removed.status).toBe(200)
    expect(again.status).toBe(404)
    expect(again.json).toMatchObject({ error: { code: 'not-found', message: 'that message is no longer queued: it was already sent or removed' } })
    expect(blank.status).toBe(400)
    expect((await sessionOf(server, id)).unsent).toMatchObject([{ text: 'first, changed' }])
    await waitFor(async () => (await sessionOf(server as MishuServer, id)).unsent.length === 0, 'the queue to drain')
    await waitFor(async () => (await sessionOf(server as MishuServer, id)).status === 'idle', 'the last turn to end')
    await waitFor(async () => (await userTexts(id)).join('|') === 'slow|first, changed', 'only the changed message in the log')
  }, 20_000)

  it('pauses the queue at Stop, and POST resume-queue sends it; resuming an empty queue answers 404', async () => {
    server = await startServer(dir, { env: CANNOT_STEER(dir) })
    const id = await runningSession(server)
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'after the stop' })

    expect((await api(server, 'POST', `/api/sessions/${id}/cancel`)).status).toBe(200)

    await new Promise((resolve) => setTimeout(resolve, 800))
    const paused = (await api(server, 'GET', '/api/sessions')).json as { sessions: { id: string; status: string; queuePaused?: boolean; unsent: QueuedView[] }[] }
    expect(paused.sessions.find((x) => x.id === id)).toMatchObject({ status: 'idle', queuePaused: true, unsent: [{ text: 'after the stop' }] })
    expect((await api(server, 'POST', `/api/sessions/${id}/resume-queue`)).status).toBe(200)
    await waitFor(async () => (await userTexts(id)).join('|') === 'slow|after the stop', 'the resumed message in the log')
    await waitFor(async () => (await sessionOf(server as MishuServer, id)).status === 'idle', 'the resumed turn to end')
    const empty = await api(server, 'POST', `/api/sessions/${id}/resume-queue`)
    expect(empty.status).toBe(404)
    expect(empty.json).toMatchObject({ error: { code: 'not-found', message: 'no message is waiting in the queue' } })
  }, 20_000)

  it('answers 400 for a prompt with nothing in it', async () => {
    server = await startServer(dir, { env: CANNOT_STEER(dir) })
    const id = await runningSession(server)
    expect((await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: '  ' })).status).toBe(400)
  })
})
