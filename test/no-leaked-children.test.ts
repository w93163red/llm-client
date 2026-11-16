import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SETTLE_MS } from './support/leak-settle.ts'

const vitestBin = join(import.meta.dirname, '..', 'node_modules', '.bin', 'vitest')
const fixture = join(import.meta.dirname, 'fixtures', 'leak')

const NESTED_RUN_TIMEOUT_MS = SETTLE_MS * 6

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') return false
    throw error
  }
}

const envOutsideVitestWorker = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('VITEST')))

it('fails a test that leaves a child process behind and kills the child', () => {
  const nested = spawnSync(vitestBin, ['run', '--config', 'vitest.config.ts'], { cwd: fixture, env: envOutsideVitestWorker(), encoding: 'utf8' })
  const output = nested.stdout + nested.stderr

  expect(nested.status).toBe(1)
  expect(output).toContain('"starts a child and forgets it" left a child process behind')
  const pid = Number(/LEAKED_PID=(\d+)/.exec(output)?.[1])
  expect(pid).toBeGreaterThan(0)
  expect(output).toContain(`${String(pid)} ${process.execPath} -e setInterval`)
  expect(isAlive(pid)).toBe(false)
}, NESTED_RUN_TIMEOUT_MS)
