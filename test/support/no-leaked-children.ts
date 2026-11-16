import { spawnSync } from 'node:child_process'
import { afterAll, beforeEach, onTestFinished } from 'vitest'
import { SETTLE_MS, SETTLE_POLL_MS } from './leak-settle.ts'

const realSetTimeout = globalThis.setTimeout

function descendantsOfThisWorker(): Map<number, string> {
  const listed = spawnSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' })
  if (listed.error !== undefined) throw listed.error
  if (listed.status !== 0) throw new Error(`ps failed with status ${String(listed.status)}: ${listed.stderr}`)
  const parentOf = new Map<number, number>()
  const commandOf = new Map<number, string>()
  for (const line of listed.stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) continue
    parentOf.set(Number(match[1]), Number(match[2]))
    commandOf.set(Number(match[1]), match[3])
  }
  parentOf.delete(listed.pid)
  const found = new Map<number, string>()
  for (let grew = true; grew;) {
    grew = false
    for (const [pid, parent] of parentOf) {
      if (found.has(pid) || (parent !== process.pid && !found.has(parent))) continue
      found.set(pid, commandOf.get(pid) ?? '')
      grew = true
    }
  }
  return found
}

async function stillRunning(known: ReadonlySet<number>): Promise<Map<number, string>> {
  let extra = new Map<number, string>()
  for (let waited = 0; waited < SETTLE_MS; waited += SETTLE_POLL_MS) {
    extra = new Map([...descendantsOfThisWorker()].filter(([pid]) => !known.has(pid)))
    if (extra.size === 0) break
    await new Promise<void>((resolve) => { realSetTimeout(resolve, SETTLE_POLL_MS) })
  }
  return extra
}

async function failOnLeaks(known: ReadonlySet<number>, where: string): Promise<void> {
  const leaked = await stillRunning(known)
  if (leaked.size === 0) return
  for (const pid of leaked.keys()) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error
    }
  }
  const lines = [...leaked].map(([pid, command]) => `  ${String(pid)} ${command}`)
  throw new Error(`${where} left a child process behind (killed now):\n${lines.join('\n')}`)
}

const atStart = new Set(descendantsOfThisWorker().keys())

beforeEach((context) => {
  const before = new Set(descendantsOfThisWorker().keys())
  onTestFinished(() => failOnLeaks(before, `"${context.task.name}"`))
})

afterAll(() => failOnLeaks(atStart, 'this test file'))
