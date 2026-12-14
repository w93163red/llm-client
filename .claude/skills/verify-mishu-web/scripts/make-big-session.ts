import { BIG_SESSION_ID, MIN_BYTES, writeBigSession } from './big-session-lib.ts'

const [dataDir, cwd = process.cwd()] = process.argv.slice(2)
if (dataDir === undefined) {
  console.error('usage: make-big-session.ts <data-dir> [cwd]   writes sessions/<id>.json and .events.jsonl (more than the SSE backlog limit) for MISHU_VERIFY_SEED_DATA')
  process.exit(2)
}
const bytes = writeBigSession(dataDir, cwd)
if (bytes < MIN_BYTES) throw new Error(`the event log is ${String(bytes)} bytes, below ${String(MIN_BYTES)}`)
console.log(`${BIG_SESSION_ID} ${String(bytes)} bytes`)
