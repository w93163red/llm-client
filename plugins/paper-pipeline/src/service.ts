import { randomUUID } from 'node:crypto'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { SessionService } from '@mishu/acp-runtime'
import type { CommsState } from '@mishu/agent-comms'
import { PAPER_DECISION_PART, paperRunPage, SessionId } from '@mishu/protocol'
import type { ApiErrorCode, CreatePaperRunRequest, PaperGateAnswer, PaperProjectSource, PaperRun, PaperSettings, PaperSettingsPatch, PaperTarget, PaperTrajectoryResponse, PaperUploadResponse } from '@mishu/protocol'
import { Driver, keyOf } from './driver.ts'
import { defaultSettings, RunRegistry, SettingsStore } from './runs.ts'
import { agentOfA2, DEFAULT_STAGE_TABLE } from './stages.ts'
import type { StageSection } from './stages.ts'
import { UpstreamError } from './upstream.ts'
import type { Described, Upstream } from './upstream.ts'
import { runView } from './view.ts'

export const MAX_TARGET_BYTES = 64 * 1024 * 1024
const FETCH_TIMEOUT_MS = 60_000

export class PaperError extends Error {
  readonly code: Exclude<ApiErrorCode, 'internal'>

  constructor(code: PaperError['code'], message: string) {
    super(message)
    this.name = 'PaperError'
    this.code = code
  }
}

export type Fetch = (url: string, init: { readonly signal: AbortSignal }) => Promise<Response>

export interface PaperRunsOptions {
  readonly dataDir: string
  readonly sessions: SessionService
  readonly comms: CommsState
  readonly upstream: Upstream
  readonly fetch?: Fetch
  readonly clock?: () => number
  readonly onGates?: (open: number) => void
  readonly previous?: Driver | undefined
}

const isPdf = (bytes: Buffer): boolean => bytes.subarray(0, 5).toString('latin1') === '%PDF-'

const RUN_CHAT_INTRO = [
  'This session is the chat of a Mishu paper run. Its working folder is the run directory.',
  'Mishu starts every role of the pipeline in its own session and sends each role session\'s final reply here as a message.',
  'Answer the user\'s questions about the run from the files in this folder. Start no sessions and run no pipeline steps yourself.',
].join('\n')

const logProblem = (message: string): void => {
  console.error(message)
}

export class PaperRuns {
  readonly driver: Driver
  readonly #options: PaperRunsOptions
  readonly #registry: RunRegistry
  readonly #stages = new Map<string, readonly StageSection[]>()
  readonly #settings: SettingsStore
  readonly #root: string

  private constructor(options: PaperRunsOptions, registry: RunRegistry, settings: SettingsStore) {
    this.#options = options
    this.#registry = registry
    this.#settings = settings
    this.#root = join(options.dataDir, 'paper-pipeline')
    this.driver = new Driver(
      {
        sessions: options.sessions,
        comms: options.comms,
        upstream: options.upstream,
        registry,
        settings: () => this.#settings.get(),
        onChange: () => options.onGates?.(this.driver.openGates()),
        onProblem: logProblem,
      },
      options.previous,
    )
  }

  static async open(options: PaperRunsOptions): Promise<PaperRuns> {
    const root = join(options.dataDir, 'paper-pipeline')
    const registry = await RunRegistry.open(join(root, 'runs.json'))
    const settings = await SettingsStore.open(join(root, 'settings.json'), defaultSettings(options.dataDir))
    return new PaperRuns(options, registry, settings)
  }

  async start(): Promise<void> {
    const runs = this.#registry.list().filter((run) => run.source === undefined)
    await Promise.all(
      [...new Set(runs.map((run) => run.upstream))].map((upstream) =>
        this.#describe(upstream).catch((error: unknown) => {
          logProblem(`paper-pipeline: describe failed for ${upstream}: ${error instanceof Error ? error.message : String(error)}`)
        }),
      ),
    )
    for (const record of runs) this.#options.sessions.setWaitingAt(record.session, paperRunPage(record.id, PAPER_DECISION_PART))
    await this.driver.start()
  }

  dispose(): Promise<void> {
    return this.driver.dispose()
  }

  list(): PaperRun[] {
    return this.#registry.list().map((record) => runView(record, this.driver.state(record.id), this.#options.sessions, this.#stageTable(record.upstream)))
  }

  get(id: string): PaperRun {
    const record = this.#registry.get(id)
    if (!record) throw new PaperError('not-found', `no paper run ${id}`)
    return runView(record, this.driver.state(id), this.#options.sessions, this.#stageTable(record.upstream))
  }

  async trajectory(id: string): Promise<PaperTrajectoryResponse> {
    const run = this.get(id)
    if (run.source !== undefined) throw new PaperError('conflict', 'Project setup has no automated pipeline trajectory.')
    try {
      return { run, trajectory: await this.#options.upstream.status(run.upstream, run.dir) }
    } catch (error) {
      if (error instanceof UpstreamError) throw new PaperError('conflict', error.message)
      throw error
    }
  }

  settings(): PaperSettings {
    return this.#settings.get()
  }

  updateSettings(patch: PaperSettingsPatch): Promise<PaperSettings> {
    return this.#settings.update(patch)
  }

  async upload(bytes: Buffer): Promise<PaperUploadResponse> {
    if (!isPdf(bytes)) throw new PaperError('bad-request', 'the target paper must be a PDF')
    const upload = randomUUID().replace(/-/g, '')
    await mkdir(join(this.#root, 'uploads'), { recursive: true })
    await writeFile(this.#uploadPath(upload), bytes)
    return { upload, bytes: bytes.length }
  }

  async create(request: CreatePaperRunRequest): Promise<PaperRun> {
    const settings = this.#settings.get()
    const now = new Date((this.#options.clock ?? Date.now)())
    const id = `${now.toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().slice(0, 8)}`
    const managedDir = join(this.#root, 'runs', id)
    const source = 'source' in request ? request.source : undefined
    const dir = source?.kind === 'project' ? source.folder : managedDir
    const projectTitle = source?.kind === 'project' ? basename(dir) || dir : 'New research project'
    const title = request.title ?? ('target' in request ? titleOf(request.target) : projectTitle)
    if ('target' in request) {
      const target = await this.#targetFile(request.target)
      try {
        await this.#addDescribedRoles(settings)
        await this.#options.upstream.init(settings.upstream, dir, target, request.venue, request.budgets)
      } catch (error) {
        if (error instanceof UpstreamError) throw new PaperError('conflict', `the pipeline could not start the run: ${error.message}`)
        throw error
      }
    } else if (source?.kind === 'project') {
      const found = await stat(dir).catch(() => undefined)
      if (!found?.isDirectory()) throw new PaperError('bad-request', `Project folder is not an accessible directory: ${dir}`)
    } else {
      await mkdir(dir, { recursive: true })
    }
    const session = await this.#options.sessions.create(
      { agent: settings.runAgent, cwd: dir, title: `Paper run: ${title}` },
      source === undefined ? undefined : { initialDraft: projectDraft(source, request.venue) },
    )
    await this.#registry.add({
      id,
      title,
      dir,
      session: SessionId.parse(session.id),
      upstream: settings.upstream,
      ...(request.venue === undefined ? {} : { venue: request.venue }),
      ...(source === undefined ? {} : { source }),
      createdAt: now.toISOString(),
    })
    if (source !== undefined) return this.get(id)
    this.#options.sessions.setWaitingAt(session.id, paperRunPage(id, PAPER_DECISION_PART))
    void this.#options.sessions
      .prompt(session.id, RUN_CHAT_INTRO)
      .then((turn) => turn.done)
      .catch((error: unknown) => {
        logProblem(`paper run ${id}: the run chat did not take its first prompt: ${error instanceof Error ? error.message : String(error)}`)
      })
    await this.driver.kick(id)
    return this.get(id)
  }

  async answer(id: string, gateId: string, answer: PaperGateAnswer): Promise<PaperRun> {
    const record = this.#registry.get(id)
    if (!record) throw new PaperError('not-found', `no paper run ${id}`)
    const { gates, next } = this.driver.state(id)
    const gate = gates.find((g) => g.id === gateId)
    if (!gate) throw new PaperError('not-found', `paper run ${id} has no open gate ${gateId}`)
    if (gate.kind !== answer.kind) throw new PaperError('bad-request', `gate ${gateId} is a ${gate.kind} gate, not ${answer.kind}`)
    const { upstream } = this.#options
    try {
      switch (answer.kind) {
        case 'new-data': {
          if (gate.kind !== 'new-data' || next?.step !== 'ask_authors') break
          const unknown = Object.keys(answer.responses).filter((task) => !gate.taskIds.includes(task))
          if (unknown.length > 0) throw new PaperError('bad-request', `gate ${gateId} asks about ${gate.taskIds.join(', ')}, not ${unknown.join(', ')}`)
          await mkdir(next.dir, { recursive: true })
          for (const [task, text] of Object.entries(answer.responses)) await writeFile(join(next.dir, `${task}.md`), `${text.trim()}\n`)
          break
        }
        case 'input-changed':
          await upstream.repin(record.upstream, record.dir, answer.reason)
          break
        case 'budget':
          if (gate.kind !== 'budget') break
          await upstream.extend(record.upstream, record.dir, gate.budget, answer.by, answer.reason)
          break
        case 'stalled':
          if (gate.kind !== 'stalled') break
          await this.#registry.update(id, (run) => ({ ...run, retries: { ...run.retries, [gate.step]: (run.retries?.[gate.step] ?? 0) + 1 } }))
          break
        case 'problem':
          break
      }
    } catch (error) {
      if (error instanceof UpstreamError) throw new PaperError('conflict', error.message)
      throw error
    }
    await this.driver.kick(id)
    return this.get(id)
  }

  async stop(id: string): Promise<PaperRun> {
    const record = this.#registry.get(id)
    if (!record) throw new PaperError('not-found', `no paper run ${id}`)
    await this.#registry.update(id, (run) => ({ ...run, stopped: true }))
    const { sessions } = this.#options
    if (record.source !== undefined) {
      await sessions.cancel(record.session)
      return this.get(id)
    }
    const working = this.driver.keyedChildren(record).filter((child) => keyOf(child) !== undefined && child.delegation?.endedAt === undefined)
    await Promise.all(working.map((child) => sessions.cancel(child.id)))
    await this.driver.kick(id)
    return this.get(id)
  }

  async #addDescribedRoles(settings: PaperSettings): Promise<void> {
    const { roles } = await this.#describe(settings.upstream)
    const added = Object.fromEntries(roles.filter((role) => settings.roles[role.id] === undefined).map((role) => [role.id, agentOfA2(role.a2) ?? settings.runAgent]))
    if (Object.keys(added).length === 0) return
    logProblem(`paper-pipeline: the upstream describes roles the settings lack; they run on ${Object.entries(added).map(([role, agent]) => `${role}=${agent}`).join(', ')}`)
    await this.#settings.update({ roles: added })
  }

  async #describe(upstream: string): Promise<Described> {
    const described = await this.#options.upstream.describe(upstream)
    this.#stages.set(upstream, described.stages)
    return described
  }

  #stageTable(upstream: string): readonly StageSection[] {
    return this.#stages.get(upstream) ?? DEFAULT_STAGE_TABLE
  }

  #uploadPath(upload: string): string {
    return join(this.#root, 'uploads', `${upload}.pdf`)
  }

  async #targetFile(target: PaperTarget): Promise<string> {
    if (target.kind === 'upload') {
      const path = this.#uploadPath(target.upload)
      const found = await stat(path).catch(() => undefined)
      if (!found?.isFile()) throw new PaperError('not-found', `no upload ${target.upload}`)
      return path
    }
    const url = target.kind === 'arxiv' ? `https://arxiv.org/pdf/${target.id}` : target.url
    const fetcher = this.#options.fetch ?? ((input, init) => fetch(input, init))
    let response: Response
    try {
      response = await fetcher(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    } catch (error) {
      throw new PaperError('bad-request', `could not fetch ${url}: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (!response.ok) throw new PaperError('bad-request', `fetching ${url} answered ${String(response.status)}`)
    if (Number(response.headers.get('content-length') ?? 0) > MAX_TARGET_BYTES) throw new PaperError('bad-request', `${url} is larger than ${String(MAX_TARGET_BYTES)} bytes`)
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length > MAX_TARGET_BYTES) throw new PaperError('bad-request', `${url} is larger than ${String(MAX_TARGET_BYTES)} bytes`)
    if (!isPdf(bytes)) throw new PaperError('bad-request', `${url} did not return a PDF`)
    const { upload } = await this.upload(bytes)
    return this.#uploadPath(upload)
  }
}

function projectDraft(source: PaperProjectSource, venue: string | undefined): string {
  const task = source.kind === 'project'
    ? 'Help me continue the research project in this folder. First inspect its existing files and describe the current state.'
    : 'Help me plan a new research project from scratch.'
  const brief = source.brief === undefined ? [] : [`Research brief:\n${source.brief}`]
  return [
    ...brief,
    task,
    ...(venue === undefined ? [] : [`Target venue: ${venue}`]),
    ...(brief.length === 0 ? ['Ask me about the research goal if it is not clear from the available context.'] : []),
    'Identify the next decisions and propose concrete next steps. Ask before changing any files, running experiments, or starting automated pipeline work.',
  ].join('\n\n')
}

function titleOf(target: PaperTarget): string {
  switch (target.kind) {
    case 'upload':
      return target.name ?? 'Uploaded paper'
    case 'arxiv':
      return `arXiv ${target.id}`
    case 'url':
      return new URL(target.url).pathname.split('/').filter((part) => part !== '').pop() ?? target.url
  }
}
