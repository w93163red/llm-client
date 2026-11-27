import { access, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { boot, removeDir, tempDir, waitFor } from './helpers.ts'

let dir = ''

beforeEach(async () => {
  dir = await tempDir('mishu-wiring-')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await removeDir(dir)
})

describe('the checkpoint cleanup in the acp-runtime plugin', () => {
  it('runs on its own once the sessions are idle, logs the size line and marks the run', async () => {
    const lines: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => { lines.push(String(line)) })
    const work = join(dir, 'work')
    await mkdir(work)
    await writeFile(join(work, 'a.txt'), 'one')
    const { host, sessions } = await boot(dir, { MISHU_DEV_CHECKPOINT_CLEANUP_MS: '50' })
    const { id } = await sessions.create({ agent: 'fake', cwd: work })
    await (await sessions.prompt(id, 'pong')).done
    expect(sessions.events(id).some((event) => event.kind === 'checkpoint' && event.snapshot !== null)).toBe(true)

    await waitFor(() => lines.some((line) => /^checkpoints: [0-9.]+ MB in 1 folder.*1 snapshot kept$/.test(line)), 'the cleanup line')
    await access(join(dir, 'checkpoints', 'last-cleanup'))
    await host.dispose()
    const seen = lines.length
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(lines.length).toBe(seen)
  })

  it('does not run before its first check when no timing is set', async () => {
    const lines: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => { lines.push(String(line)) })
    const { host } = await boot(dir)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(lines.filter((line) => line.startsWith('checkpoints:'))).toEqual([])
    await host.dispose()
  })
})
