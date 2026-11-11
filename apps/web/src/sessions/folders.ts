import type { SessionSummary } from '../api/types.ts'
import { basename } from '../lib/format.ts'

export interface FolderGroup {
  readonly cwd: string
  readonly name: string
  readonly roots: readonly SessionSummary[]
}

export interface Grouped {
  readonly folders: readonly FolderGroup[]
  readonly archived: readonly SessionSummary[]
}

const newestFirst = (a: SessionSummary, b: SessionSummary) => b.updatedAt.localeCompare(a.updatedAt)

// Only root sessions are listed in a folder. Subagent sessions appear in Active and behind the child-count chip.
// Folders order by their newest session's creation time, which only changes when a session is created,
// so a folder does not jump while its sessions stream.
export function groupByFolder(sessions: readonly SessionSummary[]): Grouped {
  const byCwd = new Map<string, SessionSummary[]>()
  const archived: SessionSummary[] = []
  for (const session of sessions) {
    if (session.parent !== undefined) continue
    if (session.archivedAt !== null) {
      archived.push(session)
      continue
    }
    byCwd.set(session.cwd, [...(byCwd.get(session.cwd) ?? []), session])
  }
  const newestCreated = (roots: readonly SessionSummary[]) => roots.map((s) => s.createdAt).sort().at(-1) ?? ''
  const folders = [...byCwd.entries()]
    .map(([cwd, roots]) => ({ cwd, name: basename(cwd), roots: roots.toSorted(newestFirst) }))
    .sort((a, b) => newestCreated(b.roots).localeCompare(newestCreated(a.roots)))
  return { folders, archived: archived.toSorted(newestFirst) }
}
