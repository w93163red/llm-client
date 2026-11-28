import { mkdir, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ApiError, ImportableResponse, ImportSessionResponse, SearchResponse, SessionsResponse, TranscriptEvent } from '@mishu/protocol'
import type { MishuServer } from '../src/index.ts'
import { api, readFrames, removeDir, startServer, tempDir, waitFor } from './helpers.ts'

let dir = ''
let cwd = ''
let server: MishuServer

async function seed(id: string, folder: string, texts: readonly string[], updatedAt: string): Promise<void> {
  const stateDir = join(dir, 'fake-agent')
  await mkdir(stateDir, { recursive: true })
  const updates = texts.flatMap((text, turn) => [
    { sessionUpdate: 'user_message_chunk', messageId: `${id}-u${String(turn)}`, content: { type: 'text', text } },
    { sessionUpdate: 'agent_message_chunk', messageId: `${id}-a${String(turn)}`, content: { type: 'text', text: `ack ${text}` } },
  ])
  await writeFile(join(stateDir, `${id}.json`), JSON.stringify({ cwd: folder, model: 'fake-fast', mode: 'default', updates, updatedAt }))
}

async function boot(list = '1'): Promise<void> {
  server = await startServer(dir, { env: { ...process.env, HOME: join(dir, 'home'), MISHU_DEV_FAKE_AGENT: '1', MISHU_FAKE_LIST: list, MISHU_FAKE_FORK: '1' } })
}

beforeEach(async () => {
  dir = await realpath(await tempDir())
  cwd = join(dir, 'work')
  await mkdir(cwd)
})
afterEach(async () => {
  await server.close()
  await removeDir(dir)
})

const sessionOf = async (id: string) => SessionsResponse.parse((await api(server, 'GET', '/api/sessions')).json).sessions.find((s) => s.id === id)
const idle = (id: string) => waitFor(async () => (await sessionOf(id))?.status === 'idle', `session ${id} to be idle`)
const eventsOf = async (id: string) => (await readFrames(server, `/api/sessions/${id}/events`, (frames) => frames.some((f) => f.event === 'synced'))).filter((f) => f.id !== undefined).map((f) => TranscriptEvent.parse(JSON.parse(f.data ?? 'null')))

describe('GET /api/agents/:id/importable', () => {
  it('lists what the agent already has, newest first, and filters by folder', async () => {
    await seed('ext-1', cwd, ['plant pineapples'], '2026-11-20T10:00:00.000Z')
    await seed('ext-2', join(dir, 'other'), ['something else'], '2026-11-21T10:00:00.000Z')
    await boot()
    const { status, json } = await api(server, 'GET', '/api/agents/fake/importable')
    expect(status).toBe(200)
    const listed = ImportableResponse.parse(json)
    expect(listed.sessions.map((s) => s.agentSessionId)).toEqual(['ext-2', 'ext-1'])
    expect(listed.store).toBe(join(dir, 'fake-agent'))
    const filtered = ImportableResponse.parse((await api(server, 'GET', `/api/agents/fake/importable?cwd=${encodeURIComponent(cwd)}`)).json)
    expect(filtered.sessions.map((s) => s.agentSessionId)).toEqual(['ext-1'])
  })

  it('answers in plain sentences: an agent with no list, an unknown agent, a relative folder', async () => {
    await boot('0')
    const none = await api(server, 'GET', '/api/agents/fake/importable')
    expect(none.status).toBe(502)
    expect(ApiError.parse(none.json).error).toMatchObject({ code: 'agent-unavailable', message: 'The fake agent does not offer a list of its sessions, so Mishu cannot import from it.' })
    expect((await api(server, 'GET', '/api/agents/nope/importable')).status).toBe(404)
    expect((await api(server, 'GET', '/api/agents/fake/importable?cwd=relative')).status).toBe(400)
  })
})

describe('POST /api/sessions/import', () => {
  it('imports a session with its past conversation, opens the same one the second time, and continues it', async () => {
    await seed('ext-1', cwd, ['Remember: the code word is PINEAPPLE-42.', 'and a second message'], '2026-11-20T10:00:00.000Z')
    await boot()
    const body = { agent: 'fake', agentSessionId: 'ext-1', cwd, title: 'Pineapples', updatedAt: '2026-11-20T10:00:00.000Z' }
    const first = await api(server, 'POST', '/api/sessions/import', body)
    expect(first.status).toBe(201)
    const imported = ImportSessionResponse.parse(first.json)
    expect(imported).toMatchObject({ existing: false, session: { title: 'Pineapples', agentSessionId: 'ext-1', imported: { messages: 2 }, status: 'idle' } })
    const again = await api(server, 'POST', '/api/sessions/import', body)
    expect(again.status).toBe(200)
    expect(ImportSessionResponse.parse(again.json)).toMatchObject({ existing: true, session: { id: imported.session.id } })
    expect(SessionsResponse.parse((await api(server, 'GET', '/api/sessions')).json).sessions).toHaveLength(1)
    const before = await eventsOf(imported.session.id)
    expect(before.flatMap((e) => (e.kind === 'user' ? [e.text] : []))).toEqual(['Remember: the code word is PINEAPPLE-42.', 'and a second message'])
    expect(before.at(-1)).toMatchObject({ kind: 'imported', agent: 'fake', messages: 2 })
    await api(server, 'POST', `/api/sessions/${imported.session.id}/prompt`, { text: 'recall' })
    await idle(imported.session.id)
    const after = await eventsOf(imported.session.id)
    const reply = after.findLast((e) => e.kind === 'assistant')
    expect(reply?.kind === 'assistant' ? reply.text : '').toContain('PINEAPPLE-42')
    const listed = ImportableResponse.parse((await api(server, 'GET', '/api/agents/fake/importable')).json)
    expect(listed.sessions.find((s) => s.agentSessionId === 'ext-1')?.imported).toBe(imported.session.id)
  })

  it('finds the imported conversation in the global search', async () => {
    await seed('ext-1', cwd, ['zebra-crossing question'], '2026-11-20T10:00:00.000Z')
    await boot()
    const imported = ImportSessionResponse.parse((await api(server, 'POST', '/api/sessions/import', { agent: 'fake', agentSessionId: 'ext-1', cwd })).json)
    await waitFor(async () => SearchResponse.parse((await api(server, 'GET', '/api/search?q=zebra-crossing')).json).groups.length > 0, 'the imported text in the search index')
    const found = SearchResponse.parse((await api(server, 'GET', '/api/search?q=zebra-crossing')).json)
    expect(found.groups.map((g) => g.sessionId)).toContain(imported.session.id)
  })

  it('answers in plain sentences when the session is gone or its folder is', async () => {
    await seed('ext-1', join(dir, 'gone'), ['hello'], '2026-11-20T10:00:00.000Z')
    await boot()
    const gone = await api(server, 'POST', '/api/sessions/import', { agent: 'fake', agentSessionId: 'missing', cwd })
    expect(gone.status).toBe(404)
    expect(ApiError.parse(gone.json).error.message).toBe('The fake agent no longer has that session. It may have been deleted, or it is too old for The fake agent to load.')
    const noFolder = await api(server, 'POST', '/api/sessions/import', { agent: 'fake', agentSessionId: 'ext-1', cwd: join(dir, 'gone') })
    expect(noFolder.status).toBe(400)
    expect(ApiError.parse(noFolder.json).error.message).toBe(`The folder ${join(dir, 'gone')} no longer exists, so that session cannot be continued there.`)
    expect((await api(server, 'POST', '/api/sessions/import', { agent: 'fake', cwd })).status).toBe(400)
  })
})
