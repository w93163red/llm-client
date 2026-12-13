import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionView, TranscriptEvent } from '@mishu/protocol'
import type { MishuServer } from '../src/index.ts'
import { api, readFrames, removeDir, startServer, tempDir, waitFor } from './helpers.ts'

let dir = ''
let server: MishuServer

beforeEach(async () => {
  dir = await tempDir()
  server = await startServer(dir, {})
})
afterEach(async () => {
  await server.close()
  await removeDir(dir)
})

const eventsOf = async (id: string) =>
  (await readFrames(server, `/api/sessions/${id}/events`, (frames) => frames.some((f) => f.event === 'synced'))).filter((f) => f.id !== undefined).map((f) => TranscriptEvent.parse(JSON.parse(f.data ?? 'null')))

describe('POST /api/sessions/:id/prompt with a clientMessageId', () => {
  it('writes the user event under the id the client chose, and under a new one when it chose none', async () => {
    const id = SessionView.parse((await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work' })).json).id
    const idle = () => waitFor(async () => ((await api(server, 'GET', '/api/sessions')).json as { sessions: { id: string; status: string }[] }).sessions.find((s) => s.id === id)?.status === 'idle', 'idle')
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'pong', clientMessageId: 'chosen-by-the-client' })
    await idle()
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'pong again' })
    await idle()
    const users = (await eventsOf(id)).flatMap((event) => (event.kind === 'user' ? [event.id] : []))
    expect(users[0]).toBe('chosen-by-the-client')
    expect(users[1]).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('refuses an empty id', async () => {
    const id = SessionView.parse((await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work' })).json).id
    const { status } = await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'pong', clientMessageId: '' })
    expect(status).toBe(400)
  })
})
