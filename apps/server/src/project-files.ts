import { opendir, stat } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import type { ProjectDirectory } from '@mishu/protocol'
import { ConfineError, confine } from '@mishu/writing'
import { HttpError, sendJson } from './http.ts'
import type { Router } from './router.ts'

const DIRECTORY_LIMIT = 2000
const byName = new Intl.Collator(undefined, { numeric: true })

async function list(cwd: string, path: string): Promise<ProjectDirectory> {
  const directory = await confine(cwd, path)
  if (!(await stat(directory.real)).isDirectory()) throw new HttpError('bad-request', 'not a directory')
  const entries: ProjectDirectory['entries'] = []
  const listing = await opendir(directory.real)
  let truncated = false
  for await (const entry of listing) {
    if (entry.name === '.git' || (!entry.isDirectory() && !entry.isFile())) continue
    if (entries.length >= DIRECTORY_LIMIT) {
      truncated = true
      break
    }
    entries.push({ name: entry.name, kind: entry.isDirectory() ? 'directory' : 'file' })
  }
  entries.sort((a, b) => a.kind === b.kind ? byName.compare(a.name, b.name) : a.kind === 'directory' ? -1 : 1)
  return { entries, truncated }
}

export function registerProjectFiles(router: Router, folderOf: (id: string) => string | undefined, mayList: (req: IncomingMessage) => boolean): void {
  router.add('GET', '/api/sessions/:id/project-files', async ({ req, params, url }, res) => {
    if (!mayList(req)) throw new HttpError('forbidden', 'sign in to browse project files')
    const cwd = folderOf(params['id'] ?? '')
    if (cwd === undefined) throw new HttpError('not-found', 'no such session')
    const path = url.searchParams.get('path') ?? '.'
    if (path.length > 4096 || path.startsWith('/') || path.split('/').some((name) => name === '..' || name === '.git')) throw new HttpError('bad-request', 'choose a directory inside the project')
    try {
      sendJson(res, 200, await list(cwd, path))
    } catch (error) {
      if (error instanceof ConfineError) throw new HttpError(error.code, error.message)
      if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) throw new HttpError('not-found', 'the directory is gone')
      if (error instanceof Error && 'code' in error && (error.code === 'EACCES' || error.code === 'EPERM')) throw new HttpError('forbidden', 'the directory is unreadable')
      throw error
    }
  })
}
