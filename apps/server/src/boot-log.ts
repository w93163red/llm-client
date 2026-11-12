import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CrashLoop } from '@mishu/protocol'

export const CRASH_LIMIT = 3
export const CRASH_WINDOW_MS = 5 * 60 * 1000

interface BootRecord {
  readonly startedAt: number
  readonly endedAt?: number
}

function isRecord(value: unknown): value is BootRecord {
  return typeof value === 'object' && value !== null && 'startedAt' in value && typeof value.startedAt === 'number' && (!('endedAt' in value) || typeof value.endedAt === 'number')
}

async function readRecords(file: string): Promise<BootRecord[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
    return Array.isArray(parsed) ? parsed.filter(isRecord) : []
  } catch {
    return []
  }
}

function uncleanRun(records: readonly BootRecord[]): number {
  const sorted = [...records].sort((a, b) => a.startedAt - b.startedAt)
  let run = 0
  for (const record of sorted) run = record.endedAt === undefined ? run + 1 : 0
  return run
}

// A boot that never recorded an end died without a clean shutdown, and a clean one breaks the run, so one good session ends the loop. A history that cannot be read counts as no history, so a damaged file cannot keep the server from starting.
export class BootLog {
  readonly crashLoop: CrashLoop | undefined
  readonly #file: string
  readonly #startedAt: number
  #records: BootRecord[]

  private constructor(file: string, startedAt: number, records: BootRecord[], crashLoop: CrashLoop | undefined) {
    this.#file = file
    this.#startedAt = startedAt
    this.#records = records
    this.crashLoop = crashLoop
  }

  static async open(dataDir: string, now: number = Date.now()): Promise<BootLog> {
    const file = join(dataDir, 'boots.json')
    const recent = (await readRecords(file)).filter((record) => now - record.startedAt < CRASH_WINDOW_MS)
    const unclean = uncleanRun(recent)
    const crashLoop = unclean >= CRASH_LIMIT ? { count: unclean, windowSeconds: CRASH_WINDOW_MS / 1000 } : undefined
    const log = new BootLog(file, now, [...recent, { startedAt: now }], crashLoop)
    await log.#save()
    return log
  }

  async markClean(now: number = Date.now()): Promise<void> {
    this.#records = this.#records.map((record) => (record.startedAt === this.#startedAt ? { ...record, endedAt: now } : record))
    await this.#save()
  }

  async #save(): Promise<void> {
    await mkdir(join(this.#file, '..'), { recursive: true })
    await writeFile(`${this.#file}.tmp`, JSON.stringify(this.#records))
    await rename(`${this.#file}.tmp`, this.#file)
  }
}
