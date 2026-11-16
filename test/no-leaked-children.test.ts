import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const vitestBin = join(import.meta.dirname, '..', 'node_modules', '.bin', 'vitest')
const fixture = join(import.meta.dirname, 'fixtures', 'leak')

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

it('fails a test that leaves a child process behind and kills the child', () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('VITEST')))
  const nested = spawnSync(vitestBin, ['run', '--config', 'vitest.config.ts'], { cwd: fixture, env, encoding: 'utf8' })
  const output = nested.stdout + nested.stderr

  expect(nested.status).toBe(1)
  expect(output).toContain('"starts a child and forgets it" left a child process behind')
  const pid = Number(/LEAKED_PID=(\d+)/.exec(output)?.[1])
  expect(pid).toBeGreaterThan(0)
  expect(output).toContain(`${String(pid)} ${process.execPath} -e setInterval`)
  expect(isAlive(pid)).toBe(false)
}, 30_000)
