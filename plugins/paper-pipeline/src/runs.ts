import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { AbsolutePath, AgentId, IsoTime, PaperProjectSource, PaperRoleId, PaperRunId, PaperSettings, SessionId } from '@mishu/protocol'
import type { PaperSettingsPatch } from '@mishu/protocol'
import { z } from 'zod'
import { defaultRoleAgents } from './stages.ts'

export const RunRecord = z.object({
  id: PaperRunId,
  title: z.string(),
  dir: AbsolutePath,
  session: SessionId,
  upstream: AbsolutePath,
  venue: z.string().optional(),
  createdAt: IsoTime,
  source: PaperProjectSource.optional(),
  stopped: z.literal(true).optional(),
  retries: z.record(z.string(), z.number().int().positive()).optional(),
})
export type RunRecord = z.infer<typeof RunRecord>

const RunsFile = z.object({ runs: z.array(RunRecord) })

async function readJsonFile(path: string): Promise<unknown> {
  const text = await readFile(path, 'utf8').catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  })
  return text === null ? undefined : (JSON.parse(text) as unknown)
}

async function writeJsonFile(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${String(process.pid)}.tmp`
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await rename(temporary, path)
}

export class RunRegistry {
  readonly #path: string
  #runs: RunRecord[]
  #writing: Promise<void> = Promise.resolve()

  private constructor(path: string, runs: RunRecord[]) {
    this.#path = path
    this.#runs = runs
  }

  static async open(path: string): Promise<RunRegistry> {
    const json = await readJsonFile(path)
    return new RunRegistry(path, json === undefined ? [] : RunsFile.parse(json).runs)
  }

  list(): readonly RunRecord[] {
    return this.#runs
  }

  get(id: string): RunRecord | undefined {
    return this.#runs.find((run) => run.id === id)
  }

  add(record: RunRecord): Promise<void> {
    this.#runs = [...this.#runs, record]
    return this.#save()
  }

  update(id: string, change: (record: RunRecord) => RunRecord): Promise<void> {
    this.#runs = this.#runs.map((run) => (run.id === id ? change(run) : run))
    return this.#save()
  }

  #save(): Promise<void> {
    const snapshot = { runs: this.#runs }
    this.#writing = this.#writing.catch(() => undefined).then(() => writeJsonFile(this.#path, snapshot))
    return this.#writing
  }
}

export function defaultSettings(dataDir: string): PaperSettings {
  return { upstream: join(dataDir, 'skill-sources', 'paper-auto-research'), runAgent: 'claude', roles: defaultRoleAgents() }
}

const StoredSettings = z.object({
  upstream: AbsolutePath.optional(),
  runAgent: AgentId.optional(),
  roles: z.record(PaperRoleId, AgentId).optional(),
})

export function applySettingsPatch(current: PaperSettings, patch: PaperSettingsPatch): PaperSettings {
  return PaperSettings.parse({
    upstream: patch.upstream ?? current.upstream,
    runAgent: patch.runAgent ?? current.runAgent,
    roles: { ...current.roles, ...patch.roles },
  })
}

export class SettingsStore {
  readonly #path: string
  #settings: PaperSettings

  private constructor(path: string, settings: PaperSettings) {
    this.#path = path
    this.#settings = settings
  }

  static async open(path: string, defaults: PaperSettings): Promise<SettingsStore> {
    const stored = StoredSettings.safeParse(await readJsonFile(path).catch(() => undefined))
    return new SettingsStore(path, stored.success ? applySettingsPatch(defaults, stored.data) : defaults)
  }

  get(): PaperSettings {
    return this.#settings
  }

  async update(patch: PaperSettingsPatch): Promise<PaperSettings> {
    const next = applySettingsPatch(this.#settings, patch)
    await writeJsonFile(this.#path, next)
    this.#settings = next
    return next
  }
}
