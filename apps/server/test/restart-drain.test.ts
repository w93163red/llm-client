import { SessionsService } from '@mishu/acp-runtime'
import { SessionView, SessionsResponse, TranscriptEvent } from '@mishu/protocol'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { MishuServer } from '../src/index.ts'
import { api, removeDir, startServer, tempDir, waitFor } from './helpers.ts'

it('waits until the running turn and its queue finish, then keeps the same conversation usable after restart', async () => {
  const dir = await tempDir()
  const env = { ...process.env, HOME: dir, MISHU_DEV_FAKE_AGENT: '1', MISHU_FAKE_NO_STEERING: '1' }
  const server = await startServer(dir, { env, safeMode: true, terminals: false })
  let activeServer: MishuServer | undefined = server
  try {
    const session = SessionView.parse((await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: dir })).json)
    const sessionPath = `/api/sessions/${session.id}`
    const oldEpoch = server.epoch
    expect((await api(server, 'POST', `${sessionPath}/prompt`, { text: 'slow' })).status).toBe(202)
    expect((await api(server, 'POST', `${sessionPath}/prompt`, { text: 'queued message' })).json).toMatchObject({ queued: { text: 'queued message' } })
    expect(server.tryPrepareRestart()).toBe(false)
    await waitFor(() => Promise.resolve(server.tryPrepareRestart()), 'the current conversation to finish')
    const paused = await fetch(`${server.url}${sessionPath}/prompt`, { method: 'POST' })
    expect(paused.status).toBe(503)
    const sessions = server.pluginHost.service(SessionsService)
    if (sessions === undefined) throw new Error('Session service did not start')
    await expect(sessions.sideTurn(session.id, { mode: 'fresh', prompt: 'during restart' })).rejects.toThrow('Mishu is restarting')

    const port = Number(new URL(server.url).port)
    await server.close()
    activeServer = undefined
    const restarted = await startServer(dir, { env, port, safeMode: true, terminals: false })
    activeServer = restarted
    expect(restarted.epoch).not.toBe(oldEpoch)
    expect(SessionsResponse.parse((await api(restarted, 'GET', '/api/sessions')).json).sessions).toMatchObject([{ id: session.id, unsent: [] }])
    expect((await api(restarted, 'POST', `${sessionPath}/prompt`, { text: 'after restart' })).status).toBe(202)
    await waitFor(() => Promise.resolve(restarted.tryPrepareRestart()), 'the conversation to continue after restart')
    await restarted.close()
    activeServer = undefined
    const stored = await readFile(join(dir, 'sessions', `${session.id}.events.jsonl`), 'utf8')
    const events = stored.trimEnd().split('\n').map((line) => TranscriptEvent.parse(JSON.parse(line)))
    expect(events.filter((row) => row.kind === 'user').map((row) => row.text)).toEqual(['slow', 'queued message', 'after restart'])
    expect(events.filter((row) => row.kind === 'status' && row.status.state === 'idle')).toHaveLength(3)
  } finally {
    await activeServer?.close()
    await removeDir(dir)
  }
})
