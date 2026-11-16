import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'

import { isLoopbackAddress } from '../apps/server/src/auth/network.ts'

const root = join(import.meta.dirname, '..')
const apiPort = process.env['MISHU_PORT'] ?? '4317'
const webPort = process.env['MISHU_WEB_PORT'] ?? '5173'

const children: { name: string; child: ChildProcess }[] = []

function run(name: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv): void {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit' })
  children.push({ name, child })
  child.once('exit', (code, signal) => {
    if (stopping) return
    console.error(`${name} exited (${signal ?? String(code)}); stopping the rest`)
    stop(code ?? 1)
  })
}

let stopping = false
function stop(code: number): void {
  if (stopping) return
  stopping = true
  for (const { child } of children) child.kill('SIGTERM')
  const waiting = children.filter(({ child }) => child.exitCode === null && child.signalCode === null)
  Promise.all(waiting.map(({ child }) => new Promise((resolve) => child.once('exit', resolve)))).then(
    () => { process.exit(code) },
    () => { process.exit(code) },
  )
  setTimeout(() => {
    for (const { child } of waiting) child.kill('SIGKILL')
  }, 5000).unref()
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { stop(0) })

run('server', ['apps/server/src/main.ts'], root, {
  MISHU_DEV_FAKE_AGENT: '1',
  MISHU_HOST: '127.0.0.1',
  MISHU_ALLOWED_HOSTS: '*',
  MISHU_PORT: apiPort,
  MISHU_DATA_DIR: process.env['MISHU_DATA_DIR'] ?? join(root, '.dev-data'),
})
run('web', [join(root, 'node_modules/vite/bin/vite.js'), '--port', webPort, '--strictPort'], join(root, 'apps/web'), {
  MISHU_PORT: apiPort,
})

const loopbackOnly = isLoopbackAddress(process.env['MISHU_WEB_HOST'] ?? '0.0.0.0')
const lan = loopbackOnly
  ? []
  : Object.values(networkInterfaces())
      .flatMap((addresses) => addresses ?? [])
      .filter((address) => address.family === 'IPv4' && !address.internal)
      .map((address) => `http://${address.address}:${webPort}/`)
console.log(`Mishu dev: open http://127.0.0.1:${webPort}/ (LAN: ${lan.join(', ') || 'none'}). API on 127.0.0.1:${apiPort} with the fake agent. Ctrl+C stops both.`)
