import type { Session, TranscriptEvent } from '@mishu/protocol'

export const RETAIN_DAYS = 30
export const KEEP_PER_SESSION = 100

const DAY_MS = 86_400_000

export const WHY_CLEANED_UP = `The files of this point were cleaned up to save disk space: Mishu keeps file snapshots for the last ${String(KEEP_PER_SESSION)} messages of a session, for ${String(RETAIN_DAYS)} days after its last activity. The conversation can still be rewound.`

export interface SessionRecord {
  readonly session: Session
  readonly events: readonly TranscriptEvent[]
}

export interface Retained {
  readonly snapshots: ReadonlySet<string>
  readonly sessions: ReadonlySet<string>
}

function lastActivity(session: Session, events: readonly TranscriptEvent[]): number {
  let last = Date.parse(session.createdAt)
  for (const event of events) last = Math.max(last, Date.parse(event.ts))
  return last
}

function undoPoint(session: Session, events: readonly TranscriptEvent[]): string | undefined {
  const undo = session.branch?.undoSnapshot
  if (undo === undefined) return undefined
  const marker = events.findLastIndex((event) => event.kind === 'branch')
  return events.slice(marker + 1).some((event) => event.kind === 'user') ? undefined : undo
}

export function retainedSnapshots(records: readonly SessionRecord[], now: number): Retained {
  const snapshots = new Set<string>()
  const sessions = new Set<string>()
  for (const { session, events } of records) {
    if (session.archivedAt !== null) continue
    const undo = undoPoint(session, events)
    if (undo !== undefined) snapshots.add(undo)
    if (now - lastActivity(session, events) > RETAIN_DAYS * DAY_MS) continue
    sessions.add(session.id)
    const taken = events.flatMap((event) => (event.kind === 'checkpoint' && event.snapshot !== null ? [event.snapshot] : []))
    for (const snapshot of taken.slice(-KEEP_PER_SESSION)) snapshots.add(snapshot)
  }
  return { snapshots, sessions }
}
