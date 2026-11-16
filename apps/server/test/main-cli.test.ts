import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TestContext } from 'vitest'
import { verifyPassword } from '../src/auth/password.ts'
import { ownedByTest, removeDir, tempDir } from './helpers.ts'

const MAIN = join(import.meta.dirname, '..', 'src', 'main.ts')
let dir = ''

beforeEach(async () => {
  dir = await tempDir()
})
afterEach(async () => {
  await removeDir(dir)
})

function run(context: TestContext, args: string[], env: Record<string, string>, stdin = ''): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = ownedByTest(context, spawn(process.execPath, [MAIN, ...args], { env: { PATH: process.env['PATH'] ?? '', MISHU_DATA_DIR: join(dir, 'data'), ...env }, stdio: ['pipe', 'pipe', 'pipe'] }))
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
    child.on('error', reject)
    child.on('close', (code) => { resolve({ code, stdout, stderr }) })
    child.stdin.end(stdin)
  })
}

describe('mishu-server on the command line', () => {
  it('refuses to listen on every interface without a password and exits with 2', async (context) => {
    const result = await run(context, [], { MISHU_HOST: '0.0.0.0', MISHU_PORT: '0' })
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('would listen on 0.0.0.0 without a password')
    expect(result.stdout).toBe('')
  })

  it('refuses MISHU_AUTH=none on every interface without a public URL', async (context) => {
    const result = await run(context, [], { MISHU_HOST: '0.0.0.0', MISHU_PORT: '0', MISHU_AUTH: 'none' })
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('also needs MISHU_PUBLIC_URL')
  })

  it('refuses a password mode that has no password', async (context) => {
    const result = await run(context, [], { MISHU_AUTH: 'password' })
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('MISHU_AUTH=password needs')
  })

  it('refuses an unknown option and prints the usage', async (context) => {
    const result = await run(context, ['--bogus'], {})
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('unknown option --bogus')
    expect(result.stderr).toContain('Usage: mishu-server')
  })

  it('prints the usage for --help', async (context) => {
    const result = await run(context, ['--help'], {})
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('hash-password')
  })

  it('makes a hash from a password on stdin that the server accepts', async (context) => {
    const result = await run(context, ['hash-password'], {}, 'a long enough password\n')
    expect(result.code).toBe(0)
    expect(await verifyPassword('a long enough password', result.stdout.trim())).toBe(true)
  })

  it('refuses a password that is too short', async (context) => {
    const result = await run(context, ['hash-password'], {}, 'short\n')
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('needs at least 8 characters')
  })
})
