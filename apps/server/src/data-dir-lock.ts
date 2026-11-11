import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const SQLITE_BUSY = 5

export class DataDirLockedError extends Error {
  constructor(dataDir: string) {
    super(`another Mishu server is already using ${dataDir}`)
    this.name = 'DataDirLockedError'
  }
}

export interface DataDirLock {
  release(): void
}

// Node has no flock. SQLite's exclusive lock is a kernel byte-range lock on the file, so it goes
// away with the process however it dies, and a pid file would need a stale-file takeover that races.
// An in-memory journal keeps a killed server from leaving a hot journal next to the lock file.
export async function acquireDataDirLock(dataDir: string): Promise<DataDirLock> {
  await mkdir(dataDir, { recursive: true })
  const db = new DatabaseSync(join(dataDir, 'server.lock'), { timeout: 0 })
  try {
    db.exec('PRAGMA journal_mode = MEMORY')
    db.exec('BEGIN EXCLUSIVE')
  } catch (error) {
    db.close()
    if (error instanceof Error && 'errcode' in error && error.errcode === SQLITE_BUSY) throw new DataDirLockedError(dataDir)
    throw error
  }
  return { release: () => { db.close() } }
}
