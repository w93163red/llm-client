import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MishuServer } from '../src/index.ts'
import { removeDir, startServer, tempDir } from './helpers.ts'

let dir = ''
let server: MishuServer

beforeEach(async () => {
  dir = await tempDir()
  const web = join(dir, 'web')
  await mkdir(join(web, 'assets'), { recursive: true })
  await writeFile(join(web, 'index.html'), '<title>Mishu</title>')
  await writeFile(join(web, 'assets', 'app-abc123.js'), 'console.log(1)')
  await writeFile(join(web, 'assets', 'app-abc123.css'), 'body{}')
  await writeFile(join(dir, 'secret.txt'), 'not for the web')
  server = await startServer(join(dir, 'data'), { webDir: web })
})
afterEach(async () => {
  await server.close()
  await removeDir(dir)
})

const get = (path: string) => fetch(`${server.url}${path}`)

describe('serving the built web app', () => {
  it('serves index.html at / without caching', async () => {
    const response = await get('/')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(response.headers.get('cache-control')).toBe('no-cache')
    expect(await response.text()).toBe('<title>Mishu</title>')
  })

  it('serves a hashed asset with its content type and a long cache', async () => {
    const js = await get('/assets/app-abc123.js')
    expect(js.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(js.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(await js.text()).toBe('console.log(1)')
    expect((await get('/assets/app-abc123.css')).headers.get('content-type')).toBe('text/css; charset=utf-8')
  })

  it('falls back to index.html for a client route and 404s a missing asset', async () => {
    expect(await (await get('/sessions/abc')).text()).toBe('<title>Mishu</title>')
    expect((await get('/assets/missing.js')).status).toBe(404)
  })

  it('does not serve files outside the web folder', async () => {
    const traversal = await get('/..%2Fsecret.txt')
    expect(traversal.status).toBe(404)
    expect(await traversal.text()).not.toContain('not for the web')
  })

  it('leaves /api to the API, including its JSON 404', async () => {
    const response = await get('/api/nope')
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: { code: 'not-found', message: 'no route /api/nope' } })
    expect((await get('/api/agents')).headers.get('content-type')).toBe('application/json; charset=utf-8')
  })

  it('refuses a POST to a web path', async () => {
    expect((await fetch(`${server.url}/`, { method: 'POST' })).status).toBe(405)
  })
})

describe('without a web folder', () => {
  it('answers / with the API 404', async () => {
    const bare = await startServer(join(dir, 'data2'))
    try {
      expect((await fetch(`${bare.url}/`)).status).toBe(404)
    } finally {
      await bare.close()
    }
  })
})
