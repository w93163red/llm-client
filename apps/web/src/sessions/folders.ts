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

const folderOrderKey = (roots: readonly SessionSummary[]) => roots.map((s) => s.createdAt).sort().at(-1) ?? ''
const newestFirst = (a: SessionSummary, b: SessionSummary) => b.updatedAt.localeCompare(a.updatedAt)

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
  const folders = [...byCwd.entries()]
    .map(([cwd, roots]) => ({ cwd, name: basename(cwd), roots: roots.toSorted(newestFirst) }))
    .sort((a, b) => folderOrderKey(b.roots).localeCompare(folderOrderKey(a.roots)))
  return { folders, archived: archived.toSorted(newestFirst) }
}
