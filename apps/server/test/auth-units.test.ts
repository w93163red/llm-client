import { describe, expect, it } from 'vitest'
import { clientAddress, hostAndOriginProblem, judge, publicRoute, readCookies, safeTarget, sessionCookieName } from '../src/auth/gate.ts'
import type { GateFacts, GatePolicy } from '../src/auth/gate.ts'
import { ALL_CLIENTS_FAILURES, LoginLimiter, PER_CLIENT_FAILURES, WINDOW_MS } from '../src/auth/limiter.ts'
import { TrustedProxies } from '../src/auth/network.ts'
import { hashPassword, isPasswordHash, verifyPassword } from '../src/auth/password.ts'
import { AuthSessions, digestOf, MAX_SESSIONS, SESSION_LIFETIME_MS } from '../src/auth/sessions.ts'
import { resolveAuth } from '../src/auth/config.ts'
import { applyFlags, resolveConfig, rootRefusal } from '../src/config.ts'

describe('password hashes', () => {
  it('verifies the password it hashed and no other', async () => {
    const stored = await hashPassword('correct horse battery')
    expect(stored).toMatch(/^scrypt:32768:8:1:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]{43}$/)
    expect(await verifyPassword('correct horse battery', stored)).toBe(true)
    expect(await verifyPassword('correct horse batterz', stored)).toBe(false)
    expect(await verifyPassword('', stored)).toBe(false)
  })

  it('salts every hash', async () => {
    expect(await hashPassword('same password')).not.toBe(await hashPassword('same password'))
  })

  it('treats a visually identical password as the same one', async () => {
    const stored = await hashPassword('café au lait')
    expect(await verifyPassword('café au lait', stored)).toBe(true)
  })

  it('refuses a malformed or hostile hash and an oversized password', async () => {
    expect(isPasswordHash('plain text')).toBe(false)
    expect(isPasswordHash('scrypt:32768:8:1:AAAA:BBBB')).toBe(false)
    expect(isPasswordHash('scrypt:3:8:1:AAAAAAAAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB')).toBe(false)
    expect(await verifyPassword('whatever', 'scrypt:1048576:99:1:AAAAAAAAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB')).toBe(false)
    expect(await verifyPassword('x'.repeat(2000), await hashPassword('x'.repeat(8)))).toBe(false)
  })
})

describe('sessions', () => {
  it('knows a token it issued until it expires or is revoked', () => {
    let now = 5000
    const sessions = new AuthSessions(() => now)
    const token = sessions.issue()
    expect(sessions.valid(token)).toBe(true)
    expect(sessions.valid(`${token}x`)).toBe(false)
    now += SESSION_LIFETIME_MS
    expect(sessions.valid(token)).toBe(false)
    const second = sessions.issue()
    sessions.revoke(second)
    expect(sessions.valid(second)).toBe(false)
  })

  it('drops the oldest session when there are too many', () => {
    const sessions = new AuthSessions()
    const first = sessions.issue()
    for (let i = 0; i < MAX_SESSIONS; i++) sessions.issue()
    expect(sessions.valid(first)).toBe(false)
  })
})

describe('the login limiter', () => {
  it('allows five attempts per client in fifteen minutes and says when to come back', () => {
    let now = 0
    const limiter = new LoginLimiter(() => now)
    for (let i = 0; i < PER_CLIENT_FAILURES; i++) {
      expect(limiter.check('a')).toEqual({ allowed: true })
      limiter.record('a')
      now += 1000
    }
    expect(limiter.check('a')).toEqual({ allowed: false, retryAfterSeconds: WINDOW_MS / 1000 - 5 })
    expect(limiter.check('b')).toEqual({ allowed: true })
    now = WINDOW_MS
    expect(limiter.check('a')).toEqual({ allowed: true })
  })

  it('lets a client that signed in before through the all-clients limit, but not past its own', () => {
    const limiter = new LoginLimiter(() => 0)
    limiter.record('owner')
    limiter.forgive('owner')
    for (let i = 0; i < ALL_CLIENTS_FAILURES; i++) limiter.record(`spray-${String(i)}`)
    expect(limiter.check('owner')).toEqual({ allowed: true })
    expect(limiter.check('stranger')).toEqual({ allowed: false, retryAfterSeconds: WINDOW_MS / 1000 })
    for (let i = 0; i < PER_CLIENT_FAILURES; i++) limiter.record('owner')
    expect(limiter.check('owner').allowed).toBe(false)
  })

  it('forgives a client that signed in', () => {
    const limiter = new LoginLimiter(() => 0)
    for (let i = 0; i < 4; i++) limiter.record('a')
    limiter.record('a')
    limiter.forgive('a')
    expect(limiter.check('a')).toEqual({ allowed: true })
  })

  it('stops everyone once the whole server saw too many failures', () => {
    const limiter = new LoginLimiter(() => 0)
    for (let i = 0; i < ALL_CLIENTS_FAILURES; i++) limiter.record(`client-${String(i)}`)
    expect(limiter.check('a new client')).toEqual({ allowed: false, retryAfterSeconds: WINDOW_MS / 1000 })
  })
})

describe('sessions that end', () => {
  it('tells its owner which session ended, on revoke, on expiry and when pushed out', () => {
    let now = 0
    const ended: string[] = []
    const sessions = new AuthSessions(() => now, (digest) => { ended.push(digest) })
    const first = sessions.issue()
    const second = sessions.issue()
    sessions.revoke(first)
    expect(ended).toEqual([digestOf(first)])
    now = SESSION_LIFETIME_MS
    sessions.sweep()
    expect(ended).toEqual([digestOf(first), digestOf(second)])
    sessions.revoke(second)
    expect(ended).toHaveLength(2)
  })
})

describe('trusted proxies', () => {
  it('matches single addresses, ranges and IPv4-mapped addresses', () => {
    const trusted = new TrustedProxies(['10.0.0.0/8', '::1', '192.168.1.5'])
    expect(trusted.trusts('10.4.5.6')).toBe(true)
    expect(trusted.trusts('::ffff:10.4.5.6')).toBe(true)
    expect(trusted.trusts('::1')).toBe(true)
    expect(trusted.trusts('192.168.1.5')).toBe(true)
    expect(trusted.trusts('192.168.1.6')).toBe(false)
    expect(trusted.trusts('11.0.0.1')).toBe(false)
    expect(new TrustedProxies([]).trusts('127.0.0.1')).toBe(false)
  })

  it('names a bad entry', () => {
    expect(() => new TrustedProxies(['nginx'])).toThrow('"nginx" is not an IP address')
    expect(() => new TrustedProxies(['10.0.0.0/40'])).toThrow('invalid prefix length')
  })
})

describe('the client behind the proxies', () => {
  const trusted = new TrustedProxies(['127.0.0.1', '10.0.0.0/8'])
  it('is the connecting address when the peer is not trusted', () => {
    expect(clientAddress('203.0.113.9', '1.2.3.4', trusted)).toBe('203.0.113.9')
  })
  it('is the right-most forwarded address that is not a trusted proxy', () => {
    expect(clientAddress('127.0.0.1', '6.6.6.6, 203.0.113.9, 10.1.1.1', trusted)).toBe('203.0.113.9')
    expect(clientAddress('127.0.0.1', '10.1.1.1', trusted)).toBe('127.0.0.1')
    expect(clientAddress('127.0.0.1', undefined, trusted)).toBe('127.0.0.1')
  })
  it('falls back to the peer when the forwarded chain holds garbage', () => {
    expect(clientAddress('127.0.0.1', 'unknown', trusted)).toBe('127.0.0.1')
  })
  it('groups IPv6 clients by their /64', () => {
    expect(clientAddress('2001:db8:1:2:aaaa:bbbb:cccc:dddd', undefined, trusted)).toBe('2001:db8:1:2::/64')
    expect(clientAddress('2001:db8:1:2::1', undefined, trusted)).toBe('2001:db8:1:2::/64')
    expect(clientAddress('2001:db8::1', undefined, trusted)).toBe('2001:db8:0:0::/64')
  })
})

describe('gate pieces', () => {
  it('reads one cookie out of a header', () => {
    expect(readCookies('a=1; mishu_session_80=tok; b=2', 'mishu_session_80')).toEqual(['tok'])
    expect(readCookies('a=1', 'mishu_session_80')).toEqual([])
    expect(readCookies(undefined, 'x')).toEqual([])
  })

  it('reads every cookie of one name, so a planted one cannot hide the real one', () => {
    expect(readCookies('mishu_session_80=junk; mishu_session_80=good', 'mishu_session_80')).toEqual(['junk', 'good'])
  })

  it('names the cookie by port, or with the __Host- prefix when secure', () => {
    expect(sessionCookieName(false, '4317')).toBe('mishu_session_4317')
    expect(sessionCookieName(false, '')).toBe('mishu_session_80')
    expect(sessionCookieName(true, '4317')).toBe('__Host-mishu_session')
  })

  it('knows its five public routes and nothing else', () => {
    expect(publicRoute('GET', '/login')).toBe('login-page')
    expect(publicRoute('HEAD', '/login')).toBe('login-page')
    expect(publicRoute('POST', '/login')).toBe('login-submit')
    expect(publicRoute('GET', '/healthz')).toBe('health')
    expect(publicRoute('GET', '/api/auth/status')).toBe('status')
    expect(publicRoute('POST', '/api/auth/logout')).toBe('logout')
    expect(publicRoute('POST', '/healthz')).toBeNull()
    expect(publicRoute('GET', '/api/auth/logout')).toBeNull()
    expect(publicRoute('GET', '/login/')).toBeNull()
    expect(publicRoute('GET', '/api/sessions')).toBeNull()
  })

  it('keeps a redirect target on this site and away from the API', () => {
    expect(safeTarget('/sessions/abc?x=1#y')).toBe('/sessions/abc?x=1#y')
    for (const bad of ['//evil', '/\\evil', 'http://evil', 'evil', '/a\nb', '/api/sessions', '/login?to=/', '/x\\y', '/\u2713', '/caf\u00e9', '/a\u007fb', null, undefined, `/${'a'.repeat(3000)}`]) {
      expect(safeTarget(bad)).toBe('/')
    }
  })

  it('judges a request from plain facts', () => {
    const policy: GatePolicy = { publicOrigins: [], trusted: new TrustedProxies([]), validSession: (token) => token === 'good' }
    const facts: GateFacts = { method: 'GET', path: '/api/sessions', target: '/api/sessions', host: 'h:1', origin: undefined, cookie: 'mishu_session_1=good', peer: '9.9.9.9', forwardedProto: undefined, forwardedFor: undefined, accept: undefined }
    expect(judge(facts, policy).kind).toBe('allow')
    expect(judge({ ...facts, cookie: 'mishu_session_1=bad' }, policy).kind).toBe('unauthorized')
    expect(judge({ ...facts, origin: 'http://other' }, policy).kind).toBe('forbidden')
  })

  it('takes the nearest proxy value of X-Forwarded-Proto, the last one', () => {
    const policy: GatePolicy = { publicOrigins: [], trusted: new TrustedProxies(['10.0.0.0/8']), validSession: () => true }
    const facts: GateFacts = { method: 'GET', path: '/healthz', target: '/healthz', host: 'h:1', origin: undefined, cookie: undefined, peer: '10.1.1.1', forwardedProto: 'http, https', forwardedFor: undefined, accept: undefined }
    const secureOf = (proto: string) => {
      const verdict = judge({ ...facts, forwardedProto: proto }, policy)
      return verdict.kind === 'public' && verdict.context.secure
    }
    expect(secureOf('http, https')).toBe(true)
    expect(secureOf('https, http')).toBe(false)
    expect(secureOf('https')).toBe(true)
  })

  it('accepts a session when a planted cookie of the same name comes first', () => {
    const policy: GatePolicy = { publicOrigins: [], trusted: new TrustedProxies([]), validSession: (token) => token === 'good' }
    const facts: GateFacts = { method: 'GET', path: '/api/sessions', target: '/api/sessions', host: 'h:1', origin: undefined, cookie: 'mishu_session_1=junk; mishu_session_1=good', peer: '9.9.9.9', forwardedProto: undefined, forwardedFor: undefined, accept: undefined }
    expect(judge(facts, policy).kind).toBe('allow')
  })

  it('puts Host rules in one place: loopback names only, a configured list, or any', () => {
    expect(hostAndOriginProblem('evil.example', undefined, { publicOrigins: [], anyHost: false })).toBe('Host evil.example is not a loopback name')
    expect(hostAndOriginProblem('127.0.0.1:4317', 'http://127.0.0.1:4317', { publicOrigins: [], anyHost: false })).toBeNull()
    expect(hostAndOriginProblem('127.0.0.1:4317', 'http://evil.example', { publicOrigins: [], anyHost: false })).toBe('Origin http://evil.example does not match Host 127.0.0.1:4317')
    expect(hostAndOriginProblem('evil.example', undefined, { publicOrigins: [], anyHost: true })).toBeNull()
    expect(hostAndOriginProblem('evil.example', undefined, { publicOrigins: ['https://mishu.example.com'], anyHost: false })).toContain('is not one of the configured public URLs')
  })
})

describe('resolving the auth settings', () => {
  it('has no sign-in when no password is set', async () => {
    expect(await resolveAuth({})).toEqual({ auth: undefined, openNetwork: false, hostGuard: { publicUrls: [], anyHost: false }, terminals: true, warnings: [] })
  })

  it('hashes a plain password in memory', async () => {
    const { auth } = await resolveAuth({ MISHU_PASSWORD: 'hunter2hunter2' })
    expect(await verifyPassword('hunter2hunter2', auth?.passwordHash ?? '')).toBe(true)
  })

  it('takes a ready hash, a public URL list and trusted proxies', async () => {
    const stored = await hashPassword('hunter2hunter2')
    const { auth, warnings } = await resolveAuth({ MISHU_HASHED_PASSWORD: stored, MISHU_PUBLIC_URL: 'https://a.example, http://b.example:8080', MISHU_TRUSTED_PROXIES: '10.0.0.0/8, ::1', MISHU_TERMINALS: '0' })
    expect(auth).toEqual({ passwordHash: stored, publicUrls: ['https://a.example', 'http://b.example:8080'], trustedProxies: ['10.0.0.0/8', '::1'] })
    expect(warnings).toEqual([])
  })

  it('warns when the public URL is https but no proxy is trusted', async () => {
    const { warnings } = await resolveAuth({ MISHU_PASSWORD: 'hunter2hunter2', MISHU_PUBLIC_URL: 'https://a.example' })
    expect(warnings).toEqual(['MISHU_PUBLIC_URL is https but MISHU_TRUSTED_PROXIES is empty, so the session cookie is not marked Secure. Add the address of your reverse proxy.'])
  })

  it('reads the public URL and the allowed hosts for a server with no password', async () => {
    const resolved = await resolveAuth({ MISHU_AUTH: 'none', MISHU_PUBLIC_URL: 'https://a.example', MISHU_ALLOWED_HOSTS: '*' })
    expect(resolved.hostGuard).toEqual({ publicUrls: ['https://a.example'], anyHost: true })
  })

  it('lets MISHU_AUTH=none through with a loud warning', async () => {
    const resolved = await resolveAuth({ MISHU_AUTH: 'none' })
    expect(resolved.openNetwork).toBe(true)
    expect(resolved.warnings[0]).toContain('anyone who can reach this port can run code as this user')
  })

  it.each([
    [{ MISHU_AUTH: 'maybe' }, 'MISHU_AUTH must be "password" or "none"'],
    [{ MISHU_AUTH: 'password' }, 'MISHU_AUTH=password needs'],
    [{ MISHU_REQUIRE_PASSWORD: '1' }, 'MISHU_REQUIRE_PASSWORD=1: set MISHU_HASHED_PASSWORD'],
    [{ MISHU_REQUIRE_PASSWORD: '1', MISHU_AUTH: 'none' }, 'MISHU_REQUIRE_PASSWORD=1: set MISHU_HASHED_PASSWORD'],
    [{ MISHU_AUTH: 'none', MISHU_PASSWORD: 'hunter2hunter2' }, 'contradicts'],
    [{ MISHU_PASSWORD: 'short' }, 'at least 8 characters'],
    [{ MISHU_HASHED_PASSWORD: 'hunter2hunter2' }, 'not a hash made by'],
    [{ MISHU_PASSWORD: 'hunter2hunter2', MISHU_HASHED_PASSWORD: 'x' }, 'not both'],
    [{ MISHU_PASSWORD: 'hunter2hunter2', MISHU_PUBLIC_URL: 'ftp://x' }, 'is not an http or https URL'],
    [{ MISHU_PASSWORD: 'hunter2hunter2', MISHU_TRUSTED_PROXIES: 'proxy' }, '"proxy" is not an IP address'],
  ])('rejects %j', async (env, message) => {
    await expect(resolveAuth(env)).rejects.toThrow(message)
  })
})

describe('running as root', () => {
  it('is refused unless the container switch is set', () => {
    expect(rootRefusal(0, {})).toContain('will not run as root')
    expect(rootRefusal(0, { MISHU_ALLOW_ROOT: '1' })).toBeNull()
    expect(rootRefusal(1000, {})).toBeNull()
    expect(rootRefusal(undefined, {})).toBeNull()
  })
})

describe('command line options', () => {
  it('lets a flag override the environment', () => {
    const config = resolveConfig({ MISHU_PORT: '1', MISHU_HOST: '127.0.0.1' }, '/home/u', ['--port', '4400', '--host=0.0.0.0', '--data-dir', '/srv/mishu', '--web-dir=/usr/share/mishu/web', '--safe-mode'])
    expect(config).toMatchObject({ port: 4400, host: '0.0.0.0', dataDir: '/srv/mishu', webDir: '/usr/share/mishu/web', safeMode: true })
  })

  it('rejects an unknown option and a flag without a value', () => {
    expect(() => applyFlags({}, ['--bogus'])).toThrow('unknown option --bogus')
    expect(() => applyFlags({}, ['--port'])).toThrow('--port needs a value')
  })
})
