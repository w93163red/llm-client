import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CheckpointCleaner, describeCleanup } from '../src/checkpoint-cleaner.ts'
import type { CleanupReport } from '../src/checkpoints.ts'

let dir = ''
let time = 0

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mishu-cleaner-'))
  time = 1_000_000_000
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const REPORT: CleanupReport = { folders: 3, removedFolders: 1, keptSnapshots: 7, bytesBefore: 150 * 1024 * 1024, bytesAfter: 12.34 * 1024 * 1024, stopped: false, problems: [] }

function cleaner(run: () => Promise<CleanupReport | undefined>, lines: string[]): CheckpointCleaner {
  return new CheckpointCleaner({ run, stateFile: join(dir, 'last'), log: (line) => lines.push(line), clock: () => time, everyMs: 1000 })
}

describe('CheckpointCleaner', () => {
  it('describes a run with the size before and after', () => {
    expect(describeCleanup(REPORT)).toBe('checkpoints: 12.3 MB in 2 folders (was 150.0 MB), removed 1 folder, 7 snapshots kept')
    expect(describeCleanup({ ...REPORT, folders: 1, removedFolders: 0, keptSnapshots: 1, stopped: true })).toBe('checkpoints: 12.3 MB in 1 folder (was 150.0 MB), 1 snapshot kept, stopped early')
  })

  it('runs when due, logs the size line and the problems, and waits the interval after a finished run', async () => {
    const lines: string[] = []
    let runs = 0
    const subject = cleaner(() => { runs += 1; return Promise.resolve({ ...REPORT, problems: ['abc.git: boom'] }) }, lines)
    await subject.tick()
    expect(runs).toBe(1)
    expect(lines).toEqual([describeCleanup(REPORT), 'checkpoints: could not clean abc.git: boom'])
    await subject.tick()
    expect(runs).toBe(1)
    time += 1001
    await subject.tick()
    expect(runs).toBe(2)
    expect((await readFile(join(dir, 'last'), 'utf8')).trim()).toBe(String(time))
  })

  it('does not mark the run when the server was busy or the run stopped early, so the next check tries again', async () => {
    const lines: string[] = []
    const answers: Array<CleanupReport | undefined> = [undefined, { ...REPORT, stopped: true }, REPORT]
    let runs = 0
    const subject = cleaner(() => Promise.resolve(answers[runs++]), lines)
    await subject.tick()
    await subject.tick()
    await subject.tick()
    await subject.tick()
    expect(runs).toBe(3)
  })

  it('logs a failure and marks the run so it does not retry in a loop', async () => {
    const lines: string[] = []
    let runs = 0
    const subject = cleaner(() => { runs += 1; return Promise.reject(new Error('disk full')) }, lines)
    await subject.tick()
    await subject.tick()
    expect(runs).toBe(1)
    expect(lines).toEqual(['checkpoints: cleanup failed: disk full'])
  })

  it('treats an unreadable marker as never run, and shares one run between concurrent ticks', async () => {
    await writeFile(join(dir, 'last'), 'garbage')
    let runs = 0
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const subject = cleaner(async () => { runs += 1; await gate; return REPORT }, [])
    const first = subject.tick()
    const second = subject.tick()
    expect(second).toBe(first)
    release()
    await first
    expect(runs).toBe(1)
  })

  it('stop waits for a run in progress and schedules nothing after', async () => {
    let finished = false
    const subject = new CheckpointCleaner({ run: async () => { await new Promise((resolve) => setTimeout(resolve, 30)); finished = true; return REPORT }, stateFile: join(dir, 'last'), log: () => undefined, firstCheckMs: 1, checkMs: 1 })
    subject.start()
    await new Promise((resolve) => setTimeout(resolve, 15))
    await subject.stop()
    expect(finished).toBe(true)
  })
})
