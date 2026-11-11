import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { acquireDataDirLock, DataDirLockedError } from '../src/data-dir-lock.ts'
import { removeDir, startServer, tempDir } from './helpers.ts'

const mainModule = fileURLToPath(new URL('../src/main.ts', import.meta.url))
const lockModule = fileURLToPath(new URL('../src/data-dir-lock.ts', import.meta.url))

function holdInChildProcess(dataDir: string): Promise<{ pid: number; exit: Promise<void> }> {
  const child = spawn(
    process.execPath,
    ['--input-type=module', '-e', `const { acquireDataDirLock } = await import(${JSON.stringify(lockModule)}); await acquireDataDirLock(process.argv[1]); console.log('held'); setInterval(() => {}, 1000)`, dataDir],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const exit = new Promise<void>((resolve) => child.once('exit', () => { resolve() }))
  return new Promise((resolve, reject) => {
    const { pid } = child
    if (pid === undefined) {
      reject(new Error('the lock holder did not start'))
      return
    }
    child.once('error', reject)
    void exit.then(() => { reject(new Error('the lock holder exited before it held the lock')) })
    child.stdout.once('data', () => { resolve({ pid, exit }) })
  })
}

describe('one server per data dir', () => {
  let dataDir = ''
  beforeEach(async () => {
    dataDir = await tempDir()
  })
  afterEach(async () => {
    await removeDir(dataDir)
  })

  it('refuses a second server on the same data dir until the first has closed', async () => {
    const first = await startServer(dataDir)
    await expect(startServer(dataDir)).rejects.toBeInstanceOf(DataDirLockedError)
    await first.close()
    const second = await startServer(dataDir)
    await second.close()
  })

  it('names the data dir in the refusal', async () => {
    const first = await startServer(dataDir)
    await expect(startServer(dataDir)).rejects.toThrow(`another Mishu server is already using ${dataDir}`)
    await first.close()
  })

  it('frees the data dir when the server fails to start', async () => {
    const otherDir = await tempDir()
    const taken = await startServer(otherDir)
    await expect(startServer(dataDir, { port: Number(new URL(taken.url).port) })).rejects.toThrow(/EADDRINUSE/)
    const again = await startServer(dataDir)
    await again.close()
    await taken.close()
    await removeDir(otherDir)
  })

  it('holds against another process and lets go when that process is killed', async () => {
    const holder = await holdInChildProcess(dataDir)
    try {
      await expect(acquireDataDirLock(dataDir)).rejects.toBeInstanceOf(DataDirLockedError)
    } finally {
      process.kill(holder.pid, 'SIGKILL')
    }
    await holder.exit
    const lock = await acquireDataDirLock(dataDir)
    lock.release()
  })

  it('makes a second standalone server exit with code 3 and say why', async () => {
    const env = { ...process.env, MISHU_DATA_DIR: dataDir, MISHU_PORT: '0', MISHU_DEV_FAKE_AGENT: '1' }
    const started: ChildProcess[] = []
    try {
      const first = spawn(process.execPath, [mainModule], { env, stdio: ['ignore', 'pipe', 'inherit'] })
      started.push(first)
      await new Promise<void>((resolve) => first.stdout.once('data', () => { resolve() }))
      const second = spawn(process.execPath, [mainModule], { env, stdio: ['ignore', 'inherit', 'pipe'] })
      started.push(second)
      let message = ''
      second.stderr.on('data', (chunk: Buffer) => { message += chunk.toString() })
      const code = await new Promise<number | null>((resolve) => second.once('exit', resolve))
      expect(code).toBe(3)
      expect(message).toContain(`another Mishu server is already using ${dataDir}`)
    } finally {
      for (const child of started) child.kill('SIGKILL')
    }
  })
})
