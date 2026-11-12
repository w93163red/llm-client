import type { IncomingMessage } from 'node:http'
import { HttpError } from './http.ts'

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

export function loopbackRejection(req: IncomingMessage): string | null {
  const { host, origin } = req.headers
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

export function requireLoopback(req: IncomingMessage): void {
  if (loopbackRejection(req) !== null) throw new HttpError('forbidden', 'the plugin manager only answers requests that come from this machine')
}
