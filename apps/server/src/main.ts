import { Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import { resolveAuth } from './auth/config.ts'
import { runHashPassword } from './auth/hash-command.ts'
import { resolveConfig, rootRefusal } from './config.ts'
import { DataDirLockedError } from './data-dir-lock.ts'
import { describeLoginEnv, resolveLoginEnv } from './login-env.ts'
import { createMishuServer, SAFE_MODE_HINT, UnsafeBindError } from './server.ts'

const USAGE = `Usage: mishu-server [options]
       mishu-server hash-password

Options (each also has an environment variable):
  --host <address>     MISHU_HOST       address to listen on (default 127.0.0.1)
  --port <port>        MISHU_PORT       port to listen on (default 4317)
  --data-dir <folder>  MISHU_DATA_DIR   where Mishu keeps its data (default ~/.mishu)
  --web-dir <folder>   MISHU_WEB_DIR    folder with the built web app
  --safe-mode          MISHU_SAFE_MODE  run only the core plugins

Sign-in (environment only):
  MISHU_HASHED_PASSWORD    a hash from "mishu-server hash-password"
  MISHU_PASSWORD           a plain password, hashed in memory at start
  MISHU_AUTH=none          serve without sign-in; only behind something that already signs people in (needs MISHU_PUBLIC_URL)
  MISHU_ALLOWED_HOSTS=*    without a password, accept any Host header (development only)
  MISHU_PUBLIC_URL         the URL people type, comma separated; Host and Origin must match it
  MISHU_TRUSTED_PROXIES    addresses of reverse proxies whose X-Forwarded-* headers to believe
  MISHU_TERMINALS=0        switch the terminal panel off
  MISHU_ALLOW_ROOT=1       run as root anyway (inside a container)
`

const EXIT_BAD_CONFIG = 2
const EXIT_DATA_DIR_LOCKED = 3

function lanUrls(port: number): string[] {
  return Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter((address) => address.family === 'IPv4' && !address.internal)
    .map((address) => `http://${address.address}:${String(port)}`)
}

function refuse(message: string): never {
  console.error(message)
  process.exit(EXIT_BAD_CONFIG)
}

const argv = process.argv.slice(2)
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(USAGE)
  process.exit(0)
}
if (argv[0] === 'hash-password') {
  await runHashPassword(process.stdin, process.stdout).catch((error: unknown) => refuse(error instanceof Error ? error.message : String(error)))
  process.exit(0)
}

const refusedAsRoot = rootRefusal(process.getuid?.(), process.env)
if (refusedAsRoot !== null) refuse(refusedAsRoot)

const settings = (() => {
  try {
    return resolveConfig(process.env, undefined, argv)
  } catch (error) {
    return refuse(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`)
  }
})()
const { loginEnv, ...config } = settings
const resolved = await resolveAuth(process.env).catch((error: unknown) => refuse(error instanceof Error ? error.message : String(error)))
for (const warning of resolved.warnings) console.warn(`WARNING: ${warning}`)
delete process.env['MISHU_PASSWORD']
delete process.env['MISHU_HASHED_PASSWORD']
let env = process.env
if (loginEnv) {
  const login = await resolveLoginEnv(process.env)
  console.log(describeLoginEnv(login))
  env = login.env
}
const server = await createMishuServer({
  ...config,
  env,
  ...(resolved.auth === undefined ? {} : { auth: resolved.auth }),
  openNetwork: resolved.openNetwork,
  hostGuard: resolved.hostGuard,
  terminals: resolved.terminals,
}).catch((error: unknown) => {
  if (error instanceof UnsafeBindError) refuse(error.message)
  if (!(error instanceof DataDirLockedError)) {
    if (!config.safeMode) console.error(SAFE_MODE_HINT)
    throw error
  }
  console.error(error.message)
  process.exit(EXIT_DATA_DIR_LOCKED)
})
const { port } = new URL(server.url)
console.log(`Mishu server listening on ${server.url} (data in ${config.dataDir}${config.webDir === undefined ? '' : `, web app from ${config.webDir}`}${resolved.auth === undefined ? '' : ', sign-in required'})`)
if (config.host === '0.0.0.0' || config.host === '::') {
  for (const url of lanUrls(Number(port))) console.log(`  on the LAN: ${url}`)
}

let closing = false
function stop(): void {
  if (closing) return
  closing = true
  void server.close().then(() => {
    process.exit(0)
  })
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, stop)

if (process.send && process.env['MISHU_MANAGED_REVISION'] !== undefined) {
  process.on('disconnect', stop)
  process.on('message', (message: unknown) => {
    if (message !== 'prepare-update') return
    const safe = !closing && server.tryPrepareRestart()
    process.send?.(safe ? 'update-ready' : 'update-busy', () => {
      if (safe) stop()
    })
  })
  process.send({ type: 'ready', port: Number(port) })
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
