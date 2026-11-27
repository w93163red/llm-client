import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { CleanupReport } from './checkpoints.ts'
import { hasCode } from './jsonl.ts'

const HOUR_MS = 3_600_000
const CHECK_MS = 600_000
const FIRST_CHECK_MS = 60_000
const MEBIBYTE = 1024 * 1024

export interface CheckpointCleanerOptions {
  readonly run: () => Promise<CleanupReport | undefined>
  readonly stateFile: string
  readonly log: (line: string) => void
  readonly everyMs?: number
  readonly checkMs?: number
  readonly firstCheckMs?: number
  readonly clock?: () => number
}

function megabytes(bytes: number): string {
  return `${(bytes / MEBIBYTE).toFixed(1)} MB`
}

export function describeCleanup(report: CleanupReport): string {
  const kept = report.folders - report.removedFolders
  const folders = `${String(kept)} ${kept === 1 ? 'folder' : 'folders'}`
  const removed = report.removedFolders === 0 ? '' : `, removed ${String(report.removedFolders)} ${report.removedFolders === 1 ? 'folder' : 'folders'}`
  return `checkpoints: ${megabytes(report.bytesAfter)} in ${folders} (was ${megabytes(report.bytesBefore)})${removed}, ${String(report.keptSnapshots)} ${report.keptSnapshots === 1 ? 'snapshot' : 'snapshots'} kept${report.stopped ? ', stopped early' : ''}`
}

export class CheckpointCleaner {
  readonly #run: () => Promise<CleanupReport | undefined>
  readonly #stateFile: string
  readonly #log: (line: string) => void
  readonly #everyMs: number
  readonly #checkMs: number
  readonly #firstCheckMs: number
  readonly #clock: () => number
  #timer: NodeJS.Timeout | undefined
  #running: Promise<void> | undefined
  #stopped = false

  constructor(options: CheckpointCleanerOptions) {
    this.#run = options.run
    this.#stateFile = options.stateFile
    this.#log = options.log
    this.#everyMs = options.everyMs ?? 24 * HOUR_MS
    this.#checkMs = options.checkMs ?? CHECK_MS
    this.#firstCheckMs = options.firstCheckMs ?? FIRST_CHECK_MS
    this.#clock = options.clock ?? Date.now
  }

  start(): void {
    this.#schedule(this.#firstCheckMs)
  }

  async stop(): Promise<void> {
    this.#stopped = true
    clearTimeout(this.#timer)
    await this.#running
  }

  tick(): Promise<void> {
    this.#running ??= this.#check().finally(() => {
      this.#running = undefined
    })
    return this.#running
  }

  #schedule(delayMs: number): void {
    if (this.#stopped) return
    this.#timer = setTimeout(() => {
      void this.tick().then(() => {
        this.#schedule(this.#checkMs)
      })
    }, delayMs)
    this.#timer.unref()
  }

  async #check(): Promise<void> {
    try {
      if (this.#clock() - (await this.#lastRun()) < this.#everyMs) return
      const report = await this.#run()
      if (report === undefined) return
      this.#log(describeCleanup(report))
      for (const problem of report.problems) this.#log(`checkpoints: could not clean ${problem}`)
      if (!report.stopped) await this.#markRun()
    } catch (error) {
      this.#log(`checkpoints: cleanup failed: ${error instanceof Error ? error.message : String(error)}`)
      await this.#markRun().catch(() => undefined)
    }
  }

  async #lastRun(): Promise<number> {
    try {
      const at = Number((await readFile(this.#stateFile, 'utf8')).trim())
      return Number.isFinite(at) ? at : 0
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return 0
      throw error
    }
  }

  async #markRun(): Promise<void> {
    await mkdir(dirname(this.#stateFile), { recursive: true })
    const temporary = `${this.#stateFile}.tmp`
    await writeFile(temporary, `${String(this.#clock())}\n`)
    await rename(temporary, this.#stateFile)
  }
}
