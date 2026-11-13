import { isIP } from 'node:net'
import { normalizeAddress } from './network.ts'
import type { TrustedProxies } from './network.ts'

export const PUBLIC_ROUTES = ['login-page', 'login-submit', 'health', 'status', 'logout'] as const
export type PublicRoute = (typeof PUBLIC_ROUTES)[number]

export interface GateFacts {
  readonly method: string
  readonly path: string
  readonly target: string
  readonly host: string | undefined
  readonly origin: string | undefined
  readonly cookie: string | undefined
  readonly peer: string
  readonly forwardedProto: string | undefined
  readonly forwardedFor: string | undefined
  readonly accept: string | undefined
}

export interface GatePolicy {
  readonly publicOrigins: readonly string[]
  readonly trusted: TrustedProxies
  readonly validSession: (token: string) => boolean
}

export interface GateContext {
  readonly secure: boolean
  readonly client: string
  readonly cookieName: string
  readonly token: string | undefined
}

export type Verdict =
  | { readonly kind: 'forbidden'; readonly reason: string }
  | { readonly kind: 'public'; readonly route: PublicRoute; readonly authenticated: boolean; readonly context: GateContext }
  | { readonly kind: 'allow'; readonly context: GateContext }
  | { readonly kind: 'login'; readonly to: string }
  | { readonly kind: 'unauthorized' }

const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '[::1]'])
const SESSION_COOKIE = 'mishu_session'

function hostKey(url: URL): string {
  const port = url.port === '' || url.port === '80' || url.port === '443' ? '' : `:${url.port}`
  return `${url.hostname}${port}`
}

function parseHostHeader(host: string): URL | null {
  if (host === '' || /[\s/\\@?#]/.test(host)) return null
  try {
    return new URL(`http://${host}`)
  } catch {
    return null
  }
}

export function normalizeOrigin(raw: string): string | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  return `${url.protocol}//${hostKey(url)}`
}

function ipv6Prefix(address: string): string {
  const [head = '', tail] = address.split('::')
  const front = head === '' ? [] : head.split(':')
  const back = tail === undefined || tail === '' ? [] : tail.split(':')
  const fill = tail === undefined ? [] : Array<string>(Math.max(0, 8 - front.length - back.length)).fill('0')
  return [...front, ...fill, ...back].slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')
}

function clientKey(address: string): string {
  const normal = normalizeAddress(address)
  return isIP(normal) === 6 ? `${ipv6Prefix(normal)}::/64` : normal
}

export function clientAddress(peer: string, forwardedFor: string | undefined, trusted: TrustedProxies): string {
  if (!trusted.trusts(peer)) return clientKey(peer)
  const hops = (forwardedFor ?? '').split(',').map((hop) => hop.trim()).filter((hop) => hop !== '')
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = hops[i] ?? ''
    if (isIP(normalizeAddress(hop)) === 0) return clientKey(peer)
    if (!trusted.trusts(hop)) return clientKey(hop)
  }
  return clientKey(peer)
}

function requestProto(facts: GateFacts, trusted: TrustedProxies): 'http' | 'https' {
  if (!trusted.trusts(facts.peer)) return 'http'
  const nearest = (facts.forwardedProto ?? '').split(',').at(-1)?.trim().toLowerCase()
  return nearest === 'https' ? 'https' : 'http'
}

export function sessionCookieName(secure: boolean, hostPort: string): string {
  return secure ? `__Host-${SESSION_COOKIE}` : `${SESSION_COOKIE}_${hostPort === '' ? '80' : hostPort}`
}

export function readCookies(header: string | undefined, name: string): string[] {
  const values: string[] = []
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at !== -1 && part.slice(0, at).trim() === name) values.push(part.slice(at + 1).trim())
  }
  return values
}

function hostProblem(hostUrl: URL, publicOrigins: readonly string[]): string | null {
  if (publicOrigins.length === 0 || LOOPBACK_NAMES.has(hostUrl.hostname)) return null
  const allowed = publicOrigins.map((origin) => hostKey(new URL(origin)))
  return allowed.includes(hostKey(hostUrl)) ? null : `Host ${hostUrl.host} is not one of the configured public URLs`
}

function originProblem(origin: string | undefined, hostUrl: URL, publicOrigins: readonly string[]): string | null {
  if (origin === undefined) return null
  const normal = normalizeOrigin(origin)
  if (normal === null) return `Origin ${origin} is not an http or https origin`
  const sameHost = hostKey(new URL(normal)) === hostKey(hostUrl)
  const accepted = publicOrigins.length === 0 ? sameHost : publicOrigins.includes(normal) || (LOOPBACK_NAMES.has(hostUrl.hostname) && sameHost)
  return accepted ? null : `Origin ${origin} does not match Host ${hostUrl.host}`
}

export function publicRoute(method: string, path: string): PublicRoute | null {
  const read = method === 'GET' || method === 'HEAD'
  if (path === '/login') return read ? 'login-page' : method === 'POST' ? 'login-submit' : null
  if (path === '/healthz') return read ? 'health' : null
  if (path === '/api/auth/status') return read ? 'status' : null
  if (path === '/api/auth/logout') return method === 'POST' ? 'logout' : null
  return null
}

export interface HostRules {
  readonly publicOrigins: readonly string[]
  readonly anyHost: boolean
}

const MALFORMED_HOST = 'the Host header is missing or malformed'

function hostUrlProblem(hostUrl: URL, origin: string | undefined, rules: HostRules): string | null {
  if (!rules.anyHost) {
    const refusal = rules.publicOrigins.length === 0 && !LOOPBACK_NAMES.has(hostUrl.hostname) ? `Host ${hostUrl.host} is not a loopback name` : hostProblem(hostUrl, rules.publicOrigins)
    if (refusal !== null) return refusal
  }
  return originProblem(origin, hostUrl, rules.publicOrigins)
}

export function hostAndOriginProblem(host: string | undefined, origin: string | undefined, rules: HostRules): string | null {
  const hostUrl = host === undefined ? null : parseHostHeader(host)
  return hostUrl === null ? MALFORMED_HOST : hostUrlProblem(hostUrl, origin, rules)
}

export function judge(facts: GateFacts, policy: GatePolicy): Verdict {
  const hostUrl = facts.host === undefined ? null : parseHostHeader(facts.host)
  if (hostUrl === null) return { kind: 'forbidden', reason: MALFORMED_HOST }
  const refusal = hostUrlProblem(hostUrl, facts.origin, { publicOrigins: policy.publicOrigins, anyHost: policy.publicOrigins.length === 0 })
  if (refusal !== null) return { kind: 'forbidden', reason: refusal }

  const secure = requestProto(facts, policy.trusted) === 'https'
  const cookieName = sessionCookieName(secure, hostUrl.port)
  const offered = readCookies(facts.cookie, cookieName)
  const live = offered.find((value) => value !== '' && policy.validSession(value))
  const token = live ?? offered[0]
  const authenticated = live !== undefined
  const context: GateContext = { secure, cookieName, token, client: clientAddress(facts.peer, facts.forwardedFor, policy.trusted) }

  const route = publicRoute(facts.method, facts.path)
  if (route !== null) return { kind: 'public', route, authenticated, context }
  if (authenticated) return { kind: 'allow', context }
  const navigation = (facts.method === 'GET' || facts.method === 'HEAD') && !facts.path.startsWith('/api/') && (facts.accept ?? '').includes('text/html')
  return navigation ? { kind: 'login', to: facts.target } : { kind: 'unauthorized' }
}

export function safeTarget(raw: string | null | undefined): string {
  if (raw === null || raw === undefined || raw.length > 2048 || !/^\/(?![/\\])[\x20-\x5b\x5d-\x7e]*$/.test(raw)) return '/'
  const path = raw.split(/[?#]/)[0] ?? ''
  return path === '/login' || path.startsWith('/api/') ? '/' : raw
}
