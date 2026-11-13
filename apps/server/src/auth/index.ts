import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { HttpError, readBytes, sendJson } from '../http.ts'
import { judge, normalizeOrigin, safeTarget } from './gate.ts'
import type { GateContext, GateFacts, GatePolicy, Verdict } from './gate.ts'
import { LoginLimiter } from './limiter.ts'
import { LOGIN_CSP, renderLoginPage } from './login-page.ts'
import type { LoginPageState } from './login-page.ts'
import { TrustedProxies } from './network.ts'
import { verifyPassword } from './password.ts'
import { AuthSessions, digestOf, SESSION_LIFETIME_MS } from './sessions.ts'

export interface AuthOptions {
  readonly passwordHash: string
  readonly publicUrls?: readonly string[]
  readonly trustedProxies?: readonly string[]
  readonly now?: () => number
}

const MAX_LOGIN_BODY_BYTES = 4096
const SWEEP_MS = 30_000

export function publicOriginsOf(urls: readonly string[]): string[] {
  return urls.map((url) => {
    const origin = normalizeOrigin(url)
    if (origin === null) throw new Error(`MISHU_PUBLIC_URL: "${url}" is not an http or https URL`)
    return origin
  })
}

function factsOf(req: IncomingMessage): GateFacts {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)
  return {
    method: (req.method ?? 'GET').toUpperCase(),
    path: url.pathname,
    target: `${url.pathname}${url.search}`,
    host: req.headers.host,
    origin: first(req.headers.origin),
    cookie: req.headers.cookie,
    peer: req.socket.remoteAddress ?? '',
    forwardedProto: first(req.headers['x-forwarded-proto']),
    forwardedFor: first(req.headers['x-forwarded-for']),
    accept: first(req.headers.accept),
  }
}

function sessionCookie(context: GateContext, value: string, maxAgeSeconds: number): string {
  return `${context.cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${String(maxAgeSeconds)}${context.secure ? '; Secure' : ''}`
}

function send(res: ServerResponse, status: number, headers: Record<string, string | number>, body: string, head: boolean): void {
  res.writeHead(status, { 'cache-control': 'no-store', ...headers })
  res.end(head ? undefined : body)
}

function sendPage(res: ServerResponse, status: number, state: LoginPageState, head: boolean, extra: Record<string, string | number> = {}): void {
  const body = renderLoginPage(state)
  send(res, status, { 'content-type': 'text/html; charset=utf-8', 'content-length': Buffer.byteLength(body), 'content-security-policy': LOGIN_CSP, ...extra }, body, head)
}

interface Credentials {
  readonly password: string
  readonly to: string
  readonly json: boolean
}

async function readCredentials(req: IncomingMessage): Promise<Credentials> {
  const text = (await readBytes(req, MAX_LOGIN_BODY_BYTES)).toString('utf8')
  const json = (req.headers['content-type'] ?? '').startsWith('application/json')
  if (!json) {
    const form = new URLSearchParams(text)
    return { password: form.get('password') ?? '', to: safeTarget(form.get('to')), json }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new HttpError('bad-request', 'request body is not valid JSON')
  }
  const password = typeof parsed === 'object' && parsed !== null && 'password' in parsed && typeof parsed.password === 'string' ? parsed.password : ''
  return { password, to: '/', json }
}

export class AuthGate {
  readonly #hash: string
  readonly #sessions: AuthSessions
  readonly #limiter: LoginLimiter
  readonly #policy: GatePolicy
  readonly #authenticated = new WeakSet<IncomingMessage>()
  readonly #streams = new Map<string, Set<Socket>>()
  readonly #sweeper: NodeJS.Timeout

  constructor(options: AuthOptions) {
    this.#hash = options.passwordHash
    this.#sessions = new AuthSessions(options.now, (digest) => { this.#cut(digest) })
    this.#sweeper = setInterval(() => { this.sweep() }, SWEEP_MS)
    this.#sweeper.unref()
    this.#limiter = new LoginLimiter(options.now)
    this.#policy = {
      publicOrigins: publicOriginsOf(options.publicUrls ?? []),
      trusted: new TrustedProxies(options.trustedProxies ?? []),
      validSession: (token) => this.#sessions.valid(token),
    }
  }

  verdict(req: IncomingMessage): Verdict {
    const verdict = judge(factsOf(req), this.#policy)
    if (verdict.kind === 'allow') {
      this.#authenticated.add(req)
      if (verdict.context.token !== undefined && this.#longLived(req)) this.#watch(verdict.context.token, req.socket)
    }
    return verdict
  }

  sweep(): void {
    this.#sessions.sweep()
  }

  close(): void {
    clearInterval(this.#sweeper)
  }

  #longLived(req: IncomingMessage): boolean {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    return req.headers.upgrade !== undefined || path === '/api/events' || /^\/api\/sessions\/[^/]+\/events$/.test(path)
  }

  #watch(token: string, socket: Socket): void {
    const digest = digestOf(token)
    const sockets = this.#streams.get(digest) ?? new Set<Socket>()
    sockets.add(socket)
    this.#streams.set(digest, sockets)
    socket.once('close', () => {
      sockets.delete(socket)
      if (sockets.size === 0 && this.#streams.get(digest) === sockets) this.#streams.delete(digest)
    })
  }

  #cut(digest: string): void {
    for (const socket of this.#streams.get(digest) ?? []) socket.destroy()
    this.#streams.delete(digest)
  }

  isAuthenticated(req: IncomingMessage): boolean {
    return this.#authenticated.has(req)
  }

  async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    res.setHeader('x-frame-options', 'DENY')
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('referrer-policy', 'same-origin')
    const verdict = this.verdict(req)
    switch (verdict.kind) {
      case 'allow':
        return false
      case 'forbidden':
        sendJson(res, 403, { error: { code: 'forbidden', message: verdict.reason } })
        return true
      case 'unauthorized':
        sendJson(res, 401, { error: { code: 'unauthorized', message: 'Sign in to Mishu first.' } })
        return true
      case 'login':
        send(res, 302, { location: `/login?to=${encodeURIComponent(safeTarget(verdict.to))}` }, '', true)
        return true
      case 'public':
        await this.#publicRoute(req, res, verdict)
        return true
    }
  }

  async #publicRoute(req: IncomingMessage, res: ServerResponse, verdict: Extract<Verdict, { kind: 'public' }>): Promise<void> {
    const head = req.method === 'HEAD'
    switch (verdict.route) {
      case 'health':
        send(res, 200, { 'content-type': 'text/plain; charset=utf-8' }, 'ok\n', head)
        return
      case 'status':
        sendJson(res, 200, { required: true, authenticated: verdict.authenticated })
        return
      case 'logout':
        if (verdict.context.token !== undefined) this.#sessions.revoke(verdict.context.token)
        res.setHeader('set-cookie', sessionCookie(verdict.context, '', 0))
        sendJson(res, 200, { ok: true })
        return
      case 'login-page': {
        const url = new URL(req.url ?? '/', 'http://localhost')
        const to = safeTarget(url.searchParams.get('to'))
        if (verdict.authenticated) {
          send(res, 302, { location: to }, '', true)
          return
        }
        const notice = url.searchParams.get('expired') === '1' ? { tone: 'info' as const, text: 'Your session ended. Sign in again to continue.' } : undefined
        sendPage(res, 200, { to, ...(notice === undefined ? {} : { notice }) }, head)
        return
      }
      case 'login-submit':
        await this.#login(req, res, verdict.context)
    }
  }

  async #login(req: IncomingMessage, res: ServerResponse, context: GateContext): Promise<void> {
    const credentials = await readCredentials(req)
    const attempt = this.#limiter.check(context.client)
    if (!attempt.allowed) {
      const text = `Too many failed attempts. Try again in ${String(Math.ceil(attempt.retryAfterSeconds / 60))} minute(s).`
      if (credentials.json) sendJson(res, 429, { error: { code: 'forbidden', message: text } })
      else sendPage(res, 429, { to: credentials.to, notice: { tone: 'error', text } }, false, { 'retry-after': attempt.retryAfterSeconds })
      return
    }
    this.#limiter.record(context.client)
    if (credentials.password === '' || !(await verifyPassword(credentials.password, this.#hash))) {
      const text = 'Incorrect password.'
      if (credentials.json) sendJson(res, 401, { error: { code: 'unauthorized', message: text } })
      else sendPage(res, 401, { to: credentials.to, notice: { tone: 'error', text } }, false)
      return
    }
    this.#limiter.forgive(context.client)
    if (context.token !== undefined) this.#sessions.revoke(context.token)
    res.setHeader('set-cookie', sessionCookie(context, this.#sessions.issue(), SESSION_LIFETIME_MS / 1000))
    if (credentials.json) sendJson(res, 200, { ok: true })
    else send(res, 303, { location: credentials.to }, '', true)
  }
}
