import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BranchPreviewResponse, BranchResponse, SearchResponse, SessionsResponse, SessionView, TranscriptEvent } from '@mishu/protocol'
import type { MishuServer } from '../src/index.ts'
import { api, readFrames, removeDir, startServer, tempDir, waitFor } from './helpers.ts'
import type { Frame } from './helpers.ts'

let dir = ''
let cwd = ''
let server: MishuServer
const FORK = { MISHU_FAKE_FORK: '1' }

beforeEach(async () => {
  dir = await tempDir()
  cwd = join(dir, 'work')
  await mkdir(cwd)
  server = await startServer(dir, { env: { ...process.env, HOME: join(dir, 'home'), MISHU_DEV_FAKE_AGENT: '1', ...FORK } })
})
afterEach(async () => {
  await server.close()
  await removeDir(dir)
})

const sessionOf = async (id: string) => SessionsResponse.parse((await api(server, 'GET', '/api/sessions')).json).sessions.find((s) => s.id === id)
const idle = (id: string) => waitFor(async () => (await sessionOf(id))?.status === 'idle', `session ${id} to be idle`)
const synced = (frames: readonly Frame[]) => frames.some((f) => f.event === 'synced')
const eventsOf = async (id: string, headers: Record<string, string> = {}) =>
  (await readFrames(server, `/api/sessions/${id}/events`, synced, headers)).filter((f) => f.id !== undefined).map((f) => TranscriptEvent.parse(JSON.parse(f.data ?? 'null')))

async function talk(): Promise<{ id: string; users: string[] }> {
  const id = SessionView.parse((await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd })).json).id
  for (const [index, text] of ['pong', 'remember zebra-7431', 'remember quokka-2290'].entries()) {
    await writeFile(join(cwd, 'notes.txt'), `after turn ${String(index)}`)
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text })
    await idle(id)
  }
  const users = (await eventsOf(id)).flatMap((e) => (e.kind === 'user' ? [e.id] : []))
  return { id, users }
}

describe('POST /api/sessions/:id/branch', () => {
  it('edits a message: a new session with the earlier turns carried, the edit sent, the source untouched', async () => {
    const { id, users } = await talk()
    const sourceBefore = JSON.stringify(await eventsOf(id))
    const { status, json } = await api(server, 'POST', `/api/sessions/${id}/branch`, { userId: users[2], action: 'edit', text: 'remember marmot-5512' })
    expect(status).toBe(201)
    const result = BranchResponse.parse(json)
    expect(result.sent).toBe(true)
    expect(result.session.branch).toMatchObject({ from: id, context: 'forked' })
    await idle(result.session.id)
    await api(server, 'POST', `/api/sessions/${result.session.id}/prompt`, { text: 'recall' })
    await idle(result.session.id)
    const events = await eventsOf(result.session.id)
    const reply = events.findLast((e) => e.kind === 'assistant')
    expect(reply?.kind === 'assistant' ? reply.text : '').toContain('zebra-7431')
    expect(reply?.kind === 'assistant' ? reply.text : '').toContain('marmot-5512')
    expect(reply?.kind === 'assistant' ? reply.text : '').not.toContain('quokka-2290')
    expect(JSON.stringify(await eventsOf(id))).toBe(sourceBefore)
  })

  it('rewinds with the files: previews the changes, restores the folder, returns the draft', async () => {
    const { id, users } = await talk()
    const preview = BranchPreviewResponse.parse((await api(server, 'GET', `/api/sessions/${id}/branch-preview?userId=${users[1] ?? ''}`)).json)
    expect(preview.context).toBe('forked')
    expect(preview.files).toMatchObject({ state: 'restorable', changes: { modified: ['notes.txt'] } })
    const { status, json } = await api(server, 'POST', `/api/sessions/${id}/branch`, { userId: users[1], action: 'rewind', files: 'restore' })
    expect(status).toBe(201)
    const result = BranchResponse.parse(json)
    expect(result).toMatchObject({ sent: false, draft: 'remember zebra-7431' })
    expect(await readFile(join(cwd, 'notes.txt'), 'utf8')).toBe('after turn 1')
    expect(result.session.branch?.undoSnapshot).toBeDefined()
    expect((await api(server, 'POST', `/api/sessions/${result.session.id}/branch/undo-files`)).status).toBe(200)
    expect(await readFile(join(cwd, 'notes.txt'), 'utf8')).toBe('after turn 2')
  })

  it('retries the last reply', async () => {
    const { id, users } = await talk()
    const result = BranchResponse.parse((await api(server, 'POST', `/api/sessions/${id}/branch`, { userId: users[2], action: 'retry' })).json)
    await idle(result.session.id)
    const events = await eventsOf(result.session.id)
    expect(events.filter((e) => e.kind === 'user' && e.carried !== true).map((e) => (e.kind === 'user' ? e.text : ''))).toEqual(['remember quokka-2290'])
  })

  it('answers the refusals with the usual error codes', async () => {
    const { id, users } = await talk()
    expect((await api(server, 'POST', `/api/sessions/${id}/branch`, { userId: users[1], action: 'edit' })).status).toBe(400)
    expect((await api(server, 'POST', `/api/sessions/${id}/branch`, { userId: 'nope', action: 'rewind' })).status).toBe(404)
    expect((await api(server, 'GET', `/api/sessions/${id}/branch-preview`)).status).toBe(400)
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'slow please' })
    const refused = await api(server, 'POST', `/api/sessions/${id}/branch`, { userId: users[1], action: 'rewind' })
    expect(refused.status).toBe(409)
    expect(refused.json).toMatchObject({ error: { code: 'conflict', message: 'stop the turn first' } })
    await api(server, 'POST', `/api/sessions/${id}/cancel`)
  })

  it('keeps the branch, its carried events and a resumable stream across a server restart', async () => {
    const { id, users } = await talk()
    const result = BranchResponse.parse((await api(server, 'POST', `/api/sessions/${id}/branch`, { userId: users[2], action: 'edit', text: 'remember marmot-5512' })).json)
    await idle(result.session.id)
    const before = await eventsOf(result.session.id)
    const cut = before[Math.floor(before.length / 2)]
    expect(before.map((e) => e.seq)).toEqual(before.map((_, i) => i + 1))
    await server.close()
    server = await startServer(dir, { env: { ...process.env, HOME: join(dir, 'home'), MISHU_DEV_FAKE_AGENT: '1', ...FORK } })
    const after = await eventsOf(result.session.id)
    expect(JSON.stringify(after)).toBe(JSON.stringify(before))
    const resumed = await eventsOf(result.session.id, { 'last-event-id': `${server.epoch}.${String(cut?.seq ?? 0)}` })
    expect(resumed.length).toBeGreaterThan(0)
    expect(SessionView.parse(await sessionOf(result.session.id)).branch?.from).toBe(id)
  })

  it('finds a message once: the carried copy is not indexed', async () => {
    const { id, users } = await talk()
    BranchResponse.parse((await api(server, 'POST', `/api/sessions/${id}/branch`, { userId: users[2], action: 'rewind' })).json)
    let found = SearchResponse.parse((await api(server, 'GET', '/api/search?q=zebra-7431')).json)
    await waitFor(async () => {
      found = SearchResponse.parse((await api(server, 'GET', '/api/search?q=zebra-7431')).json)
      return !found.indexing
    }, 'search catch-up')
    expect(found.groups).toHaveLength(1)
    expect(found.groups[0]?.sessionId).toBe(id)
  })

  it('still finds a message once after a restart rebuilds the index from the logs, the carried copy left out', async () => {
    const { id, users } = await talk()
    const branched = BranchResponse.parse((await api(server, 'POST', `/api/sessions/${id}/branch`, { userId: users[2], action: 'rewind' })).json)
    await server.close()
    server = await startServer(dir, { env: { ...process.env, HOME: join(dir, 'home'), MISHU_DEV_FAKE_AGENT: '1', ...FORK } })
    await api(server, 'POST', `/api/sessions/${branched.session.id}/prompt`, { text: 'remember zebra-7431 again' })
    await idle(branched.session.id)
    let found = SearchResponse.parse((await api(server, 'GET', '/api/search?q=zebra-7431')).json)
    await waitFor(async () => {
      found = SearchResponse.parse((await api(server, 'GET', '/api/search?q=zebra-7431')).json)
      return !found.indexing
    }, 'search catch-up')
    const hitsIn = (session: string) => found.groups.find((group) => group.sessionId === session)?.hits.length ?? 0
    expect(hitsIn(id)).toBe(2)
    expect(hitsIn(branched.session.id), 'only the message typed in the branch, not the carried copy of the original').toBe(2)
  })
})
