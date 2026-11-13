import { request } from 'node:http'
import { dirname } from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { judge } from '../../../../apps/server/src/auth/gate.ts'
import type { GateFacts, Verdict } from '../../../../apps/server/src/auth/gate.ts'
import { TrustedProxies } from '../../../../apps/server/src/auth/network.ts'
import { hashPassword } from '../../../../apps/server/src/auth/password.ts'
import { createMishuServer } from '../../../../apps/server/src/index.ts'
import type { MishuServer } from '../../../../apps/server/src/index.ts'
import { isolationEnv } from '../../isolation.ts'
import { freshDir, numRuns, removeDir, seed } from './harness.ts'

const GOOD = 'good-token'
const PROXIES = ['10.0.0.0/8', '::1']
const TRUSTED_PEERS = new Set(['10.1.2.3', '::ffff:10.0.0.9', '::1'])
const PEERS = ['127.0.0.1', '10.1.2.3', '::ffff:10.0.0.9', '::1', '203.0.113.5', '2001:db8::1']
const OWN_PORT = '4317'
const HOSTS = [`h:${OWN_PORT}`, `127.0.0.1:${OWN_PORT}`, 'localhost', `[::1]:${OWN_PORT}`, 'mishu.example.com', 'MISHU.example.com:443', 'mishu.example.com:8443', 'evil.example', '192.168.1.5:4317', 'evil.example/x', 'a@b', 'a b', undefined]
const ORIGINS = [undefined, 'null', 'garbage', 'file:///x', 'https://mishu.example.com', 'http://mishu.example.com', 'https://MISHU.example.com:443', 'https://evil.example', `http://h:${OWN_PORT}`, `http://127.0.0.1:${OWN_PORT}`, 'http://localhost', 'http://localhost:9999']
const PATHS = ['/', '/login', '/login/', '/healthz', '/api/auth/status', '/api/auth/logout', '/api/sessions', '/api/events', '/api/folders', '/assets/a.js', '/api/nothing', '/LOGIN', '/mcp/x', '//login']
const METHODS = ['GET', 'HEAD', 'POST', 'DELETE', 'PUT', 'OPTIONS']
const PROTOS = [undefined, 'https', 'http', 'HTTPS, http', 'ftp', '']
const FORWARDED = [undefined, '203.0.113.7', '198.51.100.1, 203.0.113.7', '203.0.113.7, 10.9.9.9', 'unknown', '6.6.6.6, 10.1.1.1, 10.2.2.2', '2001:db8::7']
const ACCEPTS = [undefined, 'text/html,application/xhtml+xml', 'application/json', '*/*']
const PUBLIC_SETS = [[], ['https://mishu.example.com'], ['https://mishu.example.com', 'http://h:4317']]

interface Scenario {
  readonly facts: Omit<GateFacts, 'cookie'>
  readonly cookieName: 'secure' | 'plain' | 'wrong' | 'none'
  readonly token: 'good' | 'bad'
  readonly publicUrls: string[]
}

const scenario: fc.Arbitrary<Scenario> = fc.record({
  facts: fc.record({
    method: fc.constantFrom(...METHODS),
    path: fc.constantFrom(...PATHS),
    host: fc.constantFrom(...HOSTS),
    origin: fc.constantFrom(...ORIGINS),
    peer: fc.constantFrom(...PEERS),
    forwardedProto: fc.constantFrom(...PROTOS),
    forwardedFor: fc.constantFrom(...FORWARDED),
    accept: fc.constantFrom(...ACCEPTS),
  }).map((facts) => ({ ...facts, target: facts.path })),
  cookieName: fc.constantFrom('secure', 'plain', 'wrong', 'none'),
  token: fc.constantFrom('good', 'bad'),
  publicUrls: fc.constantFrom(...PUBLIC_SETS),
})

const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '[::1]'])

interface Authority {
  readonly name: string
  readonly port: string
}

function authorityOf(text: string): Authority | null {
  const match = /^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::(\d+))?$/.exec(text)
  return match === null ? null : { name: (match[1] ?? '').toLowerCase(), port: match[2] ?? '' }
}

const keyOf = ({ name, port }: Authority) => `${name}${port === '' || port === '80' || port === '443' ? '' : `:${port}`}`

function originKey(origin: string): { scheme: string; key: string } | null {
  const match = /^(https?):\/\/([^/]+)$/i.exec(origin)
  const authority = match === null ? null : authorityOf(match[2] ?? '')
  return match === null || authority === null ? null : { scheme: (match[1] ?? '').toLowerCase(), key: keyOf(authority) }
}

function publicRouteOf(method: string, path: string): string | null {
  const table: Record<string, readonly [readonly string[], string]> = {
    '/login': [['GET', 'HEAD'], 'login-page'],
    '/healthz': [['GET', 'HEAD'], 'health'],
    '/api/auth/status': [['GET', 'HEAD'], 'status'],
    '/api/auth/logout': [['POST'], 'logout'],
  }
  if (path === '/login' && method === 'POST') return 'login-submit'
  const row = table[path]
  return row !== undefined && row[0].includes(method) ? row[1] : null
}

interface Expectation {
  readonly kind: Verdict['kind']
  readonly route?: string
  readonly secure?: boolean
  readonly authenticated?: boolean
}

function oracle(s: Scenario, trustsPeer: boolean): Expectation {
  const host = s.facts.host === undefined ? null : authorityOf(s.facts.host)
  if (host === null) return { kind: 'forbidden' }
  const hostKey = keyOf(host)
  const publicKeys = s.publicUrls.map((url) => originKey(url)?.key ?? '')
  const loopbackHost = LOOPBACK_NAMES.has(host.name)
  if (s.publicUrls.length > 0 && !loopbackHost && !publicKeys.includes(hostKey)) return { kind: 'forbidden' }
  if (s.facts.origin !== undefined) {
    const origin = originKey(s.facts.origin)
    if (origin === null) return { kind: 'forbidden' }
    const exactPublic = s.publicUrls.some((url) => {
      const configured = originKey(url)
      return configured?.scheme === origin.scheme && configured.key === origin.key
    })
    const accepted = s.publicUrls.length === 0 ? origin.key === hostKey : exactPublic || (loopbackHost && origin.key === hostKey)
    if (!accepted) return { kind: 'forbidden' }
  }
  const lastProto = (s.facts.forwardedProto ?? '').split(',').at(-1)?.trim().toLowerCase()
  const secure = trustsPeer && lastProto === 'https'
  const expectedName = secure ? 'secure' : 'plain'
  const authenticated = s.cookieName === expectedName && s.token === 'good'
  const route = publicRouteOf(s.facts.method, s.facts.path)
  if (route !== null) return { kind: 'public', route, secure, authenticated }
  if (authenticated) return { kind: 'allow', secure }
  const reads = s.facts.method === 'GET' || s.facts.method === 'HEAD'
  const page = reads && !s.facts.path.startsWith('/api/') && (s.facts.accept ?? '').includes('text/html')
  return { kind: page ? 'login' : 'unauthorized' }
}

function cookieHeader(s: Scenario, hostPort: string): string | undefined {
  const names = { secure: '__Host-mishu_session', plain: `mishu_session_${hostPort === '' ? '80' : hostPort}`, wrong: 'mishu_session_9', none: undefined }
  const name = names[s.cookieName]
  return name === undefined ? undefined : `other=1; ${name}=${s.token === 'good' ? GOOD : 'bad-token'}`
}

const trusted = new TrustedProxies(PROXIES)

it('Gate: judge agrees with the oracle for any method, path, Host, Origin, cookie, peer and forwarded headers', () => {
  fc.assert(
    fc.property(scenario, (s) => {
      const authority = s.facts.host === undefined ? null : authorityOf(s.facts.host)
      const facts: GateFacts = { ...s.facts, cookie: cookieHeader(s, authority?.port ?? '') }
      const verdict = judge(facts, { publicOrigins: s.publicUrls.map((url) => url.replace(/\/$/, '')), trusted, validSession: (token) => token === GOOD })
      const expected = oracle(s, TRUSTED_PEERS.has(s.facts.peer))
      expect(verdict.kind, JSON.stringify({ s, verdict })).toBe(expected.kind)
      if (verdict.kind === 'public') {
        expect(verdict.route).toBe(expected.route)
        expect(verdict.authenticated).toBe(expected.authenticated)
      }
      if (verdict.kind === 'public' || verdict.kind === 'allow') expect(verdict.context.secure).toBe(expected.secure)
    }),
    { numRuns: numRuns * 20, ...(seed === undefined ? {} : { seed }) },
  )
})

it('Gate: forwarded headers from a peer that is not a trusted proxy change nothing', () => {
  fc.assert(
    fc.property(scenario, fc.constantFrom(...PROTOS), fc.constantFrom(...FORWARDED), (s, proto, forwardedFor) => {
      fc.pre(!TRUSTED_PEERS.has(s.facts.peer))
      const authority = s.facts.host === undefined ? null : authorityOf(s.facts.host)
      const policy = { publicOrigins: s.publicUrls, trusted, validSession: (token: string) => token === GOOD }
      const plain: GateFacts = { ...s.facts, forwardedProto: undefined, forwardedFor: undefined, cookie: cookieHeader(s, authority?.port ?? '') }
      expect(judge({ ...plain, forwardedProto: proto, forwardedFor }, policy)).toEqual(judge(plain, policy))
    }),
    { numRuns: numRuns * 10, ...(seed === undefined ? {} : { seed }) },
  )
})

it('Gate: the client address behind a trusted proxy is the right-most forwarded address that is not a proxy', () => {
  fc.assert(
    fc.property(fc.constantFrom(...PEERS), fc.constantFrom(...FORWARDED), (peer, forwardedFor) => {
      const verdict = judge(
        { method: 'GET', path: '/healthz', target: '/healthz', host: 'h:4317', origin: undefined, cookie: undefined, peer, forwardedProto: undefined, forwardedFor, accept: undefined },
        { publicOrigins: [], trusted, validSession: () => false },
      )
      if (verdict.kind !== 'public') throw new Error('the health check is always public')
      const hops = (forwardedFor ?? '').split(',').map((hop) => hop.trim()).filter((hop) => hop !== '')
      const isProxy = (address: string) => TRUSTED_PEERS.has(address) || address.startsWith('10.')
      const known = (address: string) => /^[0-9.]+$/.test(address) || address.includes(':')
      let expected = peer
      if (TRUSTED_PEERS.has(peer)) {
        for (let i = hops.length - 1; i >= 0; i--) {
          const hop = hops[i] ?? ''
          if (!known(hop)) break
          if (!isProxy(hop)) {
            expected = hop
            break
          }
        }
      }
      const normal = expected.replace(/^::ffff:/i, '')
      if (normal.includes(':')) expect(verdict.context.client).toMatch(/^[0-9a-f:]+::\/64$/)
      else expect(verdict.context.client).toBe(normal)
    }),
    { numRuns: numRuns * 5, ...(seed === undefined ? {} : { seed }) },
  )
})

let server: MishuServer
let dir = ''
let token = ''

async function start(trustedProxies: string[]): Promise<void> {
  server = await createMishuServer({
    dataDir: dir,
    host: '127.0.0.1',
    port: 0,
    heartbeatMs: 3_600_000,
    env: { ...process.env, ...isolationEnv(dirname(dir)), MISHU_DEV_FAKE_AGENT: '1' },
    auth: { passwordHash: await hashPassword('formal formal'), trustedProxies },
  })
  const { port } = new URL(server.url)
  const login = await raw({ method: 'POST', path: '/login', headers: { host: `127.0.0.1:${port}`, 'content-type': 'application/json' }, body: JSON.stringify({ password: 'formal formal' }) })
  token = /=([A-Za-z0-9_-]{43});/.exec(String(login.headers['set-cookie']))?.[1] ?? ''
}

interface Reply {
  readonly status: number
  readonly headers: Record<string, string | string[] | undefined>
}

function raw(options: { method: string; path: string; headers: Record<string, string>; body?: string }): Promise<Reply> {
  const { port } = new URL(server.url)
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: Number(port), method: options.method, path: options.path, headers: options.headers }, (res) => {
      res.resume()
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers }) })
    })
    req.on('error', reject)
    req.end(options.body)
  })
}

beforeAll(async () => {
  dir = await freshDir()
  await start([])
})
afterAll(async () => {
  await server.close()
  await removeDir(dir)
})

const REAL_PATHS = ['/', '/login', '/healthz', '/api/auth/status', '/api/sessions', '/api/agents', '/api/folders', '/assets/a.js', '/api/nothing']
const REAL_METHODS = ['GET', 'HEAD', 'DELETE', 'PUT']

it('Gate: the real server answers as the oracle says, whatever the request carries', async () => {
  const { port } = new URL(server.url)
  const own = `127.0.0.1:${port}`
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...REAL_METHODS),
      fc.constantFrom(...REAL_PATHS),
      fc.constantFrom(own, 'evil.example', `localhost:${port}`, 'mishu.example.com'),
      fc.constantFrom(undefined, 'null', `http://${own}`, 'http://evil.example', `http://localhost:${port}`),
      fc.constantFrom('good', 'bad', 'none'),
      fc.constantFrom(undefined, 'https'),
      fc.constantFrom(undefined, '203.0.113.7'),
      fc.constantFrom(undefined, 'text/html', 'application/json'),
      async (method, path, host, origin, cookie, proto, forwardedFor, accept) => {
        const headers: Record<string, string> = { host }
        if (origin !== undefined) headers['origin'] = origin
        if (proto !== undefined) headers['x-forwarded-proto'] = proto
        if (forwardedFor !== undefined) headers['x-forwarded-for'] = forwardedFor
        if (accept !== undefined) headers['accept'] = accept
        const hostPort = host.split(':')[1] ?? '80'
        if (cookie !== 'none') headers['cookie'] = `mishu_session_${hostPort}=${cookie === 'good' ? token : 'bad-token'}`
        const reply = await raw({ method, path, headers })
        const hostName = host.split(':')[0] ?? ''
        const mismatch = origin !== undefined && (origin === 'null' || new URL(origin).host !== host)
        const expected = oracleForServer({ method, path, loopbackHost: hostName === '127.0.0.1' || hostName === 'localhost', mismatch, cookie, accept })
        const detail = JSON.stringify({ method, path, headers, status: reply.status })
        if (expected === 'forbidden') expect(reply.status, detail).toBe(403)
        else if (expected === 'unauthorized') expect(reply.status, detail).toBe(401)
        else if (expected === 'login') {
          expect(reply.status, detail).toBe(302)
          expect(String(reply.headers['location']), detail).toMatch(/^\/login\?to=/)
        } else {
          const signedInLoginPage = path === '/login' && cookie === 'good' && (method === 'GET' || method === 'HEAD')
          expect(signedInLoginPage ? [302] : [200, 400, 404, 405], detail).toContain(reply.status)
        }
      },
    ),
    { numRuns: numRuns * 4, ...(seed === undefined ? {} : { seed }) },
  )
}, 120_000)

type Plain = 'forbidden' | 'unauthorized' | 'login' | 'passes'

function oracleForServer(r: { method: string; path: string; loopbackHost: boolean; mismatch: boolean; cookie: string; accept: string | undefined }): Plain {
  if (r.mismatch) return 'forbidden'
  if (publicRouteOf(r.method, r.path) !== null) return 'passes'
  if (r.cookie === 'good') return 'passes'
  const page = (r.method === 'GET' || r.method === 'HEAD') && !r.path.startsWith('/api/') && (r.accept ?? '').includes('text/html')
  return page ? 'login' : 'unauthorized'
}

