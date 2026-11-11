import { request } from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionId } from '@mishu/protocol'
import { boot, newRoot, removeDir, tempDir } from './helpers.ts'
import type { Runtime } from './helpers.ts'

let dir = ''
let runtime: Runtime | undefined

beforeEach(async () => {
  dir = await tempDir()
})
afterEach(async () => {
  if (runtime) {
    await runtime.sessions.close()
    await runtime.host.dispose()
    runtime = undefined
  }
  await removeDir(dir)
})

const INITIALIZE = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probe', version: '0.0.0' } },
})

function offeredUrl(runtimeUnderTest: Runtime, id: SessionId): string {
  const [server] = runtimeUnderTest.mcp.forSession({ id, agent: 'fake' })
  if (server === undefined || !('type' in server) || server.type !== 'http') throw new Error('no http MCP server was offered')
  return server.url
}

async function injectedUrl(): Promise<string> {
  runtime = await boot(dir)
  const root = await newRoot(runtime)
  return offeredUrl(runtime, root.id)
}

function post(url: string, headers: Record<string, string>): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: INITIALIZE,
  })
}

function postWithHost(url: string, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const req = request(
      { host: target.hostname, port: target.port, path: target.pathname, method: 'POST', headers: { host, 'content-type': 'application/json', accept: 'application/json, text/event-stream' } },
      (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      },
    )
    req.on('error', reject)
    req.end(INITIALIZE)
  })
}

describe('the loopback MCP server', () => {
  it('is offered on 127.0.0.1 with a random port and an unguessable per-session path', async () => {
    const url = new URL(await injectedUrl())

    expect(url.hostname).toBe('127.0.0.1')
    expect(Number(url.port)).toBeGreaterThan(0)
    expect(url.pathname).toMatch(/^\/mcp\/[A-Za-z0-9_-]{32}$/)
    if (!runtime) throw new Error('no runtime')
    expect(new URL(offeredUrl(runtime, SessionId.parse('another-session'))).pathname).not.toBe(url.pathname)
  })

  it('answers a request that carries no Origin header', async () => {
    const response = await post(await injectedUrl(), {})

    expect(response.status).toBe(200)
  })

  it('accepts a localhost Origin', async () => {
    const response = await post(await injectedUrl(), { origin: 'http://localhost:5173' })

    expect(response.status).toBe(200)
  })

  it('rejects a foreign Origin with 403', async () => {
    const response = await post(await injectedUrl(), { origin: 'https://evil.example' })

    expect(response.status).toBe(403)
  })

  it('rejects a Host header that is not a loopback name with 403', async () => {
    expect(await postWithHost(await injectedUrl(), 'evil.example:4321')).toBe(403)
  })

  it('answers 404 for a path with the wrong token and for the bare prefix', async () => {
    const url = new URL(await injectedUrl())

    expect((await post(`${url.origin}/mcp/not-a-token`, {})).status).toBe(404)
    expect((await post(`${url.origin}/mcp/`, {})).status).toBe(404)
    expect((await post(`${url.origin}/`, {})).status).toBe(404)
  })
})
