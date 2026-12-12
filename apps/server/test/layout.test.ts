import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LayoutResponse } from '@mishu/protocol'
import type { MishuServer } from '../src/index.ts'
import { api, removeDir, startServer, tempDir } from './helpers.ts'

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

async function sizes(): Promise<LayoutResponse['sizes']> {
  const { status, json } = await api(server, 'GET', '/api/layout')
  expect(status).toBe(200)
  return LayoutResponse.parse(json).sizes
}

async function shown(): Promise<LayoutResponse['shown']> {
  const { json } = await api(server, 'GET', '/api/layout')
  return LayoutResponse.parse(json).shown
}

async function restart(): Promise<void> {
  await server.close()
  server = await startServer(dir)
}

describe('/api/layout', () => {
  it('starts empty, then returns what was saved', async () => {
    expect(await sizes()).toEqual({})
    expect(await api(server, 'POST', '/api/layout', { id: 'sidebar', size: 321 })).toEqual({ status: 200, json: { ok: true } })
    await api(server, 'POST', '/api/layout', { id: 'terminal', size: 180 })
    expect(await sizes()).toEqual({ sidebar: 321, terminal: 180 })
  })

  it.each(['sidebar', 'panel', 'active', 'terminal', 'peek', 'settingsNav', 'paperRuns'])('stores a size for %s', async (id) => {
    expect(await api(server, 'POST', '/api/layout', { id, size: 123 })).toEqual({ status: 200, json: { ok: true } })
    expect(await sizes()).toEqual({ [id]: 123 })
  })

  it('stores 10000 and rejects 10001', async () => {
    expect((await api(server, 'POST', '/api/layout', { id: 'sidebar', size: 10_000 })).status).toBe(200)
    expect((await api(server, 'POST', '/api/layout', { id: 'panel', size: 10_001 })).status).toBe(400)
    expect(await sizes()).toEqual({ sidebar: 10_000 })
  })

  it('a null size resets that pane and leaves the others', async () => {
    await api(server, 'POST', '/api/layout', { id: 'sidebar', size: 321 })
    await api(server, 'POST', '/api/layout', { id: 'panel', size: 500 })
    expect(await api(server, 'POST', '/api/layout', { id: 'sidebar', size: null })).toEqual({ status: 200, json: { ok: true } })
    expect(await sizes()).toEqual({ panel: 500 })
  })

  it.each([
    ['an unknown id', { id: 'nope', size: 300 }],
    ['zero', { id: 'sidebar', size: 0 }],
    ['a negative size', { id: 'sidebar', size: -5 }],
    ['a fraction', { id: 'sidebar', size: 300.5 }],
    ['a string', { id: 'sidebar', size: '300' }],
    ['a missing size', { id: 'sidebar' }],
  ])('rejects %s with 400 and stores nothing', async (_name, body) => {
    const { status } = await api(server, 'POST', '/api/layout', body)
    expect(status).toBe(400)
    expect(await sizes()).toEqual({})
  })

  it('rejects a body that is not JSON', async () => {
    const response = await fetch(`${server.url}/api/layout`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })
    expect(response.status).toBe(400)
  })

  it('keeps the sizes across a restart on the same data folder', async () => {
    await api(server, 'POST', '/api/layout', { id: 'panel', size: 612 })
    await restart()
    expect(await sizes()).toEqual({ panel: 612 })
  })

  it('writes the sizes as {"sizes": {...}} in layout.json without leaving a temporary file', async () => {
    await api(server, 'POST', '/api/layout', { id: 'active', size: 150 })
    expect(JSON.parse(await readFile(join(dir, 'layout.json'), 'utf8'))).toEqual({ sizes: { active: 150 } })
    expect((await readdir(dir)).filter((name) => name.startsWith('layout.json.'))).toEqual([])
  })

  it('reads a damaged file as empty and the next write repairs it', async () => {
    await writeFile(join(dir, 'layout.json'), '{"sizes": {"sidebar": 3')
    expect(await sizes()).toEqual({})
    await api(server, 'POST', '/api/layout', { id: 'sidebar', size: 250 })
    expect(await sizes()).toEqual({ sidebar: 250 })
    expect(JSON.parse(await readFile(join(dir, 'layout.json'), 'utf8'))).toEqual({ sizes: { sidebar: 250 } })
  })

  it.each([
    ['an array', '[]'],
    ['null', 'null'],
    ['sizes that is not an object', '{"sizes": 4}'],
    ['no sizes', '{}'],
  ])('reads %s as empty', async (_name, text) => {
    await writeFile(join(dir, 'layout.json'), text)
    expect(await sizes()).toEqual({})
  })

  it('keeps valid entries of a file and drops unknown ids and invalid sizes', async () => {
    await writeFile(join(dir, 'layout.json'), JSON.stringify({ sizes: { sidebar: 300, bogus: 10, panel: 0, terminal: 1.5, peek: '9', active: 99 } }))
    expect(await sizes()).toEqual({ sidebar: 300, active: 99 })
    await api(server, 'POST', '/api/layout', { id: 'panel', size: 400 })
    expect(JSON.parse(await readFile(join(dir, 'layout.json'), 'utf8'))).toEqual({ sizes: { sidebar: 300, active: 99, panel: 400 } })
  })

  it('persists two parallel writes for different panes', async () => {
    const results = await Promise.all([
      api(server, 'POST', '/api/layout', { id: 'sidebar', size: 260 }),
      api(server, 'POST', '/api/layout', { id: 'panel', size: 520 }),
      api(server, 'POST', '/api/layout', { id: 'terminal', size: 200 }),
    ])
    expect(results.map((result) => result.status)).toEqual([200, 200, 200])
    expect(await sizes()).toEqual({ sidebar: 260, panel: 520, terminal: 200 })
    await restart()
    expect(await sizes()).toEqual({ sidebar: 260, panel: 520, terminal: 200 })
  })

  it('ends with one of the sent sizes when parallel writes hit the same pane', async () => {
    await Promise.all([100, 200, 300, 400].map((size) => api(server, 'POST', '/api/layout', { id: 'sidebar', size })))
    const stored = (await sizes()).sidebar
    expect([100, 200, 300, 400]).toContain(stored)
    expect(JSON.parse(await readFile(join(dir, 'layout.json'), 'utf8'))).toEqual({ sizes: { sidebar: stored } })
  })

  it('keeps saving after one write failed', async () => {
    const blocker = join(dir, `layout.json.${String(process.pid)}.tmp`)
    await mkdir(blocker)
    expect((await api(server, 'POST', '/api/layout', { id: 'sidebar', size: 250 })).status).toBe(500)
    expect(await sizes()).toEqual({})
    await rm(blocker, { recursive: true })
    expect((await api(server, 'POST', '/api/layout', { id: 'sidebar', size: 260 })).status).toBe(200)
    expect(await sizes()).toEqual({ sidebar: 260 })
  })

  it('stores whether the sidebar and the side panel are shown, apart from the sizes', async () => {
    expect(await shown()).toEqual({})
    await api(server, 'POST', '/api/layout', { id: 'sidebar', size: 300 })
    expect(await api(server, 'POST', '/api/layout', { pane: 'sidebar', shown: false })).toEqual({ status: 200, json: { ok: true } })
    await api(server, 'POST', '/api/layout', { pane: 'panel', shown: false })
    await api(server, 'POST', '/api/layout', { pane: 'panel', shown: true })
    expect(await shown()).toEqual({ sidebar: false, panel: true })
    expect(await sizes()).toEqual({ sidebar: 300 })
    await restart()
    expect(await shown()).toEqual({ sidebar: false, panel: true })
    expect(JSON.parse(await readFile(join(dir, 'layout.json'), 'utf8'))).toEqual({ sizes: { sidebar: 300 }, shown: { sidebar: false, panel: true } })
  })

  it('keeps a shown choice when a size is saved afterwards', async () => {
    await api(server, 'POST', '/api/layout', { pane: 'panel', shown: false })
    await api(server, 'POST', '/api/layout', { id: 'panel', size: 400 })
    expect(await shown()).toEqual({ panel: false })
  })

  it.each([
    ['an unknown pane', { pane: 'terminal', shown: false }],
    ['a string for shown', { pane: 'panel', shown: 'no' }],
    ['a missing shown', { pane: 'panel' }],
  ])('rejects %s with 400 and stores nothing', async (_name, body) => {
    expect((await api(server, 'POST', '/api/layout', body)).status).toBe(400)
    expect(await shown()).toEqual({})
  })

  it('drops a damaged shown entry from a file', async () => {
    await writeFile(join(dir, 'layout.json'), JSON.stringify({ sizes: {}, shown: { sidebar: 'x', panel: false, bogus: true } }))
    expect(await shown()).toEqual({ panel: false })
  })

  it('refuses a request from a foreign Host like the other routes', async () => {
    const response = await fetch(`${server.url}/api/layout`, { headers: { origin: 'http://evil.example' } })
    expect(response.status).toBe(403)
  })
})
