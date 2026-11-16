import { spawnSync } from 'node:child_process'
import { afterAll, beforeEach, onTestFinished } from 'vitest'

const realSetTimeout = globalThis.setTimeout
const SETTLE_POLLS = 80
const POLL_MS = 50

function childrenOfThisWorker(): Map<number, string> {
  const listed = spawnSync('pgrep', ['-lf', '-P', String(process.pid)], { encoding: 'utf8' })
  const children = new Map<number, string>()
  for (const line of listed.stdout.split('\n')) {
    const match = /^(\d+) (.*)$/.exec(line)
    if (match?.[1] !== undefined && match[2] !== undefined) children.set(Number(match[1]), match[2])
  }
  return children
}

async function stillRunning(known: ReadonlySet<number>): Promise<Map<number, string>> {
  let extra = new Map<number, string>()
  for (let poll = 0; poll < SETTLE_POLLS; poll += 1) {
    extra = new Map([...childrenOfThisWorker()].filter(([pid]) => !known.has(pid)))
    if (extra.size === 0) break
    await new Promise<void>((resolve) => { realSetTimeout(resolve, POLL_MS) })
  }
  return extra
}

async function failOnLeaks(known: ReadonlySet<number>, where: string): Promise<void> {
  const leaked = await stillRunning(known)
  if (leaked.size === 0) return
  for (const pid of leaked.keys()) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      continue
    }
  }
  const lines = [...leaked].map(([pid, command]) => `  ${String(pid)} ${command}`)
  throw new Error(`${where} left a child process behind (killed now):\n${lines.join('\n')}`)
}

const atStart = new Set(childrenOfThisWorker().keys())

beforeEach((context) => {
  const before = new Set(childrenOfThisWorker().keys())
  onTestFinished(() => failOnLeaks(before, `"${context.task.name}"`))
})

afterAll(() => failOnLeaks(atStart, 'this test file'))
