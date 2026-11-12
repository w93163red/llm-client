import type { IncomingMessage } from 'node:http'
import { HttpError } from './http.ts'

const LOOPBACK_NAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])

function hostnameOf(authority: string): string {
  return new URL(`http://${authority}`).hostname
}

// A browser page on another site can send a request to 127.0.0.1, and a DNS name can be pointed at it. Routes that run code or change what runs answer only to a loopback Host and a loopback Origin.
export function requireLoopback(req: IncomingMessage): void {
  const host = req.headers.host
  const origin = req.headers.origin
  const hostOk = host !== undefined && isLoopback(() => hostnameOf(host))
  const originOk = origin === undefined || isLoopback(() => new URL(origin).hostname)
  if (!hostOk || !originOk) throw new HttpError('forbidden', 'the plugin manager only answers requests that come from this machine')
}

function isLoopback(read: () => string): boolean {
  try {
    return LOOPBACK_NAMES.has(read())
  } catch {
    return false
  }
}
