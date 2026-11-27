import { realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, sep } from 'node:path'
import { SessionError } from './session-error.ts'

export interface ResolvedMention {
  readonly relative: string
  readonly path: string
}

function relativePosix(mention: string): string {
  if (mention.includes('\0')) throw new SessionError('bad-request', 'a file mention cannot contain a NUL character')
  if (isAbsolute(mention)) throw new SessionError('bad-request', `${mention} is an absolute path; mention a file by its path inside the session folder`)
  const segments = mention.split('/').filter((segment) => segment !== '' && segment !== '.')
  if (segments.includes('..')) throw new SessionError('bad-request', `${mention} leaves the session folder`)
  if (segments.length === 0) throw new SessionError('bad-request', 'a file mention needs a file name')
  return segments.join('/')
}

function realPathOrNull(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

export function resolveMention(cwd: string, mention: string): ResolvedMention {
  const relative = relativePosix(mention)
  const root = realPathOrNull(cwd)
  if (root === null) throw new SessionError('bad-request', `the session folder ${cwd} no longer exists`)
  const path = realPathOrNull(join(root, relative))
  if (path === null) throw new SessionError('bad-request', `${relative} does not exist in the session folder`)
  if (!path.startsWith(`${root}${sep}`)) throw new SessionError('bad-request', `${relative} resolves outside the session folder`)
  if (!statSync(path).isFile()) throw new SessionError('bad-request', `${relative} is not a regular file`)
  return { relative, path }
}

export function resolveMentions(cwd: string, mentions: readonly string[]): ResolvedMention[] {
  const resolved = new Map<string, ResolvedMention>()
  for (const mention of mentions) {
    const one = resolveMention(cwd, mention)
    resolved.set(one.relative, one)
  }
  return [...resolved.values()]
}
