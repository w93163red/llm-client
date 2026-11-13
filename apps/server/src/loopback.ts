import type { IncomingMessage } from 'node:http'
import { isLoopbackAddress } from './auth/network.ts'

const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '[::1]'])

export function isLoopbackBind(host: string): boolean {
  return LOOPBACK_NAMES.has(host.includes(':') ? `[${host}]` : host)
}

function hostnameOf(hostHeader: string): string | undefined {
  try {
    return new URL(`http://${hostHeader}`).hostname
  } catch {
    return undefined
  }
}

const PROXY_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip'] as const

export function loopbackRejection(req: IncomingMessage): string | null {
  const { host, origin } = req.headers
  const proxied = PROXY_HEADERS.find((name) => req.headers[name] !== undefined)
  if (proxied !== undefined) return `the request went through a proxy (it carries ${proxied}), so it does not come from this machine`
  const peer = req.socket.remoteAddress ?? ''
  if (!isLoopbackAddress(peer)) return `the connection comes from ${peer === '' ? 'an unknown address' : peer}, not from this machine`
  const hostname = host === undefined ? undefined : hostnameOf(host)
  if (hostname === undefined || !LOOPBACK_NAMES.has(hostname)) return `Host ${host ?? '(none)'} is not a loopback name`
  if (origin === undefined) return null
  let originHost: string
  try {
    originHost = new URL(origin).hostname
  } catch {
    return `Origin ${origin} is not a URL`
  }
  return LOOPBACK_NAMES.has(originHost) ? null : `Origin ${origin} is not a loopback origin`
}
