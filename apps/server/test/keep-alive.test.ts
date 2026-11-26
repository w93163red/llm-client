import { connect } from 'node:net'
import type { Socket } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MishuServer } from '../src/index.ts'
import { removeDir, startServer, tempDir } from './helpers.ts'

let dir = ''
let server: MishuServer | undefined
const sockets: Socket[] = []

beforeEach(async () => {
  dir = await tempDir()
})
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy()
  await server?.close()
  server = undefined
  await removeDir(dir)
})

const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

function readResponse(socket: Socket): Promise<string> {
  return new Promise((resolve, reject) => {
    let received = ''
    const onData = (chunk: Buffer) => {
      received += chunk.toString('utf8')
      const end = received.indexOf('\r\n\r\n')
      if (end < 0) return
      const length = /content-length: (\d+)/i.exec(received.slice(0, end))
      if (length === null || received.length >= end + 4 + Number(length[1])) {
        cleanup()
        resolve(received)
      }
    }
    const onClose = () => {
      cleanup()
      reject(new Error(`socket closed before a full response: ${JSON.stringify(received)}`))
    }
    const cleanup = () => {
      socket.off('data', onData)
      socket.off('close', onClose)
    }
    socket.on('data', onData)
    socket.on('close', onClose)
  })
}

describe('keep-alive sockets', () => {
  it('serves a second request on a socket that sat idle past the Node default of 5 s plus its 1 s buffer', async () => {
    server = await startServer(dir)
    const { port } = new URL(server.url)
    const socket = connect({ host: '127.0.0.1', port: Number(port) })
    sockets.push(socket)
    const get = `GET /api/agents HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: keep-alive\r\n\r\n`

    socket.write(get)
    expect(await readResponse(socket)).toMatch(/^HTTP\/1\.1 200 /)

    await sleep(6500)
    expect(socket.destroyed).toBe(false)

    socket.write(get)
    expect(await readResponse(socket)).toMatch(/^HTTP\/1\.1 200 /)
    expect(socket.destroyed).toBe(false)
  }, 20_000)
})
