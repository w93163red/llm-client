import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'

const count = Number(process.argv[2] ?? '1')

// All sockets stay bound until every port is known, so one call never returns the same port twice.
const servers: Server[] = []
const ports: number[] = []
for (let i = 0; i < count; i++) {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push(server)
  ports.push((server.address() as AddressInfo).port)
}
console.log(ports.join(' '))
for (const server of servers) server.close()
