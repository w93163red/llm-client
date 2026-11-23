import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from './cdp.ts'
import type { RunInfo } from './scenario.ts'

export const DEMO = 'verify-ui-demo'
const MARKER = 'verify-ui-demo-marker'

const fixtures = (run: RunInfo) => join(run.repo, '.claude/skills/verify-mishu-web/fixtures/plugin-ui')

export interface DemoWeb {
  readonly dist: string
  readonly chunk: string
  readonly serverFolder: string
}

// The demo client folder exists in plugins/ only while vite builds, so the repo never holds a plugin that has no builtin.
export function buildDemoWeb(run: RunInfo, name: string): DemoWeb {
  const dist = join(run.scratch, `${name}-dist`)
  const serverFolder = join(run.scratch, `${name}-plugin`, DEMO)
  const clientFolder = join(run.repo, 'plugins', DEMO)
  rmSync(join(serverFolder, '..'), { recursive: true, force: true })
  cpSync(join(fixtures(run), 'server'), serverFolder, { recursive: true })
  mkdirSync(join(clientFolder, 'src'), { recursive: true })
  try {
    cpSync(join(fixtures(run), 'client'), join(clientFolder, 'src', 'client'), { recursive: true })
    const built = spawnSync('npm', ['-w', 'apps/web', 'run', 'build', '--', '--outDir', dist, '--emptyOutDir'], { cwd: run.repo, encoding: 'utf8' })
    if (built.status !== 0) throw new Error(`the web build failed:\n${built.stdout}\n${built.stderr}`)
  } finally {
    rmSync(clientFolder, { recursive: true, force: true })
  }
  const assets = join(dist, 'assets')
  const chunks = readdirSync(assets).filter((file) => file.endsWith('.js') && readFileSync(join(assets, file), 'utf8').includes(MARKER))
  if (chunks.length !== 1 || chunks[0] === undefined) throw new Error(`expected one chunk with the demo client, found ${JSON.stringify(chunks)}`)
  const entry = readdirSync(assets).filter((file) => file.startsWith('index-') && file.endsWith('.js'))
  if (entry.some((file) => readFileSync(join(assets, file), 'utf8').includes(MARKER))) throw new Error('the demo client is inside the entry chunk, so it is not lazy')
  return { dist, chunk: chunks[0], serverFolder }
}

export const chunkRequests = (page: Page, chunk: string): Promise<number> =>
  page.eval<number>(`performance.getEntriesByType('resource').filter((entry) => new URL(entry.name).pathname.endsWith(${JSON.stringify(`/assets/${chunk}`)})).length`)

export const counters = (page: Page): Promise<{ mounts: number; unmounts: number }> =>
  page.eval<{ mounts: number; unmounts: number }>('window.__vud ?? { mounts: 0, unmounts: 0 }')

export const railEntry = (id: string) => `[data-testid="rail-${DEMO}-${id}"]`
