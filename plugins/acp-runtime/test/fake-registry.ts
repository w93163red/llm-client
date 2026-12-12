import { createHash } from 'node:crypto'
import { createServer, request } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'

export interface FakeRegistry {
  readonly url: string
  readonly requests: readonly { readonly url: string; readonly authorization: string | undefined }[]
  close(): Promise<void>
}

function ustar(files: Readonly<Record<string, string>>): Buffer {
  const blocks: Buffer[] = []
  for (const [name, content] of Object.entries(files)) {
    const body = Buffer.from(content)
    const header = Buffer.alloc(512)
    header.write(`package/${name}`, 0)
    header.write('0000644\0', 100)
    header.write('0000000\0', 108)
    header.write('0000000\0', 116)
    header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124)
    header.write('00000000000\0', 136)
    header.write('        ', 148)
    header.write('0', 156)
    header.write('ustar\0', 257)
    header.write('00', 263)
    const sum = header.reduce((total, byte) => total + byte, 0)
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512))
  }
  blocks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(blocks))
}

export interface FakePackage {
  readonly name: string
  readonly version: string
  readonly bin: string
}

// The packument and the tarball of one package, served from a loopback port; with a token set, any request without it answers 401.
export async function startFakeRegistry(pkg: FakePackage, token?: string): Promise<FakeRegistry> {
  const tarball = ustar({
    'package.json': JSON.stringify({ name: pkg.name, version: pkg.version, bin: { 'agent-acp': pkg.bin } }),
    [pkg.bin]: '#!/usr/bin/env node\n',
  })
  const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`
  const requests: { url: string; authorization: string | undefined }[] = []
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    requests.push({ url: req.url ?? '', authorization: req.headers.authorization })
    if (token !== undefined && req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401).end('{}')
    } else if (req.url?.endsWith('.tgz')) {
      res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(tarball)
    } else {
      const origin = `http://${req.headers.host ?? ''}`
      const version = { name: pkg.name, version: pkg.version, bin: { 'agent-acp': pkg.bin }, dist: { tarball: `${origin}/${pkg.name}/-/${pkg.version}.tgz`, integrity } }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ name: pkg.name, 'dist-tags': { latest: pkg.version }, versions: { [pkg.version]: version } }))
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    requests,
    close: () => new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }),
  }
}

export interface FakeProxy {
  readonly url: string
  readonly requests: readonly string[]
  close(): Promise<void>
}

// An HTTP forward proxy that sends every request to one loopback port, whatever host the client asked for.
export async function startForwardProxy(targetPort: number): Promise<FakeProxy> {
  const requests: string[] = []
  const server = createServer((req, res) => {
    requests.push(req.url ?? '')
    const target = new URL(req.url ?? '')
    const upstream = request({ host: '127.0.0.1', port: targetPort, path: target.pathname + target.search, method: req.method, headers: { ...req.headers, host: target.host } }, (reply) => {
      res.writeHead(reply.statusCode ?? 502, reply.headers)
      reply.pipe(res)
    })
    req.pipe(upstream)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    requests,
    close: () => new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }),
  }
}
