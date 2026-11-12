import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SearchResponse, SessionsResponse, SessionView } from '@mishu/protocol'
import type { MishuServer } from '../src/index.ts'
import { api, removeDir, startServer, tempDir, waitFor } from './helpers.ts'

let dir = ''
let server: MishuServer
beforeEach(async () => {
  dir = await tempDir()
  server = await startServer(dir)
})
afterEach(async () => {
  await server.close()
  await removeDir(dir)
})

async function talk(title: string, text: string): Promise<string> {
  const created = SessionView.parse((await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work', title })).json)
  await api(server, 'POST', `/api/sessions/${created.id}/prompt`, { text })
  await waitFor(async () => {
    const { json } = await api(server, 'GET', '/api/sessions')
    return SessionsResponse.parse(json).sessions.find((session) => session.id === created.id)?.status === 'idle'
  }, 'idle')
  return created.id
}

async function search(query: string) {
  const { status, json } = await api(server, 'GET', `/api/search?q=${encodeURIComponent(query)}`)
  expect(status).toBe(200)
  return SearchResponse.parse(json)
}

async function settled(query: string) {
  let latest = await search(query)
  await waitFor(async () => {
    latest = await search(query)
    return !latest.indexing
  }, 'search catch-up')
  return latest
}

async function restart(): Promise<void> {
  await server.close()
  server = await startServer(dir)
}

describe('GET /api/search', () => {
  it('finds a marker in English and in Chinese, including a two-character query, in the right session', async () => {
    const english = await talk('English chat', 'remember the zebra-7431 deploy')
    const chinese = await talk('中文对话', '修复登录页面的崩溃问题')

    const en = await search('zebra-7431')
    const three = await search('登录页')
    const two = await search('登录')

    expect(en.groups.map((group) => group.sessionId)).toEqual([english])
    expect(en.groups[0]?.hits.map((hit) => hit.kind).sort()).toEqual(['assistant', 'user'])
    expect(en.groups[0]?.hits.map((hit) => hit.snippet)).toContain('remember the \uE000zebra-7431\uE001 deploy')
    expect(three.groups.map((group) => group.sessionId)).toEqual([chinese])
    expect(two.groups.map((group) => group.sessionId)).toEqual([chinese])
    expect(two.groups[0]?.hits.map((hit) => hit.snippet)).toContain('修复\uE000登录\uE001页面的崩溃问题')
  })

  it('matches a session title', async () => {
    const id = await talk('Quarterly roadmap', 'hello there')

    const found = await search('roadmap')

    expect(found.groups).toMatchObject([{ sessionId: id, title: 'Quarterly roadmap', titleSnippet: 'Quarterly \uE000roadmap\uE001', hits: [] }])
  })

  it('returns nothing for a blank query', async () => {
    await talk('Chat', 'hello there')
    expect((await search('   ')).groups).toEqual([])
  })

  it('still finds the transcript after a restart', async () => {
    const id = await talk('Chat', 'persisting quokka-2290 text')
    await restart()

    expect((await settled('quokka-2290')).groups.map((group) => group.sessionId)).toEqual([id])
  })

  it('rebuilds from the event files when search.db is deleted', async () => {
    const id = await talk('Chat', 'rebuild marmot-5512 please')
    await server.close()
    rmSync(join(dir, 'search.db'))
    server = await startServer(dir)

    expect((await settled('marmot-5512')).groups.map((group) => group.sessionId)).toEqual([id])
  })

  it('stops returning a session whose files were removed', async () => {
    await talk('Chat', 'vanishing ibex-8841 words')
    await server.close()
    for (const name of readdirSync(join(dir, 'sessions'))) rmSync(join(dir, 'sessions', name))
    server = await startServer(dir)

    expect((await settled('ibex-8841')).groups).toEqual([])
  })
})
