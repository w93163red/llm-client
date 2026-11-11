import { Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import { resolveConfig } from './config.ts'
import { createMishuServer } from './server.ts'

function lanUrls(port: number): string[] {
  return Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter((address) => address.family === 'IPv4' && !address.internal)
    .map((address) => `http://${address.address}:${String(port)}`)
}

const config = resolveConfig(process.env)
const server = await createMishuServer(config)
const { port } = new URL(server.url)
console.log(`Mishu server listening on ${server.url} (data in ${config.dataDir}${config.webDir === undefined ? '' : `, web app from ${config.webDir}`})`)
if (config.host === '0.0.0.0' || config.host === '::') {
  for (const url of lanUrls(Number(port))) console.log(`  on the LAN: ${url}`)
}

let closing = false
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (closing) return
    closing = true
    void server.close().then(() => {
      process.exit(0)
    })
  })
}

const parentPipeFd = Number(process.env['MISHU_PARENT_PIPE_FD'])
if (Number.isInteger(parentPipeFd) && parentPipeFd > 2) {
  const lifeline = new Socket({ fd: parentPipeFd, readable: true, writable: false })
  lifeline.on('close', () => {
    process.kill(process.pid, 'SIGTERM')
  })
  lifeline.on('error', () => {
    process.kill(process.pid, 'SIGTERM')
  })
  lifeline.resume()
}
