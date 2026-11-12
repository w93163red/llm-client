import type { FolderListing } from '@mishu/protocol'
import { ApiRequestError } from './client.ts'
import type { Api } from './client.ts'

export const MOCK_HOME = '/Users/demo'

const TREE: Readonly<Record<string, readonly string[]>> = {
  '/': ['Applications', 'Users', 'opt'],
  '/Users': ['demo', 'Shared'],
  [MOCK_HOME]: ['.cache', '.config', 'Desktop', 'Documents', 'Downloads', 'code'],
  [`${MOCK_HOME}/code`]: ['.github-cache', 'cli-tools', 'notes', 'relay'],
  [`${MOCK_HOME}/code/relay`]: ['.git', 'docs', 'packages', 'src'],
  [`${MOCK_HOME}/code/cli-tools`]: ['bin', 'src'],
  [`${MOCK_HOME}/Documents`]: ['Invoices', 'Taxes 2025'],
}

function parentOf(path: string): string | null {
  if (path === '/') return null
  const cut = path.lastIndexOf('/')
  return cut <= 0 ? '/' : path.slice(0, cut)
}

export function createMockFolders(): Pick<Api, 'listFolders'> {
  return {
    listFolders(requested = MOCK_HOME, showHidden = false) {
      const path = requested.length > 1 ? requested.replace(/\/+$/, '') : requested
      const children = TREE[path]
      const parent = parentOf(path)
      const listed = parent !== null && TREE[parent]?.includes(path.slice(parent === '/' ? 1 : parent.length + 1)) === true
      if (children === undefined && !listed) return Promise.reject(new ApiRequestError(`${path} is not a folder`, 404, 'not-found'))
      const listing: FolderListing = {
        path,
        parent: parentOf(path),
        home: MOCK_HOME,
        folders: (children ?? []).filter((name) => showHidden || !name.startsWith('.')),
        truncated: false,
      }
      return Promise.resolve(listing)
    },
  }
}
