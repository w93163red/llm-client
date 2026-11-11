import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
}

async function fileAt(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

function send(res: ServerResponse, req: IncomingMessage, path: string, immutable: boolean): void {
  res.writeHead(200, {
    'content-type': TYPES[extname(path)] ?? 'application/octet-stream',
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  createReadStream(path).on('error', () => { res.destroy() }).pipe(res)
}

function notFound(res: ServerResponse): void {
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
  res.end('Not found')
}

/**
 * Serves the built web app from `root`. A path that names no file and has no
 * extension is a client-side route, so it gets index.html; a missing asset is a 404.
 */
export async function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string, root: string): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' })
    res.end()
    return
  }
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    notFound(res)
    return
  }
  const relative = normalize(decoded).replace(/^[/\\]+/, '')
  const candidate = join(root, relative)
  if (relative !== '' && (await fileAt(candidate))) {
    send(res, req, candidate, relative.startsWith(`assets${sep}`))
    return
  }
  const index = join(root, 'index.html')
  if (extname(relative) === '' && (await fileAt(index))) {
    send(res, req, index, false)
    return
  }
  notFound(res)
}
