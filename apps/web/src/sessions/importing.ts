import type { ImportableSession } from '@mishu/protocol'

export const UNTITLED = 'Untitled session'

export function shortFolder(path: string, home: string | null): string {
  if (home !== null && home !== '/') {
    if (path === home) return '~'
    if (path.startsWith(`${home}/`)) return `~${path.slice(home.length)}`
  }
  const parts = path.split('/').filter((part) => part !== '')
  return parts.length === 0 ? path : parts.slice(-2).join('/')
}

export function distinctFolders(sessions: readonly ImportableSession[], keep: string): string[] {
  const seen = new Set<string>()
  for (const session of sessions) seen.add(session.cwd)
  if (keep !== '') seen.add(keep)
  return [...seen]
}

export function matchesImportable(session: ImportableSession, needle: string): boolean {
  if (needle === '') return true
  const haystack = [session.title ?? UNTITLED, session.cwd, session.agentSessionId].join('\n').toLowerCase()
  return haystack.includes(needle.toLowerCase())
}

export function filterImportable(sessions: readonly ImportableSession[], needle: string, folder: string): ImportableSession[] {
  const trimmed = needle.trim()
  return sessions.filter((session) => (folder === '' || session.cwd === folder) && matchesImportable(session, trimmed))
}

export function messageCount(count: number): string {
  return `${String(count)} ${count === 1 ? 'message' : 'messages'}`
}

export function importTitle(session: ImportableSession): string | undefined {
  const title = session.title?.trim().slice(0, 200).trim()
  return title === undefined || title === '' ? undefined : title
}
