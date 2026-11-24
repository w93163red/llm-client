import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { VerifyServer } from '../../../../scripts/verify/server.ts'
import type { Page } from './cdp.ts'
import { withOwnServer } from './plugins.ts'
import type { RunInfo } from './scenario.ts'

const CANNED = join('skills', 'research-pipeline', 'scripts', 'canned_run.py')
const PIPELINE = join('skills', 'research-pipeline', 'scripts', 'pipeline.py')

export const upstreamSource = (): string => process.env['MISHU_PAPER_UPSTREAM'] ?? join(homedir(), 'code', 'paper-auto-research')

export const paperSkip = (): string | undefined =>
  existsSync(join(upstreamSource(), CANNED)) ? undefined : `no research-pipeline with canned_run.py at ${upstreamSource()}; set MISHU_PAPER_UPSTREAM to a paper-auto-research checkout`

export const ENTRY = '[data-testid="rail-paper-pipeline-runs"]'
export const RUN = '[data-testid="paper-run"]'
export const STATUS = '[data-testid="paper-status"]'
export const row = (id: string) => `[data-testid="paper-row"][data-row-id="${id}"]`
export const rowState = (id: string) => `document.querySelector(${JSON.stringify(row(id))})?.dataset.state`

export const shownRunId = (page: Page) => page.eval<string>(`document.querySelector(${JSON.stringify(RUN)}).dataset.run`)

export async function startFromUpload(page: Page, pdf: string, runTimeout = 20000): Promise<string> {
  await page.waitForSelector('[data-testid="paper-new-run"]')
  await page.setInputFiles('[data-testid="paper-file"]', [pdf])
  await page.waitFor('!document.querySelector("[data-testid=paper-new-run] button[type=submit]").disabled')
  await page.click('[data-testid="paper-new-run"] button[type="submit"]')
  await page.waitForSelector(RUN, runTimeout)
  return shownRunId(page)
}

export interface PaperWorld {
  readonly server: VerifyServer
  readonly upstream: string
  readonly scratch: string
  scenario(options: Readonly<Record<string, unknown>>): void
  release(name: string): string
  open(name: string): void
  settings(patch: Readonly<Record<string, unknown>>): Promise<void>
  pdf(name: string): string
}

function webDist(run: RunInfo): string {
  const dist = join(run.scratch, 'paper-dist')
  if (existsSync(join(dist, 'index.html'))) return dist
  const built = spawnSync('npm', ['-w', 'apps/web', 'run', 'build', '--', '--outDir', dist, '--emptyOutDir'], { cwd: run.repo, encoding: 'utf8' })
  if (built.status !== 0) throw new Error(`the web build failed:\n${built.stdout}\n${built.stderr}`)
  return dist
}

export async function withPaperServer(run: RunInfo, name: string, body: (world: PaperWorld) => Promise<void>): Promise<void> {
  const root = join(run.scratch, name)
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
  const upstream = join(root, 'upstream')
  const cloned = spawnSync('git', ['clone', '-q', upstreamSource(), upstream], { encoding: 'utf8' })
  if (cloned.status !== 0) throw new Error(`could not clone ${upstreamSource()}: ${cloned.stderr}`)
  const scenarioFile = join(root, 'scenario.json')
  writeFileSync(scenarioFile, '{}')
  const scripts = join(upstream, 'skills', 'research-pipeline', 'scripts')
  const described = spawnSync('python3', ['-B', join(upstream, PIPELINE), 'describe'], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } })
  if (described.status !== 0) throw new Error(`pipeline.py describe failed: ${described.stderr}`)
  const roles = (JSON.parse(described.stdout) as { roles: { id: string }[] }).roles.map((role) => role.id)
  await withOwnServer(run, name, {
    webDir: webDist(run),
    env: {
      MISHU_FAKE_PROMPT_HOOK: join(run.repo, '.claude', 'skills', 'verify-mishu-paper-pipeline', 'scripts', 'canned-role.ts'),
      MISHU_PAPER_CANNED: scripts,
      MISHU_PAPER_HARNESS: scenarioFile,
      MISHU_PAPER_HARNESS_STATE: join(root, 'harness-state'),
    },
  }, async (server) => {
    const world: PaperWorld = {
      server,
      upstream,
      scratch: root,
      scenario: (options) => { writeFileSync(scenarioFile, JSON.stringify(options)) },
      release: (file) => join(root, file),
      open: (file) => { writeFileSync(join(root, file), '') },
      settings: async (patch) => {
        const response = await fetch(`${server.url}/api/paper/settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) })
        if (!response.ok) throw new Error(`settings answered ${String(response.status)}: ${await response.text()}`)
      },
      pdf: (file) => {
        const path = join(root, file)
        writeFileSync(path, `%PDF-1.4 target paper ${file}\n`)
        return path
      },
    }
    await world.settings({ upstream, runAgent: 'fake', roles: Object.fromEntries(roles.map((role) => [role, 'fake'])) })
    await body(world)
  })
}
