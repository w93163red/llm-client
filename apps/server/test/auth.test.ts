import { request } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SessionView } from '@mishu/protocol'
import { WebSocket } from 'ws'
import { bindProblem, terminalAccess } from '../src/bind-policy.ts'
import { hashPassword } from '../src/auth/password.ts'
import { UnsafeBindError, createMishuServer } from '../src/index.ts'
import type { MishuServer } from '../src/index.ts'
import { cookieOf, formBody, hostOf, raw } from './auth-helpers.ts'
import type { Raw } from './auth-helpers.ts'
import { removeDir, startServer, tempDir } from './helpers.ts'

const PASSWORD = 'correct horse battery'
const WRONG = 'wrong wrong wrong'
const WEEK_MS = 7 * 24 * 3600 * 1000
const WINDOW_MS = 15 * 60 * 1000
let hash = ''
let dir = ''
let server: MishuServer
let open = false
let clock = 1_000_000_000_000

beforeAll(async () => {
  hash = await hashPassword(PASSWORD)
})

beforeEach(async () => {
  dir = await tempDir()
  clock = 1_000_000_000_000
  const web = join(dir, 'web')
  await mkdir(join(web, 'assets'), { recursive: true })
  await writeFile(join(web, 'index.html'), '<title>Mishu</title>')
  await writeFile(join(web, 'assets', 'app-abc123.js'), 'console.log(1)')
})
afterEach(async () => {
  if (open) await server.close()
  open = false
  await removeDir(dir)
})

interface Extra {
  publicUrls?: string[]
  trustedProxies?: string[]
}

async function launch(options: Parameters<typeof startServer>[1] = {}): Promise<void> {
  if (open) await server.close()
  open = false
  server = await startServer(join(dir, 'data'), options)
  open = true
}

const start = (extra: Extra = {}): Promise<void> =>
  launch({ webDir: join(dir, 'web'), auth: { passwordHash: hash, now: () => clock, ...extra } })

const own = () => ({ host: hostOf(server) })
const port = () => new URL(server.url).port
const login = (fields: Record<string, string>, headers: Record<string, string> = {}): Promise<Raw> => {
  const form = formBody(fields)
  return raw(server, '/login', { method: 'POST', headers: { ...own(), ...form.headers, ...headers }, body: form.body })
}

async function signIn(headers: Record<string, string> = {}): Promise<string> {
  const response = await login({ password: PASSWORD }, headers)
  expect(response.status).toBe(303)
  return cookieOf(response)
}

describe('a server with a password refuses every request without a session', () => {
  const protectedRoutes: [string, string][] = [
    ['GET', '/api/sessions'],
    ['POST', '/api/sessions'],
    ['GET', '/api/agents'],
    ['POST', '/api/agents/claude/install'],
    ['GET', '/api/sessions/s1/events'],
    ['POST', '/api/sessions/s1/prompt'],
    ['POST', '/api/sessions/s1/permission'],
    ['DELETE', '/api/sessions/s1'],
    ['GET', '/api/events'],
    ['GET', '/api/plugins'],
    ['POST', '/api/plugins'],
    ['POST', '/api/plugins/safe-mode'],
    ['GET', '/api/folders'],
    ['GET', '/api/search?q=a'],
    ['GET', '/api/attachments/x'],
    ['POST', '/api/sessions/s1/terminals'],
    ['GET', '/api/comms/messages'],
    ['GET', '/api/skill-review/settings'],
    ['GET', '/api/skill-review/sources'],
    ['POST', '/api/skill-review/sources'],
    ['POST', '/api/skill-review/sources/x/sync'],
    ['POST', '/api/skill-review/sources/x/reset'],
    ['DELETE', '/api/skill-review/sources/x'],
    ['GET', '/api/does-not-exist'],
    ['GET', '/assets/app-abc123.js'],
    ['GET', '/secret'],
    ['GET', '/login/'],
    ['GET', '/LOGIN'],
    ['GET', '/mcp/anything'],
    ['PUT', '/login'],
    ['DELETE', '/healthz'],
  ]

  it.each(protectedRoutes)('%s %s answers 401', async (method, path) => {
    await start()
    const response = await raw(server, path, { method, headers: own() })
    expect(response.status).toBe(401)
    expect(JSON.parse(response.body)).toEqual({ error: { code: 'unauthorized', message: 'Sign in to Mishu first.' } })
  })

  it('sends a browser that asks for a page to the login page, remembering where it was going', async () => {
    await start()
    const response = await raw(server, '/?x=1', { headers: { ...own(), accept: 'text/html,application/xhtml+xml' } })
    expect(response.status).toBe(302)
    expect(response.headers['location']).toBe('/login?to=%2F%3Fx%3D1')
  })

  it('refuses a websocket upgrade without a session', async () => {
    await start()
    const ws = new WebSocket(`${server.url.replace('http', 'ws')}/api/terminals/t1/connect?ticket=x`)
    const status = await new Promise<number>((resolve) => {
      ws.on('unexpected-response', (_req, res) => { resolve(res.statusCode ?? 0) })
      ws.on('error', () => undefined)
    })
    expect(status).toBe(401)
  })

  it('refuses a websocket upgrade that holds a valid terminal ticket but no session cookie', async () => {
    await start()
    const cookie = await signIn()
    const json = { ...own(), cookie, 'content-type': 'application/json' }
    const created = await raw(server, '/api/sessions', { method: 'POST', headers: json, body: JSON.stringify({ agent: 'fake', cwd: dir }) })
    const sessionId = SessionView.parse(JSON.parse(created.body)).id
    const terminal = JSON.parse((await raw(server, `/api/sessions/${sessionId}/terminals`, { method: 'POST', headers: json, body: JSON.stringify({ cols: 80, rows: 24 }) })).body) as { id: string }
    const { ticket } = JSON.parse((await raw(server, `/api/terminals/${terminal.id}/ticket`, { method: 'POST', headers: json, body: '{}' })).body) as { ticket: string }
    const ws = new WebSocket(`${server.url.replace('http', 'ws')}/api/terminals/${terminal.id}/connect?ticket=${ticket}`)
    const status = await new Promise<number>((resolve) => {
      ws.on('unexpected-response', (_req, res) => { resolve(res.statusCode ?? 0) })
      ws.on('open', () => { resolve(101) })
      ws.on('error', () => undefined)
    })
    expect(status).toBe(401)
  })

  it('leaves only the login page, the health check, the status and logout public', async () => {
    await start()
    expect((await raw(server, '/login', { headers: own() })).status).toBe(200)
    expect((await raw(server, '/healthz', { headers: own() })).status).toBe(200)
    expect(JSON.parse((await raw(server, '/api/auth/status', { headers: own() })).body)).toEqual({ required: true, authenticated: false })
    expect((await raw(server, '/api/auth/logout', { method: 'POST', headers: own() })).status).toBe(200)
  })
})

describe('signing in and out', () => {
  it('accepts the password from the login form and then serves the app', async () => {
    await start()
    const response = await login({ password: PASSWORD, to: '/assets/app-abc123.js' })
    expect(response.status).toBe(303)
    expect(response.headers['location']).toBe('/assets/app-abc123.js')
    expect(String(response.headers['set-cookie'])).toMatch(new RegExp(`^mishu_session_${port()}=[A-Za-z0-9_-]{43}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800$`))
    const cookie = cookieOf(response)
    expect((await raw(server, '/', { headers: { ...own(), cookie } })).body).toBe('<title>Mishu</title>')
    expect((await raw(server, '/api/sessions', { headers: { ...own(), cookie } })).status).toBe(200)
    expect(JSON.parse((await raw(server, '/api/auth/status', { headers: { ...own(), cookie } })).body)).toEqual({ required: true, authenticated: true })
  })

  it('accepts the password as JSON too', async () => {
    await start()
    const response = await raw(server, '/login', { method: 'POST', headers: { ...own(), 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) })
    expect(response.status).toBe(200)
    expect(JSON.parse(response.body)).toEqual({ ok: true })
    expect(cookieOf(response)).toMatch(/^mishu_session_/)
  })

  it('answers a wrong password with 401 and no cookie', async () => {
    await start()
    const response = await login({ password: WRONG })
    expect(response.status).toBe(401)
    expect(response.headers['set-cookie']).toBeUndefined()
    expect(response.body).toContain('Incorrect password.')
  })

  it('turns an open redirect target into /', async () => {
    await start()
    for (const to of ['//evil.example/x', '/\\evil.example', 'https://evil.example', '/api/sessions', '/login']) {
      expect((await login({ password: PASSWORD, to })).headers['location']).toBe('/')
    }
  })

  it('ends the session on logout, so the old cookie stops working', async () => {
    await start()
    const cookie = await signIn()
    const out = await raw(server, '/api/auth/logout', { method: 'POST', headers: { ...own(), cookie } })
    expect(out.status).toBe(200)
    expect(String(out.headers['set-cookie'])).toContain('Max-Age=0')
    expect((await raw(server, '/api/sessions', { headers: { ...own(), cookie } })).status).toBe(401)
  })

  it('ends a session after seven days', async () => {
    await start()
    const cookie = await signIn()
    clock += WEEK_MS - 1
    expect((await raw(server, '/api/sessions', { headers: { ...own(), cookie } })).status).toBe(200)
    clock += 2
    expect((await raw(server, '/api/sessions', { headers: { ...own(), cookie } })).status).toBe(401)
  })

  it('still accepts the session when another cookie of the same name was planted first', async () => {
    await start()
    const cookie = await signIn()
    const planted = `${cookie.split('=')[0] ?? ''}=planted; ${cookie}`
    expect((await raw(server, '/api/sessions', { headers: { ...own(), cookie: planted } })).status).toBe(200)
  })

  it('ends the event streams of a session when it signs out', async () => {
    await start()
    const cookie = await signIn()
    const created = await raw(server, '/api/sessions', { method: 'POST', headers: { ...own(), cookie, 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'fake', cwd: dir }) })
    const id = SessionView.parse(JSON.parse(created.body)).id
    const stream = await fetch(`${server.url}/api/sessions/${id}/events`, { headers: { cookie } })
    const reader = stream.body?.getReader()
    if (reader === undefined) throw new Error('no body')
    await reader.read()
    const other = await signIn()
    await raw(server, '/api/auth/logout', { method: 'POST', headers: { ...own(), cookie } })
    const ended = await Promise.race([
      (async () => {
        for (;;) {
          const chunk = await reader.read().catch(() => ({ done: true }))
          if (chunk.done) return true
        }
      })(),
      new Promise<boolean>((resolve) => { setTimeout(() => { resolve(false) }, 3000) }),
    ])
    expect(ended).toBe(true)
    expect((await raw(server, '/api/sessions', { headers: { ...own(), cookie: other } })).status).toBe(200)
  })

  it('does not accept a cookie it never issued', async () => {
    await start()
    const forged = `mishu_session_${port()}=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`
    expect((await raw(server, '/api/sessions', { headers: { ...own(), cookie: forged } })).status).toBe(401)
  })

  it('streams session events to a signed-in browser and refuses the same stream without the cookie', async () => {
    await start()
    const cookie = await signIn()
    const created = await raw(server, '/api/sessions', {
      method: 'POST',
      headers: { ...own(), cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ agent: 'fake', cwd: dir }),
    })
    const id = SessionView.parse(JSON.parse(created.body)).id
    const open = await fetch(`${server.url}/api/sessions/${id}/events`, { headers: { cookie } })
    expect(open.status).toBe(200)
    expect(open.headers.get('content-type')).toContain('text/event-stream')
    await open.body?.cancel()
    expect((await fetch(`${server.url}/api/sessions/${id}/events`)).status).toBe(401)
  })
})

describe('rate limiting', () => {
  const wrong = () => login({ password: WRONG })

  it('stops a client after five wrong passwords, even for the right one, until the window passes', async () => {
    await start()
    for (let i = 0; i < 5; i++) expect((await wrong()).status).toBe(401)
    const blocked = await wrong()
    expect(blocked.status).toBe(429)
    expect(blocked.headers['retry-after']).toBe('900')
    const right = await login({ password: PASSWORD })
    expect(right.status).toBe(429)
    expect(right.headers['set-cookie']).toBeUndefined()
    clock += WINDOW_MS + 1
    expect((await login({ password: PASSWORD })).status).toBe(303)
  })

  it('counts a burst of parallel guesses against the limit before any of them finishes', async () => {
    await start()
    const results = await Promise.all(Array.from({ length: 12 }, wrong))
    expect(results.filter((r) => r.status === 401)).toHaveLength(5)
    expect(results.filter((r) => r.status === 429)).toHaveLength(7)
  })

  it('does not let a forwarded address from an untrusted peer pick a fresh allowance', async () => {
    await start()
    for (let i = 0; i < 5; i++) await login({ password: WRONG }, { 'x-forwarded-for': `203.0.113.${String(i)}` })
    expect((await login({ password: WRONG }, { 'x-forwarded-for': '203.0.113.99' })).status).toBe(429)
  })

  it('counts clients behind a trusted proxy apart by their forwarded address', async () => {
    await start({ trustedProxies: ['127.0.0.1'] })
    const attempt = (forwardedFor: string) => login({ password: WRONG }, { 'x-forwarded-for': forwardedFor })
    for (let i = 0; i < 5; i++) await attempt('203.0.113.1')
    expect((await attempt('203.0.113.1')).status).toBe(429)
    expect((await attempt('203.0.113.2')).status).toBe(401)
    expect((await attempt('198.51.100.7, 203.0.113.1')).status).toBe(429)
  })
})

describe('Host and Origin', () => {
  it('refuses a cross-origin request even with a valid session', async () => {
    await start()
    const cookie = await signIn()
    const hostile = await raw(server, '/api/sessions', { method: 'POST', headers: { ...own(), cookie, origin: 'http://evil.example', 'content-type': 'application/json' }, body: '{}' })
    expect(hostile.status).toBe(403)
    expect(hostile.body).toContain('does not match Host')
    expect((await raw(server, '/api/sessions', { headers: { ...own(), cookie, origin: 'null' } })).status).toBe(403)
    expect((await raw(server, '/api/sessions', { headers: { ...own(), cookie, origin: server.url } })).status).toBe(200)
  })

  it('refuses a login from another origin', async () => {
    await start()
    const response = await login({ password: PASSWORD }, { origin: 'http://evil.example' })
    expect(response.status).toBe(403)
    expect(response.headers['set-cookie']).toBeUndefined()
  })

  it('answers only the configured public URLs, plus loopback names', async () => {
    await start({ publicUrls: ['https://mishu.example.com'] })
    expect((await raw(server, '/healthz', { headers: { host: 'mishu.example.com' } })).status).toBe(200)
    expect((await raw(server, '/healthz', { headers: { host: 'evil.example' } })).status).toBe(403)
    expect((await raw(server, '/healthz', { headers: { host: '192.168.1.5:8080' } })).status).toBe(403)
    expect((await raw(server, '/healthz', { headers: { host: `127.0.0.1:${port()}` } })).status).toBe(200)
    const status = (origin: string) => raw(server, '/api/auth/status', { headers: { host: 'mishu.example.com', origin } })
    expect((await status('https://mishu.example.com')).status).toBe(200)
    expect((await status('http://mishu.example.com')).status).toBe(403)
    expect((await status('https://evil.example')).status).toBe(403)
  })

  it('leaves a request without a Host header to Node, which refuses it', async () => {
    await start()
    expect((await raw(server, '/healthz', { omitHost: true })).status).toBe(400)
  })

  it('refuses a Host header that is not a host name', async () => {
    await start()
    expect((await raw(server, '/healthz', { headers: { host: 'evil.example/x' } })).status).toBe(403)
    expect((await raw(server, '/healthz', { headers: { host: 'user@evil.example' } })).status).toBe(403)
  })
})

describe('forwarded headers', () => {
  it('ignores X-Forwarded-Proto from an untrusted peer, so the cookie is not Secure', async () => {
    await start()
    const setCookie = String((await login({ password: PASSWORD }, { 'x-forwarded-proto': 'https' })).headers['set-cookie'])
    expect(setCookie).toMatch(/^mishu_session_\d+=/)
    expect(setCookie).not.toContain('Secure')
  })

  it('takes the proxy-added, last value of X-Forwarded-Proto', async () => {
    await start({ trustedProxies: ['127.0.0.1'] })
    const cookieName = async (proto: string) => String((await login({ password: PASSWORD }, { 'x-forwarded-proto': proto })).headers['set-cookie']).split('=')[0]
    expect(await cookieName('http, https')).toBe('__Host-mishu_session')
    expect(await cookieName('https, http')).toMatch(/^mishu_session_/)
  })

  it('believes X-Forwarded-Proto from a trusted proxy and then marks the cookie Secure with the __Host- prefix', async () => {
    await start({ trustedProxies: ['127.0.0.1'], publicUrls: ['https://mishu.example.com'] })
    const headers = { host: 'mishu.example.com', origin: 'https://mishu.example.com', 'x-forwarded-proto': 'https' }
    const response = await login({ password: PASSWORD }, headers)
    expect(String(response.headers['set-cookie'])).toMatch(/^__Host-mishu_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=604800; Secure$/)
    const cookie = cookieOf(response)
    expect((await raw(server, '/api/sessions', { headers: { ...headers, cookie } })).status).toBe(200)
    const plain = { host: 'mishu.example.com', origin: 'https://mishu.example.com', cookie }
    expect((await raw(server, '/api/sessions', { headers: plain })).status).toBe(401)
  })
})

describe('the folder list, plugin manager, terminals and agent comms for a signed-in browser', () => {
  it('lists folders for a signed-in browser that reached the server by another name', async () => {
    await start()
    const cookie = await signIn()
    const response = await raw(server, `/api/folders?path=${encodeURIComponent(dir)}`, { headers: { host: `localhost:${port()}`, cookie } })
    expect(response.status).toBe(200)
    expect((JSON.parse(response.body) as { path: string }).path).toBe(dir)
  })

  it('lets a signed-in browser toggle plugins but not add one from a folder unless the request is local', async () => {
    await start({ publicUrls: ['https://mishu.example.com'] })
    const visitor = { host: 'mishu.example.com', origin: 'https://mishu.example.com' }
    const cookie = cookieOf(await login({ password: PASSWORD }, visitor))
    const headers = { ...visitor, 'content-type': 'application/json' }
    expect((await raw(server, '/api/plugins', { headers: { ...headers, cookie } })).status).toBe(200)
    const add = await raw(server, '/api/plugins', { method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify({ path: dir }) })
    expect(add.status).toBe(403)
    expect(add.body).toContain('only allowed for requests that come from this machine')
  })

  it('opens a terminal for a signed-in browser, and MISHU_TERMINALS=0 closes it', async () => {
    await start()
    const cookie = await signIn()
    const json = { ...own(), cookie, 'content-type': 'application/json' }
    const created = await raw(server, '/api/sessions', { method: 'POST', headers: json, body: JSON.stringify({ agent: 'fake', cwd: dir }) })
    const id = SessionView.parse(JSON.parse(created.body)).id
    const open = await raw(server, `/api/sessions/${id}/terminals`, { method: 'POST', headers: json, body: JSON.stringify({ cols: 80, rows: 24 }) })
    expect(open.status).toBe(201)
    await launch({ auth: { passwordHash: hash, now: () => clock }, terminals: false })
    const again = { ...own(), cookie: await signIn(), 'content-type': 'application/json' }
    const refused = await raw(server, `/api/sessions/${id}/terminals`, { method: 'POST', headers: again, body: JSON.stringify({ cols: 80, rows: 24 }) })
    expect(refused.status).toBe(403)
    expect(refused.body).toContain('MISHU_TERMINALS=0')
  })

  it('does not route the agent comms endpoint on the main port', async () => {
    await start()
    const cookie = await signIn()
    expect((await raw(server, '/mcp/anything', { method: 'POST', headers: { ...own(), cookie }, body: '{}' })).status).toBe(405)
  })
})

describe('the login page', () => {
  it('is a self-contained page that cannot be framed or run scripts', async () => {
    await start()
    const response = await raw(server, '/login?to=%2Fsessions', { headers: own() })
    expect(response.status).toBe(200)
    expect(response.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(response.headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
    expect(response.headers['x-frame-options']).toBe('DENY')
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.body).toContain('<input type="hidden" name="to" value="/sessions">')
    expect(response.body).not.toContain('<script')
  })

  it('escapes the redirect target it prints', async () => {
    await start()
    const response = await raw(server, `/login?to=${encodeURIComponent('/"><script>alert(1)</script>')}`, { headers: own() })
    expect(response.body).not.toContain('<script>alert')
    expect(response.body).toContain('value="/&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"')
  })

  it('says the session ended when the web app sends the browser back', async () => {
    await start()
    const response = await raw(server, '/login?expired=1', { headers: own() })
    expect(response.body).toContain('Your session ended. Sign in again to continue.')
  })

  it('sends a target with characters outside printable ASCII to / instead of failing', async () => {
    await start()
    expect((await login({ password: PASSWORD, to: '/\u2713' })).headers['location']).toBe('/')
    const cookie = await signIn()
    const response = await raw(server, `/login?to=${encodeURIComponent('/\u2713')}`, { headers: { ...own(), cookie } })
    expect(response.status).toBe(302)
    expect(response.headers['location']).toBe('/')
  })

  it('sends a browser that is already signed in on to where it was going', async () => {
    await start()
    const cookie = await signIn()
    const response = await raw(server, '/login?to=%2Fsessions', { headers: { ...own(), cookie } })
    expect(response.status).toBe(302)
    expect(response.headers['location']).toBe('/sessions')
  })
})

describe('starting', () => {
  it('refuses to listen beyond loopback without a password, before it binds anything', async () => {
    await launch()
    await expect(createMishuServer({ dataDir: join(dir, 'other'), host: '0.0.0.0', port: 0 })).rejects.toBeInstanceOf(UnsafeBindError)
    await expect(createMishuServer({ dataDir: join(dir, 'other'), host: '192.168.1.2', port: 0 })).rejects.toThrow('without a password')
  })

  it('judges a bind unsafe unless it is loopback, has a password, or is told so with a public URL', () => {
    const problem = (host: string, hasPassword: boolean, openNetwork: boolean, publicUrls = 0) => bindProblem({ host, hasPassword, openNetwork, publicUrls })
    for (const host of ['127.0.0.1', 'localhost', '::1']) expect(problem(host, false, false)).toBeNull()
    for (const host of ['0.0.0.0', '::', '192.168.1.2']) expect(problem(host, false, false)).toContain(`would listen on ${host} without a password`)
    expect(problem('0.0.0.0', true, false)).toBeNull()
    expect(problem('0.0.0.0', false, true, 1)).toBeNull()
    expect(problem('0.0.0.0', false, true, 0)).toContain('also needs MISHU_PUBLIC_URL')
  })

  it('opens terminals to the signed-in only with a password, and keeps them off a bare network bind', () => {
    const access = (host: string, hasPassword: boolean, enabled: boolean, openNetwork = false) => terminalAccess({ host, hasPassword, enabled, openNetwork })
    expect(access('0.0.0.0', true, true)).toBe('signed-in-only')
    expect(access('0.0.0.0', false, true)).toBe('closed-network')
    expect(access('127.0.0.1', false, true)).toBe('loopback-only')
    expect(access('127.0.0.1', true, false)).toBe('switched-off')
    expect(access('0.0.0.0', false, true, true)).toBe('open-network')
    expect(access('127.0.0.1', false, true, true)).toBe('open-network')
    expect(access('0.0.0.0', false, false, true)).toBe('switched-off')
    expect(access('0.0.0.0', true, true, true)).toBe('signed-in-only')
  })

  it('needs no sign-in on loopback without a password, and says so at /api/auth/status', async () => {
    await launch()
    expect((await raw(server, '/api/sessions', { headers: own() })).status).toBe(200)
    expect(JSON.parse((await raw(server, '/api/auth/status', { headers: own() })).body)).toEqual({ required: false, authenticated: true })
  })

  it('answers only loopback Host names when there is no password, so a rebinding page gets nothing', async () => {
    await launch()
    const evil = { host: `evil.example:${port()}` }
    for (const path of ['/api/sessions', '/api/agents', '/api/auth/status', '/api/events', '/']) {
      const response = await raw(server, path, { headers: evil })
      expect(response.status, path).toBe(403)
      expect(response.body).toContain('is not a loopback name')
    }
    const created = await raw(server, '/api/sessions', { method: 'POST', headers: { ...own(), origin: 'http://evil.example', 'content-type': 'text/plain' }, body: JSON.stringify({ agent: 'fake', cwd: dir }) })
    expect(created.status).toBe(403)
    expect(JSON.parse((await raw(server, '/api/sessions', { headers: own() })).body)).toEqual({ sessions: [] })
  })

  it('refuses a websocket upgrade from another Host when there is no password', async () => {
    await launch()
    const ws = new WebSocket(`${server.url.replace('http', 'ws')}/api/terminals/t1/connect?ticket=x`, { headers: { host: `evil.example:${port()}` } })
    const status = await new Promise<number>((resolve) => {
      ws.on('unexpected-response', (_req, res) => { resolve(res.statusCode ?? 0) })
      ws.on('error', () => undefined)
    })
    expect(status).toBe(403)
  })

  it('takes any Host, but still an Origin that fits it, when told to (development)', async () => {
    await launch({ hostGuard: { anyHost: true } })
    const lan = { host: `192.168.1.20:${port()}` }
    expect((await raw(server, '/api/sessions', { headers: lan })).status).toBe(200)
    expect((await raw(server, '/api/sessions', { headers: { ...lan, origin: `http://192.168.1.20:${port()}` } })).status).toBe(200)
    expect((await raw(server, '/api/sessions', { headers: { ...lan, origin: 'http://evil.example' } })).status).toBe(403)
  })

  it('takes only the configured public URL, plus loopback, when told so', async () => {
    await launch({ hostGuard: { publicUrls: ['https://mishu.example.com'] }, openNetwork: true })
    expect((await raw(server, '/api/sessions', { headers: { host: 'mishu.example.com', origin: 'https://mishu.example.com' } })).status).toBe(200)
    expect((await raw(server, '/api/sessions', { headers: { host: 'evil.example' } })).status).toBe(403)
  })

  it('does not treat a request that went through a proxy as coming from this machine', async () => {
    await launch()
    for (const header of ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', 'x-real-ip']) {
      const folders = await raw(server, `/api/folders?path=${encodeURIComponent(dir)}`, { headers: { ...own(), [header]: '203.0.113.7' } })
      expect(folders.status, header).toBe(403)
      expect(folders.body).toContain('come from this machine')
    }
    expect((await raw(server, `/api/folders?path=${encodeURIComponent(dir)}`, { headers: own() })).status).toBe(200)
  })

  it('refuses a body that is not sent as application/json', async () => {
    await launch()
    const response = await raw(server, '/api/sessions', { method: 'POST', headers: { ...own(), 'content-type': 'text/plain' }, body: JSON.stringify({ agent: 'fake', cwd: dir }) })
    expect(response.status).toBe(400)
    expect(response.body).toContain('must be sent as application/json')
    const json = await raw(server, '/api/sessions', { method: 'POST', headers: { ...own(), 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ agent: 'fake', cwd: dir }) })
    expect(json.status).toBe(201)
  })

  it('keeps the folder list, plugin manager and terminals closed to a request from another name when there is no password', async () => {
    await launch()
    const away = { host: `192.168.1.20:${port()}` }
    expect((await raw(server, '/api/folders', { headers: away })).status).toBe(403)
    expect((await raw(server, '/api/plugins', { headers: away })).status).toBe(403)
    expect((await raw(server, '/api/sessions/s1/terminals', { method: 'POST', headers: away })).status).toBe(403)
  })
})

describe('open-network mode (MISHU_AUTH=none with a public URL)', () => {
  const PUBLIC = 'http://192.168.1.20:4400'
  const lan = { host: '192.168.1.20:4400', origin: PUBLIC }
  const json = { ...lan, 'content-type': 'application/json' }

  const eventsStatus = (headers: Record<string, string>): Promise<number> =>
    new Promise((resolve, reject) => {
      const { port: serverPort } = new URL(server.url)
      const req = request({ host: '127.0.0.1', port: Number(serverPort), path: '/api/events', headers }, (res) => {
        resolve(res.statusCode ?? 0)
        req.destroy()
      })
      req.on('error', (error) => { if ((error as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(error) })
      req.end()
    })

  const openNetwork = () => launch({ hostGuard: { publicUrls: [PUBLIC] }, openNetwork: true })

  it('lets a request that carries the public URL use the folder list, the plugin manager and the event stream', async () => {
    await openNetwork()
    const folders = await raw(server, `/api/folders?path=${encodeURIComponent(dir)}`, { headers: lan })
    expect(folders.status).toBe(200)
    expect((JSON.parse(folders.body) as { path: string }).path).toBe(dir)
    expect((await raw(server, '/api/plugins', { headers: lan })).status).toBe(200)
    expect((await raw(server, '/api/skill-review/sources', { headers: lan })).status).toBe(200)
    expect(await eventsStatus(lan)).toBe(200)
  })

  it('opens a terminal for such a request', async () => {
    await openNetwork()
    const created = await raw(server, '/api/sessions', { method: 'POST', headers: json, body: JSON.stringify({ agent: 'fake', cwd: dir }) })
    const id = SessionView.parse(JSON.parse(created.body)).id
    const terminal = await raw(server, `/api/sessions/${id}/terminals`, { method: 'POST', headers: json, body: JSON.stringify({ cols: 80, rows: 24 }) })
    expect(terminal.status).toBe(201)
  })

  it('still refuses a Host that is not the public URL, and an Origin that is not', async () => {
    await openNetwork()
    const folders = `/api/folders?path=${encodeURIComponent(dir)}`
    expect((await raw(server, folders, { headers: { host: '192.168.1.99:4400' } })).status).toBe(403)
    expect((await raw(server, folders, { headers: { host: 'evil.example' } })).status).toBe(403)
    expect((await raw(server, folders, { headers: { ...lan, origin: 'http://evil.example' } })).status).toBe(403)
    expect(await eventsStatus({ host: '192.168.1.99:4400' })).toBe(403)
  })

  it('does not add a plugin from a folder for a request that is not from this machine', async () => {
    await openNetwork()
    const add = await raw(server, '/api/plugins', { method: 'POST', headers: json, body: JSON.stringify({ path: dir }) })
    expect(add.status).toBe(403)
    expect(add.body).toContain('only allowed for requests that come from this machine')
  })

  it('keeps the same requests closed without a public URL', async () => {
    await launch({ openNetwork: true })
    const away = { host: '192.168.1.20:4400' }
    expect((await raw(server, '/api/folders', { headers: away })).status).toBe(403)
    expect((await raw(server, '/api/plugins', { headers: away })).status).toBe(403)
    expect((await raw(server, `/api/folders?path=${encodeURIComponent(dir)}`, { headers: { ...own(), 'x-forwarded-for': '203.0.113.7' } })).status).toBe(403)
  })

  it('keeps the same requests closed when the mode is not switched on, even with a public URL', async () => {
    await launch({ hostGuard: { publicUrls: [PUBLIC] } })
    expect((await raw(server, '/api/folders', { headers: lan })).status).toBe(403)
    expect((await raw(server, '/api/plugins', { headers: lan })).status).toBe(403)
    expect((await raw(server, '/api/sessions/s1/terminals', { method: 'POST', headers: lan })).status).toBe(403)
    expect(await eventsStatus(lan)).toBe(403)
  })
})
