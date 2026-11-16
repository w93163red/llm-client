import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { beyondLoopback, groupPids, lanListeners, listenersOf, parseListeners, treePids, verdict } from '../scripts/verify/loopback.ts'

const root = join(import.meta.dirname, '..')
const cli = join(root, 'scripts', 'verify', 'loopback.ts')

const fields = (...addresses: string[]): string => `p4242\n${addresses.map((address) => `n${address}\n`).join('')}`

const wide = ['*:5173', '0.0.0.0:5173', '[::]:5173', '192.168.1.20:5173', '[::ffff:192.168.1.20]:5173', '[fe80::1]:5173', '10.0.0.7:4317', '[::ffff:0.0.0.0]:5173']
const local = ['127.0.0.1:5173', '127.0.0.2:5173', '[::1]:5173', '[::ffff:127.0.0.1]:5173', 'localhost:5173']

describe('the loopback classifier on recorded lsof lines', () => {
  it.each(wide)('flags %s', (address) => {
    expect(beyondLoopback(parseListeners(fields(address)))).toEqual([{ pid: 4242, address }])
  })

  it.each(local)('passes %s', (address) => {
    expect(beyondLoopback(parseListeners(fields(address)))).toEqual([])
  })

  it('keeps the pid of each listener when lsof lists several processes', () => {
    const text = 'p10\nn127.0.0.1:1\np11\nn*:2\nn[::1]:3\np12\nn0.0.0.0:4\n'
    expect(beyondLoopback(parseListeners(text))).toEqual([
      { pid: 11, address: '*:2' },
      { pid: 12, address: '0.0.0.0:4' },
    ])
  })

  it('fails the verdict with one line per offender, and MISHU_VERIFY_LAN=1 turns the exit code to 0 but keeps the report', () => {
    const offenders = beyondLoopback(parseListeners(fields('*:5173', '[::1]:5173')))
    expect(verdict(offenders, {})).toEqual({ code: 1, report: ['pid 4242 listens on *:5173, beyond loopback'] })
    expect(verdict(offenders, { MISHU_VERIFY_LAN: '1' })).toEqual({ code: 0, report: ['pid 4242 listens on *:5173, beyond loopback'] })
    expect(verdict(offenders, { MISHU_VERIFY_LAN: '0' }).code).toBe(1)
    expect(verdict([], {})).toEqual({ code: 0, report: [] })
  })
})

describe('the loopback command', () => {
  const run = (stdin: string, env: Record<string, string> = {}) =>
    spawnSync('node', [cli, 'fields', '-'], { input: stdin, encoding: 'utf8', env: { ...process.env, MISHU_VERIFY_LAN: '', ...env } })

  it('exits 1 and names the listener for a wildcard bind', () => {
    const result = run(fields('*:53768'))
    expect(result.status).toBe(1)
    expect(result.stderr).toBe('pid 4242 listens on *:53768, beyond loopback\n')
  })

  it('exits 0 for loopback only', () => {
    const result = run(fields('127.0.0.1:53768', '[::1]:53768'))
    expect([result.status, result.stderr]).toEqual([0, ''])
  })

  it('exits 0 for a wildcard bind when MISHU_VERIFY_LAN=1 allows it', () => {
    expect(run(fields('*:53768'), { MISHU_VERIFY_LAN: '1' }).status).toBe(0)
  })

  it('exits 2 on a bad argument', () => {
    const result = spawnSync('node', [cli, 'tree', 'abc'], { encoding: 'utf8' })
    expect(result.status).toBe(2)
  })
})

describe('the process lookups', () => {
  const table = [
    { pid: 1, ppid: 0, pgid: 1 },
    { pid: 10, ppid: 1, pgid: 10 },
    { pid: 11, ppid: 10, pgid: 10 },
    { pid: 12, ppid: 11, pgid: 12 },
    { pid: 20, ppid: 1, pgid: 20 },
  ]

  it('follows the children of a pid to any depth', () => {
    expect(treePids(10, table).sort((a, b) => a - b)).toEqual([10, 11, 12])
  })

  it('lists the members of a process group', () => {
    expect(groupPids(10, table)).toEqual([10, 11])
  })

  it('asks lsof about the given pids and judges its answer', () => {
    const asked: number[][] = []
    const lsof = (pids: readonly number[]): string => {
      asked.push([...pids])
      return fields('*:1')
    }
    expect(lanListeners([7, 8], lsof)).toEqual([{ pid: 4242, address: '*:1' }])
    expect(asked).toEqual([[7, 8]])
    expect(lanListeners([], lsof)).toEqual([])
    expect(asked).toHaveLength(1)
  })
})

describe('against a real listener', () => {
  it('finds nothing wide in a process that listens on 127.0.0.1 only', async () => {
    const server = createServer()
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as AddressInfo
      expect(listenersOf([process.pid])).toContainEqual({ pid: process.pid, address: `127.0.0.1:${String(port)}` })
      expect(lanListeners([process.pid])).toEqual([])
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })
})

const SERVER_START_SH = /\bnpm run (?:dev:server|dev:web|dev|start|start:lan)(?![\w:-])/
const SERVER_START_TS = /\bspawn\([^)]*apps\/server\/src\/main\.ts/
const GUARD_SH = /\bassert_loopback\b|\bawait_server\b/
const GUARD_TS = /\blanListeners\b/

const withoutComments = (text: string): string => text.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n')

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? filesUnder(path) : [path]
  })
}

function unguarded(text: string, file: string): boolean {
  if (file.endsWith('.sh')) return SERVER_START_SH.test(withoutComments(text)) && !GUARD_SH.test(text)
  if (file.endsWith('.ts')) return SERVER_START_TS.test(text) && !GUARD_TS.test(text)
  return false
}

describe('every verify launch is checked for a listener beyond loopback', () => {
  const skills = join(root, '.claude', 'skills')
  const launchers = [...readdirSync(skills).filter((name) => name.startsWith('verify-mishu-')).flatMap((name) => filesUnder(join(skills, name))), ...filesUnder(join(root, 'scripts', 'verify'))].filter(
    (file) => !file.endsWith('scripts/verify/common.sh') && !file.endsWith('scripts/verify/loopback.ts'),
  )

  it('recognises an unguarded launch and a guarded one', () => {
    expect(unguarded('MISHU_PORT=$p isolated_run "$d" npm run dev:server >log 2>&1 &', 'a.sh')).toBe(true)
    expect(unguarded('MISHU_PORT=$p isolated_run "$d" npm run dev:server &\nawait_server "$url" "$pid" "$log"', 'a.sh')).toBe(false)
    expect(unguarded('npm run dev:web &\nassert_loopback group "$pid"', 'a.sh')).toBe(false)
    expect(unguarded('# npm run dev:server is started by launch.sh', 'a.sh')).toBe(false)
    expect(unguarded("spawn('node', ['apps/server/src/main.ts'], { env })", 'a.ts')).toBe(true)
    expect(unguarded("spawnSync('node', ['apps/server/src/main.ts'], { env })", 'a.ts')).toBe(false)
    expect(unguarded("spawn('node', ['apps/server/src/main.ts'], { env })\nlanListeners(treePids(pid))", 'a.ts')).toBe(false)
  })

  it('finds the launchers it guards', () => {
    expect(launchers.filter((file) => file.endsWith('launch.sh')).length).toBeGreaterThanOrEqual(5)
  })

  it('has no launcher that starts a server without the guard', () => {
    expect(launchers.filter((file) => unguarded(readFileSync(file, 'utf8'), file))).toEqual([])
  })

  it('runs TLC only through the loopback wrapper, with the watcher on', () => {
    const tlc = readFileSync(join(root, 'scripts', 'verify', 'formal', 'tlc.sh'), 'utf8')
    expect(tlc).toContain('LoopbackTlc.java')
    expect(tlc).toContain('loopback.ts" tree "$pid"')
    expect(launchers.filter((file) => /\bjava\b.*\btlc2\.TLC\b/.test(readFileSync(file, 'utf8')))).toEqual([])
  })
})
