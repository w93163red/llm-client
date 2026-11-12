import type { IncomingMessage, ServerResponse } from 'node:http'
import { HttpError } from './http.ts'

export interface RouteContext {
  readonly req: IncomingMessage
  readonly url: URL
  readonly params: Readonly<Record<string, string>>
}

type Handler = (ctx: RouteContext, res: ServerResponse) => void | Promise<void>

interface Route {
  readonly method: string
  readonly segments: readonly string[]
  readonly handler: Handler
}

export class Router {
  readonly #routes: Route[] = []

  add(method: 'GET' | 'POST' | 'DELETE', template: string, handler: Handler): void {
    this.#routes.push({ method, segments: template.split('/'), handler })
  }

  async dispatch(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const parts = url.pathname.split('/')
    let pathMatched = false
    for (const route of this.#routes) {
      const params = match(route.segments, parts)
      if (!params) continue
      pathMatched = true
      if (route.method !== req.method) continue
      await route.handler({ req, url, params }, res)
      return
    }
    throw pathMatched ? new HttpError('bad-request', `${req.method ?? ''} is not allowed on ${url.pathname}`) : new HttpError('not-found', `no route ${url.pathname}`)
  }
}

function match(template: readonly string[], parts: readonly string[]): Record<string, string> | null {
  if (template.length !== parts.length) return null
  const params: Record<string, string> = {}
  for (const [i, segment] of template.entries()) {
    const part = parts[i] ?? ''
    if (segment.startsWith(':')) {
      if (part === '') return null
      params[segment.slice(1)] = decodeURIComponent(part)
    } else if (segment !== part) return null
  }
  return params
}
