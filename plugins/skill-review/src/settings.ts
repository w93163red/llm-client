import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { DEFAULT_PROMPT, OLD_DEFAULT_PROMPT_SHA256S } from './prompt.ts'

export const RunStyle = z.enum(['inline', 'fork'])
export type RunStyle = z.infer<typeof RunStyle>

export const DEFAULT_THRESHOLD = 15
export const DEFAULT_BODY_LIMIT = 24_000
export const DEFAULT_REFS_LIMIT = 40_000
export const DEFAULT_SOURCE_SYNC_HOURS = 6

const limit = z.number().int().min(1000).max(1_000_000)

export const ReviewSettings = z.object({
  enabled: z.boolean(),
  threshold: z.number().int().min(1).max(10_000),
  style: RunStyle,
  waitUntilIdle: z.boolean(),
  reviewModel: z.string().min(1).nullable(),
  includeSubagents: z.boolean(),
  skipNonInteractive: z.boolean(),
  bodyLimit: limit,
  refsLimit: limit,
  sourceSyncHours: z.number().int().min(0).max(168),
  library: z.string().regex(/^\//, 'must be an absolute path'),
  publishTo: z.array(z.string().regex(/^\//, 'must be an absolute path')),
  userRegistry: z.string().regex(/^\//, 'must be an absolute path').nullable(),
  writingSkill: z.string().min(1).nullable(),
  prompt: z.string().min(1),
})
export type ReviewSettings = z.infer<typeof ReviewSettings>

export const ReviewSettingsPatch = ReviewSettings.partial()
export type ReviewSettingsPatch = z.infer<typeof ReviewSettingsPatch>

export interface AgentHomes {
  readonly home: string
  readonly claudeConfig: string
  readonly piAgentDir: string
}

export function agentHomes(env: NodeJS.ProcessEnv): AgentHomes {
  const home = env['HOME'] ?? homedir()
  return { home, claudeConfig: env['CLAUDE_CONFIG_DIR'] ?? join(home, '.claude'), piAgentDir: env['PI_CODING_AGENT_DIR'] || join(home, '.pi', 'agent') }
}

export const userRegistryPath = ({ home }: AgentHomes): string => join(home, '.claude', 'state', 'skill-provenance.json')

export const publishFolders = ({ home, claudeConfig, piAgentDir }: AgentHomes): string[] => [join(claudeConfig, 'skills'), join(home, '.agents', 'skills'), join(piAgentDir, 'skills')]

const legacyPublishFolders = ({ home, claudeConfig }: AgentHomes): string[] => [join(claudeConfig, 'skills'), join(home, '.agents', 'skills')]

export const AGENT_SKILL_AGENTS = ['claude', 'codex', 'opencode', 'pi'] as const

export interface AgentSkillFolders {
  readonly agent: (typeof AGENT_SKILL_AGENTS)[number]
  readonly label: string
  readonly reads: readonly string[]
}

export function skillFoldersByAgent({ home, claudeConfig, piAgentDir }: AgentHomes): AgentSkillFolders[] {
  const shared = join(home, '.agents', 'skills')
  return [
    { agent: 'claude', label: 'Claude Code', reads: [join(claudeConfig, 'skills')] },
    { agent: 'codex', label: 'Codex', reads: [shared] },
    { agent: 'opencode', label: 'OpenCode', reads: [shared] },
    { agent: 'pi', label: 'Pi', reads: [join(piAgentDir, 'skills'), shared] },
  ]
}

export function defaultSettings(dataDir: string, homes: AgentHomes): ReviewSettings {
  return {
    enabled: true,
    threshold: DEFAULT_THRESHOLD,
    style: 'inline',
    waitUntilIdle: true,
    reviewModel: null,
    includeSubagents: false,
    skipNonInteractive: true,
    bodyLimit: DEFAULT_BODY_LIMIT,
    refsLimit: DEFAULT_REFS_LIMIT,
    sourceSyncHours: DEFAULT_SOURCE_SYNC_HOURS,
    library: join(dataDir, 'skills'),
    publishTo: publishFolders(homes),
    userRegistry: userRegistryPath(homes),
    writingSkill: 'paper-writing',
    prompt: DEFAULT_PROMPT,
  }
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(`${path}.tmp`, JSON.stringify(value, null, 2))
  await rename(`${path}.tmp`, path)
}

export async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return undefined
  }
}

const isOldDefaultPrompt = (prompt: string): boolean => OLD_DEFAULT_PROMPT_SHA256S.includes(createHash('sha256').update(prompt).digest('hex'))

export function storedSettings(settings: ReviewSettings): ReviewSettingsPatch {
  const { prompt, ...rest } = settings
  return prompt === DEFAULT_PROMPT ? rest : settings
}

export async function loadSettings(path: string, dataDir: string, homes: AgentHomes): Promise<ReviewSettings> {
  const defaults = defaultSettings(dataDir, homes)
  const stored = ReviewSettingsPatch.safeParse(await readJson(path))
  const patch = stored.success ? stored.data : {}
  const legacy = legacyPublishFolders(homes)
  const isLegacyDefault = patch.publishTo?.length === legacy.length && patch.publishTo.every((folder, index) => folder === legacy[index])
  const merged = ReviewSettings.safeParse({ ...defaults, ...patch, ...(isLegacyDefault ? { publishTo: defaults.publishTo } : {}) })
  if (!merged.success) return defaults
  return isOldDefaultPrompt(merged.data.prompt) ? { ...merged.data, prompt: DEFAULT_PROMPT } : merged.data
}
