import { readdir, stat } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { dirname, isAbsolute, resolve } from 'node:path'
import type { FolderListing } from '@mishu/protocol'
import { HttpError, sendJson } from './http.ts'
import type { Router } from './router.ts'

export const MAX_FOLDERS = 2000

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

async function isFolder(entry: { readonly name: string; readonly parentPath: string; isDirectory(): boolean; isSymbolicLink(): boolean }): Promise<boolean> {
  if (entry.isDirectory()) return true
  if (!entry.isSymbolicLink()) return false
  try {
    return (await stat(resolve(entry.parentPath, entry.name))).isDirectory()
  } catch {
    return false
  }
}

function readFailure(path: string, error: unknown): HttpError {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  if (code === 'ENOENT' || code === 'ENOTDIR') return new HttpError('not-found', `${path} is not a folder`)
  if (code === 'EACCES' || code === 'EPERM') return new HttpError('forbidden', `Mishu is not allowed to read ${path}`)
  return new HttpError('internal', `${path} could not be read`)
}

export async function listFolders(requested: string, home: string, showHidden: boolean): Promise<FolderListing> {
  if (!isAbsolute(requested) || requested.includes('\0')) throw new HttpError('bad-request', 'path must be an absolute path')
  const path = resolve(requested)
  let entries
  try {
    entries = await readdir(path, { withFileTypes: true })
  } catch (error) {
    throw readFailure(path, error)
  }
  const kept = entries.filter((entry) => showHidden || !entry.name.startsWith('.'))
  const flags = await Promise.all(kept.map(isFolder))
  const names = kept.filter((_, index) => flags[index] === true).map((entry) => entry.name).sort(collator.compare)
  return {
    path,
    parent: path === dirname(path) ? null : dirname(path),
    home,
    folders: names.slice(0, MAX_FOLDERS),
    truncated: names.length > MAX_FOLDERS,
  }
}

export function registerFolderRoutes(router: Router, home: string, mayList: (req: IncomingMessage) => boolean): void {
  router.add('GET', '/api/folders', async ({ req, url }, res) => {
    if (!mayList(req)) throw new HttpError('forbidden', 'folders are only listed for requests that come from this machine or sign in first')
    const path = url.searchParams.get('path') ?? home
    sendJson(res, 200, await listFolders(path, home, url.searchParams.get('hidden') === '1'))
  })
}
