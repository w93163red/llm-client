import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

export interface Listener {
  readonly pid: number
  readonly address: string
}

export type Lsof = (pids: readonly number[]) => string

const LOOPBACK_HOST = /^(?:127(?:\.\d{1,3}){3}|::1|::ffff:127(?:\.\d{1,3}){3}|localhost)$/i

export function parseListeners(lsofFields: string): Listener[] {
  const found: Listener[] = []
  let pid = 0
  for (const line of lsofFields.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    else if (line.startsWith('n')) found.push({ pid, address: line.slice(1) })
  }
  return found
}

function hostOf(address: string): string {
  const host = address.slice(0, address.lastIndexOf(':'))
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

export const isLoopback = ({ address }: Listener): boolean => LOOPBACK_HOST.test(hostOf(address))

export const beyondLoopback = (listeners: readonly Listener[]): Listener[] => listeners.filter((listener) => !isLoopback(listener))

interface Process {
  readonly pid: number
  readonly ppid: number
  readonly pgid: number
}

function processTable(): Process[] {
  return execFileSync('ps', ['-axo', 'pid=,ppid=,pgid='], { encoding: 'utf8' })
    .split('\n')
    .flatMap((line) => {
      const [pid, ppid, pgid] = line.trim().split(/\s+/).map(Number)
      return pid === undefined || ppid === undefined || pgid === undefined || Number.isNaN(pid) ? [] : [{ pid, ppid, pgid }]
    })
}

export function treePids(root: number, table: readonly Process[] = processTable()): number[] {
  const pids = new Set([root])
  for (let grew = true; grew; ) {
    grew = false
    for (const { pid, ppid } of table) {
      if (pids.has(ppid) && !pids.has(pid)) {
        pids.add(pid)
        grew = true
      }
    }
  }
  return [...pids]
}

export const groupPids = (pgid: number, table: readonly Process[] = processTable()): number[] => table.filter((p) => p.pgid === pgid).map((p) => p.pid)

const realLsof: Lsof = (pids) => {
  try {
    return execFileSync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-a', '-p', pids.join(','), '-Fpn'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return ''
  }
}

export const listenersOf = (pids: readonly number[], lsof: Lsof = realLsof): Listener[] => (pids.length === 0 ? [] : parseListeners(lsof(pids)))

export const lanListeners = (pids: readonly number[], lsof: Lsof = realLsof): Listener[] => beyondLoopback(listenersOf(pids, lsof))

export const lanAllowed = (env: NodeJS.ProcessEnv = process.env): boolean => env['MISHU_VERIFY_LAN'] === '1'

export interface Verdict {
  readonly code: 0 | 1
  readonly report: string[]
}

export function verdict(offenders: readonly Listener[], env: NodeJS.ProcessEnv = process.env): Verdict {
  return {
    code: offenders.length === 0 || lanAllowed(env) ? 0 : 1,
    report: offenders.map(({ pid, address }) => `pid ${String(pid)} listens on ${address}, beyond loopback`),
  }
}

if (import.meta.main) {
  const [kind, id] = process.argv.slice(2)
  const root = Number(id)
  let offenders: Listener[]
  if (kind === 'fields' && id === '-') offenders = beyondLoopback(parseListeners(readFileSync(0, 'utf8')))
  else if ((kind === 'tree' || kind === 'group') && Number.isInteger(root) && root > 0) offenders = lanListeners(kind === 'tree' ? treePids(root) : groupPids(root))
  else {
    console.error('usage: loopback.ts tree|group <pid|pgid>, or loopback.ts fields - (lsof -Fpn output on stdin)')
    process.exit(2)
  }
  const { code, report } = verdict(offenders)
  for (const line of report) console.error(line)
  process.exit(code)
}
