import { createServer } from 'node:net'
import type { Server } from 'node:net'

export async function reserveFreePorts(count: number): Promise<number[]> {
  const servers: Server[] = []
  const ports: number[] = []
  for (let i = 0; i < count; i++) {
    const server = createServer()
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    servers.push(server)
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('a listening TCP server has no port')
    ports.push(address.port)
  }
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))))
  return ports
}

export async function reserveFreePort(): Promise<number> {
  const [port] = await reserveFreePorts(1)
  if (port === undefined) throw new Error('no port was reserved')
  return port
}
