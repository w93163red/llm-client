import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { DEFAULT_PROMPT } from './prompt.ts'

export const RunStyle = z.enum(['inline', 'fork'])
export type RunStyle = z.infer<typeof RunStyle>

export const DEFAULT_THRESHOLD = 15
export const DEFAULT_BODY_LIMIT = 24_000
export const DEFAULT_REFS_LIMIT = 40_000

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
  library: z.string().regex(/^\//, 'must be an absolute path'),
  prompt: z.string().min(1),
})
export type ReviewSettings = z.infer<typeof ReviewSettings>

export const ReviewSettingsPatch = ReviewSettings.partial()
export type ReviewSettingsPatch = z.infer<typeof ReviewSettingsPatch>

export function defaultSettings(dataDir: string): ReviewSettings {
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
    library: join(dataDir, 'skills'),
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

export async function loadSettings(path: string, dataDir: string): Promise<ReviewSettings> {
  const defaults = defaultSettings(dataDir)
  const stored = ReviewSettingsPatch.safeParse(await readJson(path))
  const merged = ReviewSettings.safeParse({ ...defaults, ...(stored.success ? stored.data : {}) })
  return merged.success ? merged.data : defaults
}
