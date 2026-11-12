import { Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import { resolveConfig } from './config.ts'
import { DataDirLockedError } from './data-dir-lock.ts'
import { describeLoginEnv, resolveLoginEnv } from './login-env.ts'
import { createMishuServer, SAFE_MODE_HINT } from './server.ts'

function lanUrls(port: number): string[] {
  return Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter((address) => address.family === 'IPv4' && !address.internal)
    .map((address) => `http://${address.address}:${String(port)}`)
}

const EXIT_DATA_DIR_LOCKED = 3

const { loginEnv, ...config } = resolveConfig(process.env, undefined, process.argv.slice(2))
let env = process.env
if (loginEnv) {
  const login = await resolveLoginEnv(process.env)
  console.log(describeLoginEnv(login))
  env = login.env
}
const server = await createMishuServer({ ...config, env }).catch((error: unknown) => {
  if (!(error instanceof DataDirLockedError)) {
    if (!config.safeMode) console.error(SAFE_MODE_HINT)
    throw error
  }
  console.error(error.message)
  process.exit(EXIT_DATA_DIR_LOCKED)
})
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
  const onShellGone = () => {
    process.kill(process.pid, 'SIGTERM')
  }
  lifeline.on('close', onShellGone)
  lifeline.on('error', onShellGone)
  lifeline.resume()
}
