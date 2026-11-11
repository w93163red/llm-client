import type { SessionView } from '@mishu/protocol'
import { basename } from '../lib/format.ts'

export interface FolderGroup {
  readonly cwd: string
  readonly name: string
  readonly roots: readonly SessionView[]
}

export interface Grouped {
  readonly folders: readonly FolderGroup[]
  readonly archived: readonly SessionView[]
}

const folderOrderKey = (roots: readonly SessionView[]) => roots.map((s) => s.createdAt).sort().at(-1) ?? ''
const newestFirst = (a: SessionView, b: SessionView) => b.updatedAt.localeCompare(a.updatedAt)

export function groupByFolder(sessions: readonly SessionView[]): Grouped {
  const byCwd = new Map<string, SessionView[]>()
  const archived: SessionView[] = []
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
