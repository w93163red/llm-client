import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'

async function reserveDistinctFreePorts(count: number): Promise<number[]> {
  const servers: Server[] = []
  const ports: number[] = []
  for (let i = 0; i < count; i++) {
    const server = createServer()
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    servers.push(server)
    ports.push((server.address() as AddressInfo).port)
  }
  for (const server of servers) server.close()
  return ports
}

console.log((await reserveDistinctFreePorts(Number(process.argv[2] ?? '1'))).join(' '))
