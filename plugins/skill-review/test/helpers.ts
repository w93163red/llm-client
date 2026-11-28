import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { acpRuntime, SessionsService } from '@mishu/acp-runtime'
import type { SessionService } from '@mishu/acp-runtime'
import { PluginHost } from '@mishu/plugin-host'
import { skillReview, SkillReviewKey } from '../src/index.ts'
import type { SkillReviewService } from '../src/index.ts'

export interface Rig {
  readonly dir: string
  readonly library: string
  readonly claudeSkills: string
  readonly agentsSkills: string
  readonly piSkills: string
  readonly planFile: string
  readonly host: PluginHost
  readonly sessions: SessionService
  readonly review: SkillReviewService
  plan(writes: readonly { path: string; content: string }[]): Promise<void>
  stop(): Promise<void>
}

export interface RigOptions {
  readonly dir?: string
  readonly fork?: boolean
  readonly idleFallbackMs?: number
  readonly reviewDelayMs?: number
  readonly reviewSteps?: number
  readonly reviewRefuses?: boolean
  readonly env?: NodeJS.ProcessEnv
}

export async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mishu-skill-review-'))
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

export async function waitFor(check: () => boolean, what: string, timeoutMs = 8000): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

export async function writeText(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
}

export async function startRig(options: RigOptions = {}): Promise<Rig> {
  const dir = options.dir ?? (await tempDir())
  const planFile = join(dir, 'review-plan.json')
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: join(dir, 'home'),
    CLAUDE_CONFIG_DIR: join(dir, 'home', '.claude'),
    PI_CODING_AGENT_DIR: join(dir, 'home', '.pi', 'agent'),
    MISHU_DEV_FAKE_AGENT: '1',
    MISHU_FAKE_FORK: options.fork === true ? '1' : '0',
    MISHU_FAKE_REVIEW_PLAN: planFile,
    MISHU_FAKE_REVIEW_DELAY_MS: String(options.reviewDelayMs ?? 0),
    MISHU_FAKE_REVIEW_STEPS: String(options.reviewSteps ?? 0),
    MISHU_FAKE_REVIEW_REFUSES: options.reviewRefuses === true ? '1' : '0',
    ...options.env,
  }
  const host = new PluginHost({
    builtins: {
      'acp-runtime': acpRuntime({ dataDir: dir, env }),
      'skill-review': skillReview({ dataDir: dir, env, idleFallbackMs: options.idleFallbackMs ?? 60_000 }),
    },
  })
  await host.boot()
  const sessions = host.service(SessionsService)
  const review = host.service(SkillReviewKey)
  if (!sessions || !review) throw new Error(`plugins did not start: ${JSON.stringify(host.statuses())}`)
  return {
    dir,
    library: join(dir, 'skills'),
    claudeSkills: join(dir, 'home', '.claude', 'skills'),
    agentsSkills: join(dir, 'home', '.agents', 'skills'),
    piSkills: join(dir, 'home', '.pi', 'agent', 'skills'),
    planFile,
    host,
    sessions,
    review,
    plan: (writes) => writeFile(planFile, JSON.stringify(writes)),
    async stop() {
      await sessions.close()
      await host.dispose()
    },
  }
}

export interface SeedOptions {
  readonly id: string
  readonly parent?: string
  readonly appMode?: string
}

export async function seedSession(dir: string, { id, parent, appMode = 'default' }: SeedOptions): Promise<void> {
  const agentSessionId = `fake-${id}`
  const now = new Date().toISOString()
  await writeText(
    join(dir, 'sessions', `${id}.json`),
    JSON.stringify({
      id,
      agent: 'fake',
      agentSessionId,
      owner: 'tester',
      cwd: '/work',
      extraDirs: [],
      appMode,
      config: {},
      title: id,
      titleLocked: false,
      started: false,
      unseen: false,
      unsent: [],
      gone: false,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
      ...(parent === undefined ? {} : { parent }),
    }),
  )
  await writeText(join(dir, 'fake-agent', `${agentSessionId}.json`), JSON.stringify({ cwd: '/work', model: 'fake-fast', updates: [] }))
}

export const PAPER_FILES: Readonly<Record<string, string>> = {
  'SKILL.md': '---\nname: paper-writing\ndescription: Write research papers in the author voice.\n---\nRead author_profile/voice.md first.\n',
  'author_profile/voice.md': 'Short sentences. No hedging.\n',
  'writing_checklists/intro.md': '- State the gap in the first paragraph.\n',
}

export async function makePaperSkill(root: string, files: Readonly<Record<string, string>> = PAPER_FILES): Promise<string> {
  for (const [path, content] of Object.entries(files)) await writeText(join(root, path), content)
  return root
}
