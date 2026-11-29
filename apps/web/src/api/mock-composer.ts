import type { AgentCommand, ProjectDirectory } from '@mishu/protocol'
import { FILE_LIST_LIMIT } from '@mishu/protocol'
import type { Api } from './client.ts'

export const MOCK_COMMANDS: readonly AgentCommand[] = [
  { name: 'compact', description: 'Summarize the conversation so far to free up context' },
  { name: 'review', description: 'Review the pending changes in the working tree', hint: 'a file or a concern to focus on' },
  { name: 'init', description: 'Write an AGENTS.md that describes this project for the agent' },
  { name: 'model', description: 'Switch the model for the next turns', hint: 'model name' },
  { name: 'help', description: 'Show what the agent can do and how to ask for it' },
]

const FILES: readonly string[] = [
  'README.md',
  'package.json',
  'tsconfig.json',
  'docs/guide.pdf',
  'docs/design.md',
  'packages/client/src/index.ts',
  'packages/client/src/retry.ts',
  'packages/client/test/poll.test.ts',
  'packages/client/test/retry.test.ts',
  'src/index.ts',
  'src/pool.ts',
  'test/pool.test.ts',
  'test/stream.test.ts',
]

const basenameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

function isSubsequence(needle: string, haystack: string): boolean {
  let at = 0
  for (const char of haystack) if (char === needle[at]) at += 1
  return at === needle.length
}

function rank(path: string, query: string): number | null {
  const lower = path.toLowerCase()
  if (basenameOf(lower).startsWith(query)) return 0
  if (lower.includes(query)) return 1
  return isSubsequence(query, lower) ? 2 : null
}

export function listMockFiles(query: string): string[] {
  const needle = query.trim().toLowerCase()
  return FILES
    .flatMap((path) => {
      const score = needle === '' ? 0 : rank(path, needle)
      return score === null ? [] : [{ path, score }]
    })
    .sort((a, b) => a.score - b.score || a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, FILE_LIST_LIMIT.default)
    .map((entry) => entry.path)
}

export function createMockComposer(): Pick<Api, 'listFiles' | 'projectDirectory' | 'agentCommands' | 'codexSkills'> {
  return {
    projectDirectory: (_sessionId, path) => {
      const prefix = path === '.' ? '' : path + '/'
      const entries = new Map<string, ProjectDirectory['entries'][number]>()
      for (const file of FILES) {
        if (!file.startsWith(prefix)) continue
        const [name, child] = file.slice(prefix.length).split('/')
        if (name === undefined || name === '') continue
        entries.set(name, { name, kind: child === undefined ? 'file' : 'directory' })
      }
      return Promise.resolve({ entries: [...entries.values()], truncated: false })
    },
    listFiles: (_cwd, query) => {
      const files = listMockFiles(query)
      return Promise.resolve({ files, truncated: false })
    },
    codexSkills: () => Promise.resolve([{ name: 'skill-creator', description: 'Create or update a skill' }]),
    agentCommands: () => Promise.resolve([...MOCK_COMMANDS]),
  }
}
