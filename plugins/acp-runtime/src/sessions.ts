import { randomUUID } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { pathToFileURL } from 'node:url'
import { methods, RequestError } from '@agentclientprotocol/sdk'
import type { ContentBlock, ListSessionsResponse, McpServer, PermissionOption, RequestPermissionRequest, RequestPermissionResponse, SessionConfigOption, SessionInfo, SessionModeState, SessionUpdate } from '@agentclientprotocol/sdk'
import { defaultKey, FileAttachment, ImageAttachment, ImageMime, messageOf, offers, optionOfCategory, PluginPageHash, SessionId, supportsAdditionalDirectories, supportsFork, supportsList, supportsSteering, TranscriptEvent } from '@mishu/protocol'
import type {
  ActionSummary,
  AgentCommand,
  AgentId,
  BranchContext,
  BranchPreviewResponse,
  BranchRequest,
  ConfigChoice,
  ConfigOption,
  CreateSessionRequest,
  Delegation,
  EventDraft,
  ImportableResponse,
  ImportSessionRequest,
  LiveStatus,
  PermissionOptionKind,
  PromptDelivery,
  PromptFile,
  SelectOption,
  Session,
  SessionView,
  StopReason,
  UiMessage,
  UiPlacement,
  UnsentMessage,
  UserOrigin,
} from '@mishu/protocol'
import { z } from 'zod'
import { Adapter } from './adapter.ts'
import type { SessionSink } from './adapter.ts'
import { FORKS_AT_MESSAGE, KEEPS_COMMANDS_AFTER_CANCEL } from './agents.ts'
import type { AgentRegistry } from './agents.ts'
import { AttachmentError, safeFileName } from './attachments.ts'
import { attachmentsOf, carriedCopy, checkpointOf, importedBefore, openToolEnds, planBranch, replayPreamble, WHY_BEFORE_IMPORT } from './branch.ts'
import type { Checkpoints } from './branch.ts'
import { retainedSnapshots } from './checkpoint-retention.ts'
import type { CleanupReport, SnapshotResult } from './checkpoints.ts'
import type { AttachmentStore } from './attachments.ts'
import { fromAgent, NOTHING_REPORTED, reported, settle, unmet, view, withMode, withOptions } from './config.ts'
import type { Reported, Wants } from './config.ts'
import type { AgentDefaults } from './defaults.ts'
import { agentName, framedTurns, importableOf, importedIds, listFailure, loadFailure, userMessagesOf } from './import.ts'
import type { McpServerRegistry, McpSessionInfo } from './mcp.ts'
import { knownHistory, UpdateMapper } from './mapper.ts'
import type { KnownHistory } from './mapper.ts'
import type { ImageIntake } from './mapper.ts'
import { resolveMentions } from './mentions.ts'
import { SessionError } from './session-error.ts'
import { startSideTurn } from './side-turn.ts'
import type { SideTurn, SideTurnOptions } from './side-turn.ts'
import { nextStatus } from './status.ts'
import type { LiveInput } from './status.ts'
import type { SessionStore } from './store.ts'
import { titleFromPrompt } from './title.ts'

export { SessionError }

const ForkResponse = z.object({ sessionId: z.string().min(1), configOptions: z.array(z.custom<SessionConfigOption>()).nullish(), modes: z.custom<SessionModeState>().nullish() })

export interface PromptAttachments {
  readonly images: readonly string[]
  readonly files: readonly PromptFile[]
  readonly mentions: readonly string[]
}

export const NO_ATTACHMENTS: PromptAttachments = { images: [], files: [], mentions: [] }

export type TurnResult = { readonly kind: 'stopped'; readonly stopReason: StopReason } | { readonly kind: 'failed'; readonly message: string }

export interface Turn {
  readonly done: Promise<TurnResult>
}

interface PromptContent {
  readonly blocks: ContentBlock[]
  readonly images: ImageAttachment[]
  readonly files: FileAttachment[]
  readonly mentions: string[]
}

interface TurnRequest {
  readonly text: string
  readonly display: string
  readonly origin?: UserOrigin | undefined
  readonly actionSummary?: ActionSummary | undefined
  readonly attachments: PromptAttachments
  readonly commsId?: string | undefined
  readonly queuedId?: string | undefined
  readonly sentAs?: string | undefined
  readonly userId?: string | undefined
}

export class TranscriptWriteError extends Error {
  constructor(cause: unknown) {
    super(`the transcript write failed: ${cause instanceof Error ? cause.message : String(cause)}`)
    this.name = 'TranscriptWriteError'
  }
}

type TrackedCommsWrite = { readonly kind: 'pending' } | { readonly kind: 'failed'; readonly error: TranscriptWriteError }

export type CommsWrite = TrackedCommsWrite | { readonly kind: 'none' } | { readonly kind: 'written'; readonly at: string }

export type Submission =
  | { readonly kind: 'started'; readonly turn: Turn }
  | { readonly kind: 'queued'; readonly message: UnsentMessage }
  | { readonly kind: 'steered'; readonly delivered: Promise<void> }

export type TurnOffer =
  | { readonly kind: 'started'; readonly turn: Turn }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'in-transcript'; readonly at: string }

interface PendingPermission {
  readonly options: readonly PermissionOption[]
  readonly resolve: (response: RequestPermissionResponse) => void
}

interface Prompt {
  stopped: boolean
  closesAgentSession: boolean
  readonly settled: Promise<void>
}

interface Live {
  readonly id: string
  status: LiveStatus
  runningSince: string | null
  adapter: Adapter | null
  readonly mapper: UpdateMapper
  reported: Reported
  readonly pending: Map<string, PendingPermission>
  prompt: Prompt | null
  detach: (() => void) | null
  opening: Promise<void> | null
  promptsWaiting: number
  draining: boolean
  settling: NodeJS.Timeout | null
}

export interface SessionServiceOptions {
  readonly store: SessionStore
  readonly agents: AgentRegistry
  readonly mcp?: McpServerRegistry
  readonly attachments?: AttachmentStore
  readonly defaults?: AgentDefaults
  readonly checkpoints?: Checkpoints
  readonly snapshotWaitMs?: number
  readonly clock?: () => number
  readonly beforeCommsPrompt?: (id: string, commsId: string) => void
}

export interface CreateOptions {
  readonly parent?: SessionId
  readonly delegation?: Pick<Delegation, 'via' | 'prompt'>
  readonly initialDraft?: string
}

export interface ImportOutcome {
  readonly session: SessionView
  readonly existing: boolean
}

export type StatusListener = (id: string, status: LiveStatus) => void

export type StopListener = (id: string) => void

export type QueueListener = (id: string) => void

const STEERING_METHOD = '_session/steering'
const SteerOutcome = z.object({ outcome: z.enum(['injected', 'promptRequired', 'startedNewTurn']) })

const QUEUED_GONE = 'that message is no longer queued: it was already sent or removed'

const STOPPED: TurnResult = { kind: 'stopped', stopReason: 'cancelled' }

const CANCELLED: RequestPermissionResponse = { outcome: { outcome: 'cancelled' } }

const AGENT_LOOKUP_SESSIONS = 20
const UNREFERENCED_IMAGE_GRACE_MS = 60 * 60 * 1000

const STOPPED_PROMPT_GRACE_MS = 10_000
const SNAPSHOT_WAIT_MS = 3_000

const LATE_TEXT_QUIET_MS = 150

const NO_HISTORY: KnownHistory = { messageIds: new Set(), thoughtIds: new Set(), toolCallIds: new Set(), userMessages: 0 }

const IMPORT_LIST_PAGES = 50

const IMPORT_SCAN_LIMIT = 5000

const SURVIVES_STOP: ReadonlySet<SessionUpdate['sessionUpdate']> = new Set(['config_option_update', 'current_mode_update'])

export class SessionService {
  readonly #store: SessionStore
  readonly #agents: AgentRegistry
  readonly #mcp: McpServerRegistry | undefined
  readonly #attachments: AttachmentStore | undefined
  readonly #defaults: AgentDefaults | undefined
  readonly #checkpoints: Checkpoints | undefined
  readonly #snapshotWaitMs: number
  readonly #clock: () => number
  readonly #beforeCommsPrompt: ((id: string, commsId: string) => void) | undefined
  readonly #live = new Map<string, Live>()
  readonly #adapters = new Map<string, Promise<Adapter>>()
  #lastCodexStart: Promise<void> = Promise.resolve()
  readonly #turns = new Set<Promise<TurnResult>>()
  readonly #steers = new Set<Promise<void>>()
  #sideTurns = 0
  readonly #statusListeners = new Set<StatusListener>()
  readonly #stopListeners = new Set<StopListener>()
  readonly #queueListeners = new Set<QueueListener>()
  readonly #removedListeners = new Set<(id: string) => void>()
  readonly #waiting = new Map<string, { readonly reason: string | undefined; readonly page: PluginPageHash | undefined }>()
  readonly #commsWrites = new Map<string, TrackedCommsWrite>()
  readonly #importing = new Map<string, Promise<ImportOutcome>>()
  #shutdown: 'open' | 'closing' | 'restarting' = 'open'

  constructor(options: SessionServiceOptions) {
    this.#store = options.store
    this.#agents = options.agents
    this.#mcp = options.mcp
    this.#attachments = options.attachments
    this.#defaults = options.defaults
    this.#checkpoints = options.checkpoints
    this.#snapshotWaitMs = options.snapshotWaitMs ?? SNAPSHOT_WAIT_MS
    this.#clock = options.clock ?? Date.now
    this.#beforeCommsPrompt = options.beforeCommsPrompt
    for (const session of this.#store.list()) this.#live.set(session.id, this.#freshLive(session.id))
  }

  list(): SessionView[] {
    return this.#store
      .list()
      .map((session) => this.#view(session))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  get(id: string): SessionView | undefined {
    const session = this.#store.get(id)
    return session ? this.#view(session) : undefined
  }

  events(id: string): readonly TranscriptEvent[] {
    return this.#store.events(id)
  }

  #newestOf(agent: AgentId): SessionView[] {
    return this.list().filter((session) => session.agent === agent).slice(0, AGENT_LOOKUP_SESSIONS)
  }

  latestCommands(agent: AgentId): AgentCommand[] {
    for (const { id } of this.#newestOf(agent)) {
      const announced = this.#store.events(id).findLast((event) => event.kind === 'commands')
      if (announced?.kind === 'commands') return announced.commands
    }
    return []
  }

  latestModel(agent: AgentId): SelectOption | null {
    for (const { configOptions } of this.#newestOf(agent)) {
      const reportedModel = configOptions?.find((option): option is SelectOption => option.type === 'select' && option.category === 'model')
      if (reportedModel === undefined) continue
      const remembered = this.#defaults?.candidates(agent, defaultKey(reportedModel)).find((choice): choice is string => offers(reportedModel, choice) && typeof choice === 'string')
      return remembered === undefined ? reportedModel : { ...reportedModel, currentValue: remembered }
    }
    return null
  }

  lastSeq(id: string): number {
    return this.#store.lastSeq(id)
  }

  subscribe(id: string, listener: (events: readonly TranscriptEvent[]) => void): () => void {
    return this.#store.subscribe(id, listener)
  }

  observe(observer: (id: string, events: readonly TranscriptEvent[]) => void): () => void {
    return this.#store.observe(observer)
  }

  onStatus(listener: StatusListener): () => void {
    this.#statusListeners.add(listener)
    return () => {
      this.#statusListeners.delete(listener)
    }
  }

  onStop(listener: StopListener): () => void {
    this.#stopListeners.add(listener)
    return () => {
      this.#stopListeners.delete(listener)
    }
  }

  onQueueChange(listener: QueueListener): () => void {
    this.#queueListeners.add(listener)
    return () => {
      this.#queueListeners.delete(listener)
    }
  }

  async create(request: CreateSessionRequest, options: CreateOptions = {}): Promise<SessionView> {
    this.#assertNotRestarting()
    const entry = this.#agents.get(request.agent)
    if (!entry) throw new SessionError('not-found', `unknown agent ${request.agent}`)
    if (!this.#agents.isInstalled(request.agent)) {
      throw new SessionError('agent-unavailable', this.#agents.isManaged(request.agent) ? `${request.agent} is not installed yet; install it from the agent list first` : `${entry.command} is not installed`)
    }
    const adapter = await this.#adapter(request.agent, request.codexContextWindow)
    const id = SessionId.parse(randomUUID())
    const mcpServers = this.#mcpServers(adapter, { id, agent: request.agent, ...(options.parent ? { parent: options.parent } : {}) })
    const created = await this.#call(() => adapter.agent.request(methods.agent.session.new, { cwd: request.cwd, mcpServers, ...this.#attachmentDirectories(adapter) }))
    const now = this.#iso()
    const draft = options.initialDraft?.trim()
    const unsent: UnsentMessage[] = draft ? [{ id: randomUUID(), text: draft, images: [], at: now, draft: true }] : []
    const session: Session = {
      id,
      agent: request.agent,
      agentSessionId: created.sessionId,
      owner: userInfo().username,
      cwd: request.cwd,
      extraDirs: [],
      appMode: 'default',
      ...(request.agentMode ? { agentMode: request.agentMode } : {}),
      ...(request.codexContextWindow === undefined ? {} : { codexContextWindow: request.codexContextWindow }),
      config: {},
      configOptions: view(reported(created)),
      title: request.title ?? 'New session',
      titleLocked: request.title !== undefined,
      started: false,
      unseen: false,
      unsent,
      ...(unsent.length > 0 ? { queuePaused: true } : {}),
      gone: false,
      archivedAt: null,
      ...(options.parent ? { parent: options.parent } : {}),
      ...(options.delegation ? { delegation: options.delegation } : {}),
      createdAt: now,
      updatedAt: now,
    }
    this.#store.save(session)
    const live = this.#freshLive(id)
    live.reported = reported(created)
    this.#live.set(id, live)
    this.#attach(id, live, adapter, created.sessionId)
    if (request.agentMode) await this.#chooseMode(id, live, adapter, created.sessionId, request.agentMode)
    await this.#applyDefaultsQuietly(id, live, adapter, created.sessionId, request.agent, request.model)
    this.#transition(live, 'open')
    return this.#view(this.#store.get(id) ?? session)
  }

  async listImportable(agent: AgentId, options: { readonly cwd?: string } = {}): Promise<ImportableResponse> {
    const adapter = await this.#adapterToImport(agent)
    if (!supportsList(adapter.capabilities)) throw new SessionError('agent-unavailable', `${agentName(agent)} does not offer a list of its sessions, so Mishu cannot import from it.`)
    const folder = options.cwd === undefined ? null : await realpath(options.cwd).catch(() => options.cwd ?? null)
    const infos: SessionInfo[] = []
    let cursor: string | null = null
    let truncated = false
    try {
      for (let page = 0; ; page++) {
        const response: ListSessionsResponse = await adapter.agent.request(methods.agent.session.list, { cwd: folder, cursor })
        infos.push(...response.sessions)
        cursor = response.nextCursor ?? null
        if (cursor === null) break
        if (page + 1 >= IMPORT_LIST_PAGES || infos.length >= IMPORT_SCAN_LIMIT) {
          truncated = true
          break
        }
      }
    } catch (error) {
      throw listFailure(agent, error)
    }
    const listed = importableOf(infos, importedIds(this.#store.list(), agent), this.#clock())
    const store = this.#agents.storeOf(agent)
    return { agent, ...(store === undefined ? {} : { store }), sessions: listed.sessions, truncated: truncated || listed.truncated }
  }

  importSession(request: ImportSessionRequest): Promise<ImportOutcome> {
    const key = `${request.agent}\u0000${request.agentSessionId}`
    const running = this.#importing.get(key)
    if (running !== undefined) return running.then(({ session }) => ({ session, existing: true }))
    const started = this.#import(request).finally(() => {
      this.#importing.delete(key)
    })
    this.#importing.set(key, started)
    return started
  }

  async #adapterToImport(agent: AgentId): Promise<Adapter> {
    const entry = this.#agents.get(agent)
    if (!entry) throw new SessionError('not-found', `unknown agent ${agent}`)
    if (!this.#agents.isInstalled(agent)) {
      throw new SessionError('agent-unavailable', this.#agents.isManaged(agent) ? `${agentName(agent)} is not installed yet; install it from the agent list first` : `${entry.command} is not installed`)
    }
    try {
      return await this.#adapter(agent)
    } catch (error) {
      if (error instanceof SessionError) throw error
      throw new SessionError('agent-unavailable', messageOf(error))
    }
  }

  async #import(request: ImportSessionRequest): Promise<ImportOutcome> {
    const { agent, agentSessionId, cwd } = request
    const known = this.#store.list().find((session) => session.agent === agent && session.agentSessionId === agentSessionId)
    if (known !== undefined) return { session: this.#view(known), existing: true }
    const adapter = await this.#adapterToImport(agent)
    if (adapter.capabilities.loadSession !== true) throw new SessionError('agent-unavailable', `${agentName(agent)} cannot open earlier sessions, so Mishu cannot import from it.`)
    if (!(await stat(cwd).then((found) => found.isDirectory(), () => false))) throw new SessionError('bad-request', `The folder ${cwd} no longer exists, so that session cannot be continued there.`)
    const id = SessionId.parse(randomUUID())
    const live = this.#freshLive(id)
    const replayed = await this.#replayHistory(live, adapter, { agent, agentSessionId, cwd, mcpServers: this.#mcpServers(adapter, { id, agent }) })
    const drafts = framedTurns(replayed.drafts)
    const messages = userMessagesOf(drafts)
    const firstUser = drafts.find((draft) => draft.kind === 'user')
    const named = request.title ?? replayed.title ?? (firstUser?.kind === 'user' ? titleFromPrompt(firstUser.text) : '')
    const now = this.#iso()
    const session: Session = {
      id,
      agent,
      agentSessionId,
      owner: userInfo().username,
      cwd,
      extraDirs: [],
      appMode: 'default',
      config: {},
      title: named === '' ? 'Imported session' : named,
      titleLocked: false,
      started: true,
      unseen: false,
      unsent: [],
      gone: false,
      archivedAt: null,
      imported: { at: now, messages },
      createdAt: now,
      updatedAt: now,
    }
    this.#store.save(session)
    this.#live.set(id, live)
    this.#saveReportedOptions(id, live, replayed.reported)
    this.#append(id, [...drafts.map((draft): EventDraft => ({ ...draft, replayed: true })), { kind: 'imported', agent, messages, ...(request.updatedAt === undefined ? {} : { lastActivity: request.updatedAt }) }])
    this.#attach(id, live, adapter, agentSessionId)
    await this.#applyDefaultsQuietly(id, live, adapter, agentSessionId, agent, undefined)
    this.#transition(live, 'open')
    await this.#store.flush()
    return { session: this.#view(this.#store.get(id) ?? session), existing: false }
  }

  async #replayHistory(live: Live, adapter: Adapter, { agent, agentSessionId, cwd, mcpServers }: { agent: AgentId; agentSessionId: string; cwd: string; mcpServers: McpServer[] }): Promise<{ drafts: EventDraft[]; title: string | undefined; reported: Reported }> {
    const collected: EventDraft[] = []
    const detach = adapter.register(agentSessionId, {
      onUpdate: (update) => {
        if (update.sessionUpdate === 'config_option_update' || update.sessionUpdate === 'current_mode_update') return
        collected.push(...live.mapper.map(update))
      },
      onPermission: () => Promise.resolve(CANCELLED),
    })
    live.mapper.startReplay(NO_HISTORY)
    try {
      const response = await adapter.agent.request(methods.agent.session.load, { sessionId: agentSessionId, cwd, mcpServers, ...this.#attachmentDirectories(adapter) })
      collected.push(...live.mapper.endReplay())
      return { drafts: collected, title: collected.findLast((draft) => draft.kind === 'title')?.text, reported: reported(response) }
    } catch (error) {
      live.mapper.endReplay()
      throw loadFailure(agent, error)
    } finally {
      detach()
    }
  }

  async prompt(id: string, text: string, display = text, origin?: UserOrigin, attachments: PromptAttachments = NO_ATTACHMENTS, actionSummary?: ActionSummary, userId?: string): Promise<Turn> {
    this.#assertNotRestarting()
    const { live } = this.#find(id)
    live.promptsWaiting += 1
    try {
      if (!(await this.#awaitStoppedPrompt(live))) throw new SessionError('conflict', 'the agent has not yet finished stopping the previous turn; try again in a moment')
      await this.#ensureLive(id)
      return await this.#startTurn(id, live, { text, display, origin, attachments, actionSummary, userId })
    } finally {
      live.promptsWaiting -= 1
    }
  }

  async submit(id: string, text: string, attachments: PromptAttachments = NO_ATTACHMENTS, deliver: PromptDelivery = 'now', origin?: UserOrigin, actionSummary?: ActionSummary, clientMessageId?: string): Promise<Submission> {
    const { live, session } = this.#find(id)
    if (deliver === 'now' && this.#canSteer(live, session)) return { kind: 'steered', delivered: this.#steer(id, live, session, text, attachments, clientMessageId) }
    const behindQueue = session.unsent.length > 0 && session.queuePaused !== true
    const busy = live.status === 'running' || live.status === 'needs-permission' || live.promptsWaiting > 0 || behindQueue
    if (!busy) return { kind: 'started', turn: await this.prompt(id, text, text, origin, attachments, actionSummary, clientMessageId) }
    const { images, files, mentions } = this.#promptBlocks(text, session.cwd, attachments)
    const message: UnsentMessage = {
      id: randomUUID(),
      text,
      images,
      ...(files.length > 0 ? { files } : {}),
      ...(mentions.length > 0 ? { mentions } : {}),
      ...(origin === undefined ? {} : { origin }),
      ...(actionSummary === undefined ? {} : { actionSummary }),
      at: this.#iso(),
    }
    this.#update(id, { unsent: [...session.unsent, message] })
    await this.#store.flush()
    void this.#drainNext(id)
    return { kind: 'queued', message }
  }

  #canSteer(live: Live, session: Session): boolean {
    const { adapter, prompt } = live
    return adapter !== null && supportsSteering(adapter.capabilities) && session.agentSessionId !== undefined && prompt !== null && !prompt.stopped && this.#turnOpen(live)
  }

  #steer(id: string, live: Live, session: Session, text: string, attachments: PromptAttachments, clientMessageId?: string): Promise<void> {
    const { adapter, prompt } = live
    const agentSessionId = session.agentSessionId
    if (adapter === null || prompt === null || agentSessionId === undefined) throw new SessionError('conflict', 'session has no running turn')
    const { blocks, images, files, mentions } = this.#promptBlocks(text, session.cwd, attachments)
    const userId = clientMessageId ?? randomUUID()
    this.#append(id, [
      ...live.mapper.interject(),
      { kind: 'user', id: userId, text, images, ...(files.length > 0 ? { files } : {}), ...(mentions.length > 0 ? { mentions } : {}) },
    ])
    const delivered = this.#takeCheckpoint(id, userId, session.cwd, prompt)
      .then(() => this.#deliverSteered(id, live, adapter, prompt, { agentSessionId, blocks, text, attachments, userId }))
      .catch((error: unknown) => {
        this.#append(id, [{ kind: 'error', source: 'app', message: `Your message did not reach the agent: ${messageOf(error)}. It said: ${text}` }])
      })
    this.#steers.add(delivered)
    void delivered.finally(() => this.#steers.delete(delivered))
    return delivered
  }

  async #deliverSteered(id: string, live: Live, adapter: Adapter, prompt: Prompt, sent: { agentSessionId: string; blocks: ContentBlock[]; text: string; attachments: PromptAttachments; userId: string }): Promise<void> {
    if (prompt.stopped) throw new SessionError('conflict', 'the turn was stopped first')
    const params = { sessionId: sent.agentSessionId, prompt: sent.blocks, _meta: { steering: { idleBehavior: 'promptRequired' } } }
    const { outcome } = SteerOutcome.parse(await this.#call(() => adapter.agent.request(STEERING_METHOD, params)))
    if (outcome !== 'promptRequired') return
    await prompt.settled
    if (this.#isClosing() || !startable(live) || live.promptsWaiting > 0) throw new SessionError('conflict', 'the turn had already ended and another one started')
    live.promptsWaiting += 1
    try {
      await this.#startTurn(id, live, { text: sent.text, display: sent.text, attachments: sent.attachments, sentAs: sent.userId })
    } finally {
      live.promptsWaiting -= 1
    }
  }

  recordUi(id: string, surfaces: readonly { readonly surfaceId: string; readonly messages: readonly UiMessage[]; readonly placement?: UiPlacement }[]): void {
    const { live } = this.#find(id)
    this.#append(id, [...live.mapper.interject(), ...surfaces.map(({ surfaceId, messages, placement }): EventDraft => ({ kind: 'ui', surfaceId, messages: [...messages], ...(placement === undefined ? {} : { placement }) }))])
  }

  queuedCount(id: string): number {
    return this.#store.get(id)?.unsent.length ?? 0
  }

  async editQueued(id: string, messageId: string, text: string): Promise<UnsentMessage> {
    const { session } = this.#find(id)
    const message = session.unsent.find((m) => m.id === messageId)
    if (message === undefined) throw new SessionError('not-found', QUEUED_GONE)
    if (text.trim() === '' && message.images.length === 0 && (message.files ?? []).length === 0) throw new SessionError('bad-request', 'a queued message needs text, an image or a file; remove it instead')
    const edited: UnsentMessage = { ...message, text }
    this.#update(id, { unsent: session.unsent.map((m) => (m.id === messageId ? edited : m)) })
    await this.#store.flush()
    return edited
  }

  async removeQueued(id: string, messageId: string): Promise<void> {
    const { session } = this.#find(id)
    if (!session.unsent.some((m) => m.id === messageId)) throw new SessionError('not-found', QUEUED_GONE)
    const remaining = session.unsent.filter((m) => m.id !== messageId)
    this.#update(id, { unsent: remaining, ...(remaining.length === 0 ? { queuePaused: false } : {}) })
    await this.#store.flush()
  }

  async resumeQueue(id: string): Promise<void> {
    const { session } = this.#find(id)
    if (session.unsent.length === 0) throw new SessionError('not-found', 'no message is waiting in the queue')
    this.#update(id, { queuePaused: false })
    await this.#store.flush()
    void this.#drainNext(id)
  }

  resumeQueued(): void {
    for (const { id, unsent } of this.#store.list()) if (unsent.length > 0) void this.#drainNext(id)
  }

  #isClosing(): boolean {
    return this.#shutdown !== 'open'
  }

  #queuePaused(id: string): boolean {
    return this.#store.get(id)?.queuePaused === true
  }

  #queueChanged(id: string): void {
    for (const listener of this.#queueListeners) listener(id)
  }

  async #drainNext(id: string): Promise<void> {
    const live = this.#live.get(id)
    if (live === undefined || live.draining || this.#isClosing()) return
    live.draining = true
    try {
      while (!this.#isClosing()) {
        const head = this.#store.get(id)?.unsent[0]
        if (head === undefined || this.#queuePaused(id) || !startable(live)) break
        try {
          if (await this.#startQueued(id, live, head.id)) return
        } catch (error) {
          this.#dropQueued(id, head, error)
        }
      }
    } finally {
      live.draining = false
    }
    if (this.queuedCount(id) === 0) this.#queueChanged(id)
  }

  async #startQueued(id: string, live: Live, headId: string): Promise<boolean> {
    live.promptsWaiting += 1
    try {
      while (!(await this.#awaitStoppedPrompt(live))) {
        if (this.#isClosing() || !this.#store.get(id)?.unsent.some((m) => m.id === headId)) return false
      }
      await this.#ensureLive(id)
      const message = this.#store.get(id)?.unsent.find((m) => m.id === headId)
      if (message === undefined || this.#isClosing() || this.#queuePaused(id) || !startable(live)) return false
      const attachments: PromptAttachments = { images: message.images.map(({ id: imageId }) => imageId), files: (message.files ?? []).map(({ id: fileId, name }) => ({ id: fileId, name })), mentions: message.mentions ?? [] }
      await this.#startTurn(id, live, { text: message.text, display: message.text, origin: message.origin, actionSummary: message.actionSummary, attachments, queuedId: message.id })
      return true
    } finally {
      live.promptsWaiting -= 1
    }
  }

  #dropQueued(id: string, message: UnsentMessage, error: unknown): void {
    const session = this.#store.get(id)
    if (session === undefined) return
    this.#update(id, { unsent: session.unsent.filter((m) => m.id !== message.id) })
    this.#append(id, [{ kind: 'error', source: 'app', message: `A queued message was not sent: ${messageOf(error)}. It said: ${message.text}` }])
  }

  async promptIfIdle(id: string, text: string, commsId?: string): Promise<TurnOffer> {
    if (this.#isRestarting()) return { kind: 'deferred' }
    const { live } = this.#find(id)
    await this.#ensureLive(id)
    if (commsId !== undefined) {
      const prior = this.commsWrite(id, commsId)
      if (prior.kind === 'written') return { kind: 'in-transcript', at: prior.at }
      if (prior.kind === 'failed') throw prior.error
    }
    if (!(await this.#awaitStoppedPrompt(live)) || this.#isRestarting()) return { kind: 'deferred' }
    const startable = live.adapter !== null && (live.status === 'idle' || live.status === 'failed')
    if (!startable || live.promptsWaiting > 0) return { kind: 'deferred' }
    return { kind: 'started', turn: await this.#startTurn(id, live, { text, display: text, attachments: NO_ATTACHMENTS, commsId }) }
  }

  #promptBlocks(text: string, cwd: string, { images: imageIds, files: promptFiles, mentions: mentionPaths }: PromptAttachments): PromptContent {
    const blocks: ContentBlock[] = text === '' ? [] : [{ type: 'text', text }]
    const images: ImageAttachment[] = []
    for (const imageId of imageIds) {
      const stored = this.#attachments?.get(imageId)
      const image = ImageAttachment.safeParse(stored?.attachment)
      if (!stored || !image.success) throw new SessionError('bad-request', `no stored image ${imageId}`)
      images.push(image.data)
      blocks.push({ type: 'image', mimeType: image.data.mimeType, data: stored.data.toString('base64') })
    }
    const files: FileAttachment[] = []
    for (const { id, name } of promptFiles) {
      const stored = this.#attachments?.get(id)
      const path = this.#attachments?.pathOf(id)
      const file = FileAttachment.safeParse({ ...stored?.attachment, name: safeFileName(name) })
      if (path === undefined || !file.success) throw new SessionError('bad-request', `no stored file ${id}`)
      files.push(file.data)
      blocks.push({ type: 'resource_link', uri: pathToFileURL(path).href, name: file.data.name, mimeType: file.data.mimeType, size: file.data.bytes })
    }
    const resolved = resolveMentions(cwd, mentionPaths)
    for (const { relative, path } of resolved) blocks.push({ type: 'resource_link', uri: pathToFileURL(path).href, name: relative })
    return { blocks, images, files, mentions: resolved.map(({ relative }) => relative) }
  }

  async #startTurn(id: string, live: Live, { text, display, origin, actionSummary, attachments, commsId, queuedId, sentAs, userId: requestedUserId }: TurnRequest): Promise<Turn> {
    const { session } = this.#find(id)
    const adapter = live.adapter
    if (adapter === null || session.agentSessionId === undefined) throw new SessionError('conflict', 'session has no live agent')
    const replay = session.branch?.replayPending === true ? replayPreamble(this.#store.events(id)) : ''
    const { blocks, images, files, mentions } = this.#promptBlocks(replay + text, session.cwd, attachments)
    this.#transition(live, 'prompt')
    live.runningSince = this.#iso()
    const { prompt, answered } = this.#openPrompt()
    live.prompt = prompt
    const retitle = !session.titleLocked && !session.started && titleFromPrompt(text) !== ''
    this.#update(id, {
      started: true,
      ...(retitle ? { title: titleFromPrompt(text) } : {}),
      ...(session.branch?.replayPending === true ? { branch: { ...session.branch, replayPending: false } } : {}),
      ...(queuedId === undefined ? {} : { unsent: session.unsent.filter((m) => m.id !== queuedId) }),
    })
    const userId = requestedUserId ?? randomUUID()
    const opening: EventDraft[] = [
      ...(sentAs === undefined ? [{ kind: 'user' as const, id: userId, text: display, images, ...(files.length > 0 ? { files } : {}), ...(mentions.length > 0 ? { mentions } : {}), ...(origin ? { origin } : {}), ...(actionSummary ? { actionSummary } : {}), ...(commsId ? { commsId } : {}) }] : []),
      { kind: 'status', status: { state: 'running' } },
    ]
    const written = commsId === undefined ? null : this.#writeCommsEventDurably(id, commsId, opening)
    if (written === null) this.#append(id, opening)
    const snapshot = origin === undefined && commsId === undefined && sentAs === undefined ? this.#takeCheckpoint(id, userId, session.cwd, prompt) : null
    const agentSessionId = session.agentSessionId
    const send = () => adapter.agent.request(methods.agent.session.prompt, { sessionId: agentSessionId, prompt: blocks })
    const sendUnlessStopped = (): ReturnType<typeof send> | Promise<{ stopReason: StopReason }> => (prompt.stopped ? Promise.resolve({ stopReason: 'cancelled' }) : send())
    const ready = written !== null && snapshot !== null ? Promise.all([written, snapshot]) : (written ?? snapshot)
    const done = (ready === null ? send() : ready.then(snapshot === null ? send : sendUnlessStopped))
      .then(
        (response): TurnResult => this.#finishTurn(id, live, prompt, response.stopReason),
        async (error: unknown): Promise<TurnResult> => {
          const failure = await this.#explainFailure(adapter, error)
          return this.#failTurn(id, live, prompt, failure.message, failure.source)
        },
      )
      .finally(async () => {
        if (prompt.closesAgentSession) await this.#closeAgentSession(live, adapter, agentSessionId)
        if (live.prompt === prompt) live.prompt = null
        answered()
        void this.#drainNext(id)
      })
    this.#turns.add(done)
    void done.finally(() => this.#turns.delete(done))
    await written
    return { done }
  }

  async #takeCheckpoint(id: string, userId: string, cwd: string, prompt: Prompt): Promise<void> {
    const checkpoints = this.#checkpoints
    if (checkpoints === undefined) return
    const taking = checkpoints.snapshot(id, cwd).catch((error: unknown): SnapshotResult => ({ ok: false, why: messageOf(error) }))
    let timer: NodeJS.Timeout | undefined
    const tooSlow = new Promise<SnapshotResult>((resolve) => {
      timer = setTimeout(resolve, this.#snapshotWaitMs, { ok: false, why: 'the folder took too long to snapshot before the turn started' })
    })
    const result = await Promise.race([taking, tooSlow]).finally(() => {
      clearTimeout(timer)
    })
    if (prompt.stopped || this.#store.get(id) === undefined || (!result.ok && result.refused === true)) return
    this.#append(id, [{ kind: 'checkpoint', userId, snapshot: result.ok ? result.snapshot : null, ...(result.ok ? {} : { why: result.why }) }])
  }

  async branch(id: string, request: BranchRequest): Promise<{ session: SessionView; draft?: string; sent: boolean }> {
    const { session: source, live } = this.#find(id)
    if (live.status === 'running' || live.status === 'needs-permission') throw new SessionError('conflict', 'stop the turn first')
    if (source.parent !== undefined) throw new SessionError('conflict', 'this is a sub-session another agent started; branch its parent session instead')
    const events = this.#store.events(id)
    const plan = planBranch(events, request.userId)
    if (plan === undefined) throw new SessionError('not-found', `no message ${request.userId} in this session`)
    if (plan.user.origin !== undefined || plan.user.commsId !== undefined) throw new SessionError('bad-request', 'only a message you sent can be edited or rewound to')
    const sends = request.action !== 'rewind'
    const text = request.action === 'edit' ? (request.text ?? '') : plan.user.text
    const attachments = attachmentsOf(plan.user)
    if (sends) this.#promptBlocks(text, source.cwd, attachments)
    const snapshot = request.files === 'restore' ? this.#snapshotOf(events, plan.user.id) : undefined
    const entry = this.#agents.get(source.agent)
    if (!entry || !this.#agents.isInstalled(source.agent)) throw new SessionError('agent-unavailable', `${source.agent} is not installed`)
    const adapter = await this.#adapter(source.agent, source.codexContextWindow)
    const newId = SessionId.parse(randomUUID())
    const mcpServers = this.#mcpServers(adapter, { id: newId, agent: source.agent })
    let context: BranchContext = plan.turns === 0 ? 'fresh' : 'replayed'
    let carried = plan.before
    let notice: string | undefined
    let agentSessionId: string | undefined
    let reportedOptions: Reported = NOTHING_REPORTED
    const { native } = plan
    if (native !== null && !native.fromReplayedContext && FORKS_AT_MESSAGE.has(source.agent) && supportsFork(adapter.capabilities) && source.agentSessionId !== undefined) {
      try {
        await this.#ensureLive(id)
        const forked = await this.#forkAt(adapter, source, mcpServers, native.forkMessageId)
        agentSessionId = forked.sessionId
        reportedOptions = forked.reported
        context = 'forked'
        carried = native.carried
        if (native.dropped > 0) notice = `${String(native.dropped)} earlier message${native.dropped === 1 ? '' : 's'} the agent never answered ${native.dropped === 1 ? 'is' : 'are'} not carried over.`
      } catch (error) {
        notice = `The agent could not cut its memory at this point (${messageOf(error)}), so the earlier messages are sent to it as text instead.`
      }
    }
    if (agentSessionId === undefined) {
      const created = await this.#call(() => adapter.agent.request(methods.agent.session.new, { cwd: source.cwd, mcpServers, ...this.#attachmentDirectories(adapter) }))
      agentSessionId = created.sessionId
      reportedOptions = reported(created)
    }
    let undoSnapshot: string | undefined
    if (snapshot !== undefined) {
      try {
        const restored = await this.#checkpoints?.restore(newId, source.cwd, snapshot)
        if (restored?.undo.ok === true) undoSnapshot = restored.undo.snapshot
      } catch (error) {
        await adapter.agent.request(methods.agent.session.close, { sessionId: agentSessionId }).catch(() => undefined)
        throw new SessionError('conflict', `could not restore the files: ${messageOf(error)}`)
      }
    }
    const now = this.#iso()
    const keepsTitle = plan.turns > 0
    const branch = { from: source.id, beforeUserId: plan.user.id, context, replayPending: context === 'replayed', filesRestored: snapshot !== undefined, ...(undoSnapshot === undefined ? {} : { undoSnapshot }) }
    const session: Session = {
      id: newId,
      agent: source.agent,
      agentSessionId,
      owner: source.owner,
      cwd: source.cwd,
      extraDirs: source.extraDirs,
      appMode: source.appMode,
      ...(source.agentMode ? { agentMode: source.agentMode } : {}),
      ...(source.codexContextWindow === undefined ? {} : { codexContextWindow: source.codexContextWindow }),
      config: { ...source.config },
      configOptions: view(reportedOptions),
      title: keepsTitle ? source.title : 'New session',
      titleLocked: keepsTitle,
      started: context === 'forked',
      unsent: [],
      gone: false,
      unseen: false,
      archivedAt: null,
      branch,
      createdAt: now,
      updatedAt: now,
    }
    this.#store.save(session)
    const branchEvent: EventDraft = { kind: 'branch', from: source.id, fromTitle: source.title, beforeUserId: plan.user.id, context, filesRestored: snapshot !== undefined, ...(notice === undefined ? {} : { notice }) }
    const seeded = carriedCopy(carried, openToolEnds(carried))
    this.#store.seed(newId, [...seeded, TranscriptEvent.parse({ ...branchEvent, seq: seeded.length + 1, ts: now })])
    const fresh = this.#freshLive(newId)
    fresh.reported = reportedOptions
    this.#live.set(newId, fresh)
    this.#attach(newId, fresh, adapter, agentSessionId)
    await this.#restoreSettings(newId, fresh, adapter, session, agentSessionId)
    this.#transition(fresh, 'open')
    if (!sends) return { session: this.#view(session), draft: plan.user.text, sent: false }
    await this.prompt(newId, text, text, undefined, attachments)
    return { session: this.get(newId) ?? this.#view(session), sent: true }
  }

  #snapshotOf(events: readonly TranscriptEvent[], userId: string): string {
    if (this.#checkpoints === undefined) throw new SessionError('bad-request', 'this server keeps no file snapshots')
    const found = checkpointOf(events, userId)
    if (found === undefined) throw new SessionError('bad-request', importedBefore(events, userId) ? WHY_BEFORE_IMPORT : 'no file snapshot was taken at this message')
    if (found.snapshot === null) throw new SessionError('bad-request', `no file snapshot at this message: ${found.why ?? 'it could not be taken'}`)
    return found.snapshot
  }

  async #forkAt(adapter: Adapter, source: Session, mcpServers: McpServer[], messageId: string): Promise<{ sessionId: string; reported: Reported }> {
    const params = { sessionId: source.agentSessionId, cwd: source.cwd, mcpServers, ...this.#attachmentDirectories(adapter), _meta: { jetbrains: { air: { fork: { version: 1, messageId } } } } }
    const response = ForkResponse.parse(await this.#call(() => adapter.agent.request('session/fork', params)))
    return { sessionId: response.sessionId, reported: reported({ configOptions: response.configOptions ?? null, modes: response.modes ?? null }) }
  }

  async branchPreview(id: string, userId: string): Promise<BranchPreviewResponse> {
    const { session, live } = this.#find(id)
    const events = this.#store.events(id)
    const plan = planBranch(events, userId)
    if (plan === undefined) throw new SessionError('not-found', `no message ${userId} in this session`)
    const capabilities = live.adapter?.capabilities ?? this.#agents.get(session.agent)?.capabilities
    const { native } = plan
    const context: BranchContext = plan.turns === 0 ? 'fresh' : native !== null && !native.fromReplayedContext && FORKS_AT_MESSAGE.has(session.agent) && supportsFork(capabilities) ? 'forked' : 'replayed'
    const found = checkpointOf(events, userId)
    if (this.#checkpoints === undefined) return { context, files: { state: 'unavailable', why: 'this server keeps no file snapshots' } }
    if (found === undefined) return { context, files: { state: 'unavailable', why: importedBefore(events, userId) ? WHY_BEFORE_IMPORT : 'no file snapshot was taken at this message' } }
    if (found.snapshot === null) return { context, files: { state: 'unavailable', why: found.why ?? 'the snapshot could not be taken' } }
    return { context, files: await this.#checkpoints.preview(session.cwd, found.snapshot) }
  }

  async undoBranchFiles(id: string): Promise<void> {
    const { session, live } = this.#find(id)
    const { branch } = session
    if (branch?.undoSnapshot === undefined || this.#checkpoints === undefined) throw new SessionError('bad-request', 'this session has no file restore to undo')
    if (live.status === 'running' || live.status === 'needs-permission') throw new SessionError('conflict', 'stop the turn first')
    const events = this.#store.events(id)
    const marker = events.findLastIndex((event) => event.kind === 'branch')
    if (events.slice(marker + 1).some((event) => event.kind === 'user')) throw new SessionError('conflict', 'the session has moved on since the files were restored')
    try {
      await this.#checkpoints.restore(id, session.cwd, branch.undoSnapshot)
    } catch (error) {
      throw new SessionError('conflict', `could not undo the file restore: ${messageOf(error)}`)
    }
    this.#update(id, { branch: { from: branch.from, beforeUserId: branch.beforeUserId, context: branch.context, replayPending: branch.replayPending, filesRestored: branch.filesRestored } })
  }

  #openPrompt(): { prompt: Prompt; answered: () => void } {
    let answered = (): void => undefined
    const settled = new Promise<void>((resolve) => {
      answered = resolve
    })
    return { prompt: { stopped: false, closesAgentSession: false, settled }, answered }
  }

  async #closeAgentSession(live: Live, adapter: Adapter, agentSessionId: string): Promise<void> {
    const closed = await adapter.agent.request(methods.agent.session.close, { sessionId: agentSessionId }).then(
      () => true,
      () => false,
    )
    if (!closed || live.adapter !== adapter) return
    live.detach?.()
    live.detach = null
    live.adapter = null
    if (live.status === 'idle') this.#transition(live, 'close')
  }

  async #awaitStoppedPrompt(live: Live): Promise<boolean> {
    const { prompt } = live
    if (prompt === null || !prompt.stopped) return true
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(resolve, STOPPED_PROMPT_GRACE_MS, 'late')
    })
    const outcome = await Promise.race([prompt.settled, late]).finally(() => {
      clearTimeout(timer)
    })
    return outcome !== 'late'
  }

  commsWrite(id: string, commsId: string): CommsWrite {
    const tracked = this.#commsWrites.get(commsId)
    if (tracked) return tracked
    const event = this.#store.events(id).find((e) => e.kind === 'user' && e.commsId === commsId)
    return event ? { kind: 'written', at: event.ts } : { kind: 'none' }
  }

  async #writeCommsEventDurably(id: string, commsId: string, events: readonly EventDraft[]): Promise<void> {
    this.#commsWrites.set(commsId, { kind: 'pending' })
    try {
      await this.#store.appendDurably(id, events, this.#iso())
    } catch (cause) {
      const error = new TranscriptWriteError(cause)
      this.#commsWrites.set(commsId, { kind: 'failed', error })
      throw error
    }
    this.#commsWrites.delete(commsId)
    this.#beforeCommsPrompt?.(id, commsId)
  }

  onSessionRemoved(listener: (id: string) => void): () => void {
    this.#removedListeners.add(listener)
    return () => {
      this.#removedListeners.delete(listener)
    }
  }

  async delete(id: string): Promise<void> {
    const { live } = this.#find(id)
    if (live.status === 'running' || live.status === 'needs-permission') throw new SessionError('conflict', 'stop the session before deleting it')
    const own = this.#attachmentsOf(id)
    live.detach?.()
    if (live.settling !== null) clearTimeout(live.settling)
    this.#live.delete(id)
    this.#store.delete(id)
    this.#waiting.delete(id)
    void this.#checkpoints?.forget(id)
    await this.#store.flush()
    const shared = this.#referencedAttachments()
    this.#attachments?.remove([...own].filter((image) => !shared.has(image)))
    for (const listener of this.#removedListeners) listener(id)
  }

  async cleanupCheckpoints(): Promise<CleanupReport | undefined> {
    const cleanup = this.#checkpoints?.cleanup?.bind(this.#checkpoints)
    if (cleanup === undefined || this.#turnsOpen()) return undefined
    const sessions = this.#store.list()
    const { snapshots, sessions: kept } = retainedSnapshots(sessions.map((session) => ({ session, events: this.#store.events(session.id) })), this.#clock())
    return cleanup({ snapshots, sessions: kept, folders: sessions.map((session) => session.cwd), yieldIf: () => this.#turnsOpen() })
  }

  #turnsOpen(): boolean {
    return [...this.#live.values()].some((live) => this.#turnOpen(live))
  }

  sweepAttachments(graceMs = UNREFERENCED_IMAGE_GRACE_MS): number {
    return this.#attachments?.sweepOlderThan(this.#referencedAttachments(), this.#clock() - graceMs) ?? 0
  }

  #attachmentsOf(id: string): Set<string> {
    const found = new Set<string>()
    for (const event of this.#store.events(id)) if (event.kind === 'user') for (const attachment of [...event.images, ...(event.files ?? [])]) found.add(attachment.id)
    for (const message of this.#store.get(id)?.unsent ?? []) for (const attachment of [...message.images, ...(message.files ?? [])]) found.add(attachment.id)
    return found
  }

  #referencedAttachments(): Set<string> {
    return new Set(this.#store.list().flatMap((session) => [...this.#attachmentsOf(session.id)]))
  }

  endDelegation(id: string): void {
    const delegation = this.#store.get(id)?.delegation
    if (delegation && delegation.endedAt === undefined) this.#update(id, { delegation: { ...delegation, endedAt: this.#iso() } })
  }

  async sideTurn(id: string, options: SideTurnOptions): Promise<SideTurn> {
    this.#assertNotRestarting()
    this.#sideTurns++
    try {
      const live = await this.#ensureLive(id)
      const { session } = this.#find(id)
      const { adapter } = live
      if (adapter === null) throw new SessionError('conflict', 'session has no live agent')
      const turn = await this.#call(() => startSideTurn(adapter, session, options, this.#clock))
      const finished = () => { this.#sideTurns-- }
      void turn.done.then(finished, finished)
      return turn
    } catch (error) {
      this.#sideTurns--
      throw error
    }
  }

  async cancel(id: string): Promise<void> {
    const { live, session } = this.#find(id)
    const { prompt } = live
    if ((live.status !== 'running' && live.status !== 'needs-permission') || prompt === null || prompt.stopped) return
    prompt.stopped = true
    prompt.closesAgentSession = KEEPS_COMMANDS_AFTER_CANCEL.has(session.agent) && live.mapper.runsCommand()
    if (session.unsent.length > 0) this.#update(id, { queuePaused: true })
    for (const listener of this.#stopListeners) listener(id)
    this.#closeTurn(id, live, 'cancelled')
    if (live.adapter && session.agentSessionId) {
      await live.adapter.agent.notify(methods.agent.session.cancel, { sessionId: session.agentSessionId })
    }
  }

  answerPermission(id: string, requestId: string, kind: PermissionOptionKind): void {
    const { live } = this.#find(id)
    const pending = live.pending.get(requestId)
    if (!pending) throw new SessionError('not-found', `no pending permission request ${requestId}`)
    const option = pending.options.find((o) => o.kind === kind)
    if (!option) throw new SessionError('bad-request', `request ${requestId} offers no ${kind} option`)
    this.#resolvePermission(id, live, requestId, pending, { outcome: { outcome: 'selected', optionId: option.optionId } })
  }

  async setConfig(id: string, configId: string, choice: ConfigChoice): Promise<ConfigOption[]> {
    const live = await this.#ensureLive(id)
    const { session } = this.#find(id)
    if (live.adapter === null || session.agentSessionId === undefined) throw new SessionError('conflict', 'session has no live agent')
    const option = view(live.reported).find((o) => o.id === configId)
    if (option === undefined) throw new SessionError('bad-request', `the agent has no setting ${configId}`)
    if (!offers(option, choice)) throw new SessionError('bad-request', `${option.name} does not offer ${String(choice)}`)
    const options = await this.#applyOption(id, live, live.adapter, session.agentSessionId, option, choice)
    this.#confirm(id, options, [configId], true)
    const confirmed = options.find((o) => o.id === configId)
    if (confirmed) await this.#defaults?.remember(session.agent, defaultKey(confirmed), confirmed.currentValue)
    return options
  }

  async load(id: string): Promise<void> {
    this.#find(id)
    await this.#ensureLive(id)
  }

  setWaiting(id: string, reason: string | undefined): void {
    this.#remember(id, reason, this.#waiting.get(id)?.page)
  }

  setWaitingAt(id: string, page: string | undefined): void {
    this.#remember(id, this.#waiting.get(id)?.reason, page === undefined ? undefined : PluginPageHash.parse(page))
  }

  #remember(id: string, reason: string | undefined, page: PluginPageHash | undefined): void {
    if (reason === undefined && page === undefined) this.#waiting.delete(id)
    else this.#waiting.set(id, { reason, page })
  }

  markSeen(id: string): void {
    const { session } = this.#find(id)
    if (session.unseen) this.#update(id, { unseen: false })
  }

  rename(id: string, title: string): void {
    this.#find(id)
    this.#update(id, { title, titleLocked: true })
    this.#append(id, [{ kind: 'title', text: title }])
  }

  tryPrepareRestart(): boolean {
    if (this.#isClosing() || this.#turns.size > 0 || this.#steers.size > 0 || this.#sideTurns > 0 || this.#importing.size > 0) return false
    for (const live of this.#live.values()) {
      if (live.promptsWaiting > 0 || live.opening !== null || live.draining || live.settling !== null || this.#turnOpen(live)) return false
    }
    this.#shutdown = 'restarting'
    return true
  }

  #isRestarting(): boolean {
    return this.#shutdown === 'restarting'
  }

  #assertNotRestarting(): void {
    if (this.#isRestarting()) throw new SessionError('conflict', 'Mishu is restarting')
  }

  async close(): Promise<void> {
    if (this.#shutdown === 'open') this.#shutdown = 'closing'
    for (const live of this.#live.values()) {
      for (const pending of live.pending.values()) pending.resolve(CANCELLED)
      live.pending.clear()
      if (live.settling !== null) clearTimeout(live.settling)
    }
    const adapters = await Promise.allSettled([...this.#adapters.values()])
    await Promise.all(adapters.flatMap((a) => (a.status === 'fulfilled' ? [a.value.close()] : [])))
    await Promise.all(this.#turns)
    await Promise.all(this.#steers)
    await this.#defaults?.flush()
    await this.#store.flush()
  }

  #freshLive(id: string): Live {
    return {
      id,
      status: 'closed',
      runningSince: null,
      adapter: null,
      mapper: new UpdateMapper(this.#clock, this.#imageIntake()),
      reported: NOTHING_REPORTED,
      pending: new Map(),
      prompt: null,
      detach: null,
      opening: null,
      promptsWaiting: 0,
      draining: false,
      settling: null,
    }
  }

  #imageIntake(): ImageIntake | undefined {
    const store = this.#attachments
    if (store === undefined) return undefined
    return {
      store(mimeType, base64) {
        if (!ImageMime.safeParse(mimeType).success) return undefined
        try {
          const stored = ImageAttachment.safeParse(store.put(Buffer.from(base64, 'base64'), mimeType))
          return stored.success ? stored.data : undefined
        } catch (error) {
          if (error instanceof AttachmentError) return undefined
          throw error
        }
      },
    }
  }

  #find(id: string): { session: Session; live: Live } {
    const session = this.#store.get(id)
    const live = this.#live.get(id)
    if (!session || !live) throw new SessionError('not-found', `no session ${id}`)
    return { session, live }
  }

  #view(session: Session): SessionView {
    const live = this.#live.get(session.id)
    const status = live?.status ?? 'closed'
    const busy = status === 'running' || status === 'needs-permission'
    const { reason: waitingFor, page: waitingAt } = this.#waiting.get(session.id) ?? { reason: undefined, page: undefined }
    return {
      ...session,
      status,
      ...(busy && live?.runningSince ? { runningSince: live.runningSince } : {}),
      ...(waitingFor === undefined ? {} : { waitingFor }),
      ...(waitingFor === undefined || waitingAt === undefined ? {} : { waitingAt }),
      ...(supportsSteering(live?.adapter?.capabilities) ? { steerable: true } : {}),
    }
  }

  #iso(): string {
    return new Date(this.#clock()).toISOString()
  }

  #transition(live: Live, input: LiveInput): void {
    const before = live.status
    try {
      live.status = nextStatus(live.status, input)
    } catch (error) {
      throw new SessionError('conflict', messageOf(error))
    }
    if (live.status !== before) for (const listener of this.#statusListeners) listener(live.id, live.status)
  }

  #attachmentDirectories(adapter: Adapter): { additionalDirectories?: string[] } {
    const store = this.#attachments
    return store !== undefined && supportsAdditionalDirectories(adapter.capabilities) ? { additionalDirectories: [store.directory] } : {}
  }

  #mcpServers(adapter: Adapter, session: McpSessionInfo): McpServer[] {
    const caps = adapter.capabilities.mcpCapabilities
    return (this.#mcp?.forSession(session) ?? []).filter((server) => {
      if (!('type' in server)) return true
      return server.type === 'http' ? caps?.http === true : caps?.sse === true
    })
  }

  #update(id: string, patch: Partial<Session>): void {
    const session = this.#store.get(id)
    if (session) this.#store.save({ ...session, ...patch, updatedAt: this.#iso() })
  }

  #append(id: string, drafts: readonly EventDraft[]): void {
    this.#store.append(id, drafts, this.#iso())
  }

  async #call<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      if (error instanceof RequestError) throw new SessionError('agent-unavailable', error.message)
      throw error
    }
  }

  #adapter(kind: AgentId, contextWindow?: Session['codexContextWindow']): Promise<Adapter> {
    if (contextWindow !== undefined && kind !== 'codex') throw new SessionError('bad-request', 'Context window overrides require Codex')
    const key = contextWindow === undefined ? kind : `${kind}:${String(contextWindow)}`
    const existing = this.#adapters.get(key)
    if (existing) return existing
    const entry = this.#agents.get(kind)
    if (!entry) return Promise.reject(new SessionError('not-found', `unknown agent ${kind}`))
    const env = this.#agents.childEnv(entry)
    if (contextWindow !== undefined) {
      let overrides: Record<string, unknown>
      try {
        overrides = z.record(z.string(), z.unknown()).parse(JSON.parse(env['CODEX_CONFIG'] || '{}'))
      } catch {
        throw new SessionError('agent-unavailable', 'CODEX_CONFIG must contain a JSON object to set the context window')
      }
      env['CODEX_CONFIG'] = JSON.stringify({ ...overrides, model_context_window: contextWindow })
    }
    // Codex initializes a shared SQLite store on first launch.
    const starting = kind === 'codex' ? this.#lastCodexStart.then(() => Adapter.start(entry, env)) : Adapter.start(entry, env)
    if (kind === 'codex') this.#lastCodexStart = starting.then(() => undefined, () => undefined)
    const started = starting.then(async (adapter) => {
      await this.#agents.recordCapabilities(kind, adapter.capabilities)
      void adapter.closed.then(() => {
        this.#adapters.delete(key)
        this.#adapterLost(adapter)
      })
      return adapter
    })
    this.#adapters.set(key, started)
    started.catch(() => this.#adapters.delete(key))
    return started
  }

  #attach(id: string, live: Live, adapter: Adapter, agentSessionId: string): void {
    live.adapter = adapter
    live.detach?.()
    live.detach = adapter.register(agentSessionId, this.#sink(id, live))
  }

  #sink(id: string, live: Live): SessionSink {
    return {
      onUpdate: (update) => {
        this.#onUpdate(id, live, update)
      },
      onPermission: (request, signal) => this.#onPermission(id, live, request, signal),
    }
  }

  #onUpdate(id: string, live: Live, update: SessionUpdate): void {
    const session = this.#store.get(id)
    if (!session) return
    if (live.prompt?.stopped === true && !SURVIVES_STOP.has(update.sessionUpdate)) return
    if (update.sessionUpdate === 'config_option_update') {
      this.#saveReportedOptions(id, live, withOptions(live.reported, fromAgent(update.configOptions)))
      return
    }
    if (update.sessionUpdate === 'current_mode_update') {
      this.#saveReportedOptions(id, live, withMode(live.reported, update.currentModeId))
      return
    }
    const drafts = live.mapper.map(update).filter((draft) => !(draft.kind === 'title' && session.titleLocked))
    for (const draft of drafts) {
      if (draft.kind === 'title') this.#update(id, { title: draft.text })
      if (draft.kind === 'usage') {
        const cost = draft.cost ?? session.usage?.cost
        this.#update(id, { usage: { used: draft.used, size: draft.size, ...(cost === undefined ? {} : { cost }), at: this.#iso() } })
      }
    }
    this.#append(id, drafts)
    if (!this.#turnOpen(live)) this.#settleLateText(id, live)
  }

  #turnOpen(live: Live): boolean {
    return live.status === 'running' || live.status === 'needs-permission'
  }

  #settleLateText(id: string, live: Live): void {
    if (live.settling !== null) clearTimeout(live.settling)
    live.settling = setTimeout(() => {
      live.settling = null
      if (this.#turnOpen(live) || !this.#live.has(id)) return
      this.#append(id, live.mapper.settleMessages())
    }, LATE_TEXT_QUIET_MS)
    live.settling.unref()
  }

  #onPermission(id: string, live: Live, request: RequestPermissionRequest, signal: AbortSignal): Promise<RequestPermissionResponse> {
    if ((live.status !== 'running' && live.status !== 'needs-permission') || live.prompt?.stopped === true) return Promise.resolve(CANCELLED)
    const requestId = randomUUID()
    return new Promise((resolve) => {
      live.pending.set(requestId, { options: request.options, resolve })
      signal.addEventListener('abort', () => {
        const pending = live.pending.get(requestId)
        if (pending) this.#resolvePermission(id, live, requestId, pending, CANCELLED)
      })
      this.#append(id, [
        {
          kind: 'permission.request',
          requestId,
          title: request.toolCall.title ?? 'Permission needed',
          options: request.options.map(({ optionId, name, kind }) => ({ optionId, name, kind })),
          toolCallId: request.toolCall.toolCallId,
        },
      ])
      if (live.status === 'running') this.#transition(live, 'permission-requested')
    })
  }

  #resolvePermission(id: string, live: Live, requestId: string, pending: PendingPermission, response: RequestPermissionResponse): void {
    live.pending.delete(requestId)
    const { outcome } = response
    const chosen = outcome.outcome === 'selected' ? pending.options.find((o) => o.optionId === outcome.optionId) : undefined
    this.#append(id, [
      { kind: 'permission.resolved', requestId, outcome: chosen ? { outcome: 'selected', kind: chosen.kind } : { outcome: 'cancelled' } },
    ])
    if (live.pending.size === 0 && live.status === 'needs-permission') this.#transition(live, 'permission-answered')
    pending.resolve(response)
  }

  #settlePermissions(id: string, live: Live): void {
    for (const [requestId, pending] of live.pending) this.#resolvePermission(id, live, requestId, pending, CANCELLED)
  }

  #closeTurn(id: string, live: Live, stopReason: StopReason): void {
    this.#settlePermissions(id, live)
    const closing = live.mapper.finishTurn(stopReason)
    this.#transition(live, 'done')
    this.#append(id, closing)
    this.#update(id, { finishedAt: this.#iso(), unseen: true })
  }

  #finishTurn(id: string, live: Live, prompt: Prompt, stopReason: StopReason): TurnResult {
    if (prompt.stopped) return STOPPED
    if (live.status !== 'running' && live.status !== 'needs-permission') return { kind: 'stopped', stopReason }
    this.#closeTurn(id, live, stopReason)
    return { kind: 'stopped', stopReason }
  }

  async #explainFailure(adapter: Adapter, error: unknown): Promise<{ message: string; source: 'prompt' | 'agent' }> {
    const exit = await adapter.lostReason()
    if (exit !== undefined) return { message: exit, source: 'agent' }
    return { message: messageOf(error), source: 'prompt' }
  }

  #failTurn(id: string, live: Live, prompt: Prompt, message: string, source: 'prompt' | 'agent'): TurnResult {
    if (prompt.stopped) return STOPPED
    if (live.status !== 'running' && live.status !== 'needs-permission') return { kind: 'failed', message }
    this.#settlePermissions(id, live)
    const closing = live.mapper.failTurn(message, source)
    this.#transition(live, 'fail')
    this.#append(id, closing)
    this.#update(id, { finishedAt: this.#iso(), unseen: true })
    return { kind: 'failed', message }
  }

  #adapterLost(adapter: Adapter): void {
    for (const live of this.#live.values()) {
      if (live.adapter !== adapter) continue
      live.adapter = null
      live.detach?.()
      live.detach = null
      if (live.status === 'idle') this.#transition(live, 'close')
    }
  }

  #ensureLive(id: string): Promise<Live> {
    const { live } = this.#find(id)
    if (live.opening === null && live.adapter !== null) return Promise.resolve(live)
    live.opening ??= this.#open(id, live).finally(() => {
      live.opening = null
    })
    return live.opening.then(() => live)
  }

  async #open(id: string, live: Live): Promise<void> {
    const { session } = this.#find(id)
    const { agentSessionId: knownId } = session
    if (knownId === undefined || session.gone) throw new SessionError('conflict', 'the agent no longer has this session')
    const adapter = await this.#adapter(session.agent, session.codexContextWindow)
    const mcpServers = this.#mcpServers(adapter, { id: session.id, agent: session.agent, ...(session.parent ? { parent: session.parent } : {}) })
    const agentSessionId = session.started ? await this.#load(id, live, adapter, session, knownId, mcpServers) : await this.#renew(id, live, adapter, session, mcpServers)
    await this.#restoreSettings(id, live, adapter, session, agentSessionId)
    this.#transition(live, 'open')
  }

  async #renew(id: string, live: Live, adapter: Adapter, session: Session, mcpServers: McpServer[]): Promise<string> {
    const created = await this.#call(() => adapter.agent.request(methods.agent.session.new, { cwd: session.cwd, mcpServers, ...this.#attachmentDirectories(adapter) }))
    this.#update(id, { agentSessionId: created.sessionId })
    this.#saveReportedOptions(id, live, reported(created))
    this.#attach(id, live, adapter, created.sessionId)
    return created.sessionId
  }

  async #load(id: string, live: Live, adapter: Adapter, session: Session, agentSessionId: string, mcpServers: McpServer[]): Promise<string> {
    if (adapter.capabilities.loadSession !== true) throw new SessionError('agent-unavailable', `${session.agent} cannot load sessions`)
    const events = this.#store.events(id)
    live.mapper.startReplay(knownHistory(events))
    this.#attach(id, live, adapter, agentSessionId)
    try {
      this.#saveReportedOptions(id, live, reported(await adapter.agent.request(methods.agent.session.load, { sessionId: agentSessionId, cwd: session.cwd, mcpServers, ...this.#attachmentDirectories(adapter) })))
    } catch (error) {
      live.adapter = null
      live.detach?.()
      live.detach = null
      const message = messageOf(error)
      if (error instanceof RequestError) this.#update(id, { gone: true })
      this.#append(id, [{ kind: 'error', message: `could not load the session: ${message}`, source: 'agent' }])
      throw new SessionError('agent-unavailable', message)
    }
    this.#append(id, live.mapper.endReplay())
    return agentSessionId
  }

  // The agent resets its settings on load (Codex does), so the ones the user confirmed are sent again.
  async #restoreSettings(id: string, live: Live, adapter: Adapter, session: Session, agentSessionId: string): Promise<void> {
    const wants = new Map<string, ConfigChoice[]>(Object.entries(session.config).map(([configId, choice]) => [configId, [choice]]))
    const modeOption = optionOfCategory(view(live.reported), 'mode')
    if (session.agentMode !== undefined && modeOption !== undefined) wants.set(modeOption.id, [session.agentMode])
    const settled = await settle(view(live.reported), wants, (o) => o.id, this.#applyAndConfirm(id, live, adapter, agentSessionId))
    const problems = settled.failures.map(({ option, value, error }) => `${describe(option.id, value)}: ${messageOf(error)}`)
    for (const { key, value, reason } of unmet(settled.options, wants, (o) => o.id, settled.failures)) {
      problems.push(`${describe(key, value)}: ${reason === 'no-such-option' ? 'the agent has no such setting' : 'the agent does not offer that value'}`)
    }
    if (session.agentMode !== undefined && modeOption === undefined) {
      const modeId = session.agentMode
      await adapter.agent.request(methods.agent.session.setMode, { sessionId: agentSessionId, modeId }).catch((error: unknown) => {
        problems.push(`the mode ${modeId}: ${messageOf(error)}`)
      })
    }
    this.#append(id, problems.map((problem) => ({ kind: 'error', message: `could not restore ${problem}`, source: 'agent' })))
  }

  async #applyDefaultsQuietly(id: string, live: Live, adapter: Adapter, agentSessionId: string, agent: AgentId, model: string | undefined): Promise<void> {
    const defaults = this.#defaults
    const wants: Wants = new Map(
      view(live.reported).flatMap((option): [string, ConfigChoice[]][] => {
        const key = defaultKey(option)
        const candidates = [...(option.category === 'model' && model !== undefined ? [model] : []), ...(defaults?.candidates(agent, key) ?? [])]
        return candidates.length === 0 ? [] : [[key, candidates]]
      }),
    )
    const settled = await settle(view(live.reported), wants, defaultKey, this.#applyAndConfirm(id, live, adapter, agentSessionId))
    const chosen = optionOfCategory(settled.options, 'model')
    if (model !== undefined && chosen?.currentValue === model) await defaults?.remember(agent, defaultKey(chosen), model)
  }

  #applyAndConfirm(id: string, live: Live, adapter: Adapter, agentSessionId: string): (option: ConfigOption, choice: ConfigChoice) => Promise<ConfigOption[]> {
    return async (option, choice) => {
      const options = await this.#applyOption(id, live, adapter, agentSessionId, option, choice)
      this.#confirm(id, options, [option.id], false)
      return options
    }
  }

  async #chooseMode(id: string, live: Live, adapter: Adapter, agentSessionId: string, modeId: string): Promise<void> {
    const option = optionOfCategory(view(live.reported), 'mode')
    if (option === undefined) {
      await this.#call(() => adapter.agent.request(methods.agent.session.setMode, { sessionId: agentSessionId, modeId }))
      return
    }
    await this.#applyOption(id, live, adapter, agentSessionId, option, modeId)
  }

  async #applyOption(id: string, live: Live, adapter: Adapter, agentSessionId: string, option: ConfigOption, choice: ConfigChoice): Promise<ConfigOption[]> {
    if (option.source === 'session-mode' && typeof choice === 'string') {
      await this.#call(() => adapter.agent.request(methods.agent.session.setMode, { sessionId: agentSessionId, modeId: choice }))
      this.#saveReportedOptions(id, live, withMode(live.reported, choice))
    } else {
      const response = await this.#call(() =>
        adapter.agent.request(
          methods.agent.session.setConfigOption,
          typeof choice === 'boolean' ? { sessionId: agentSessionId, configId: option.id, type: 'boolean', value: choice } : { sessionId: agentSessionId, configId: option.id, value: choice },
        ),
      )
      this.#saveReportedOptions(id, live, withOptions(live.reported, fromAgent(response.configOptions)))
    }
    return view(live.reported)
  }

  #saveReportedOptions(id: string, live: Live, next: Reported): void {
    live.reported = next
    const session = this.#store.get(id)
    const options = view(next)
    if (session && JSON.stringify(session.configOptions) !== JSON.stringify(options)) this.#store.save({ ...session, configOptions: options })
  }

  #confirm(id: string, options: readonly ConfigOption[], touched: readonly string[], refreshOtherSavedOptions: boolean): void {
    const session = this.#store.get(id)
    if (!session) return
    const config = { ...session.config }
    let agentMode = session.agentMode
    for (const option of options) {
      if (touched.includes(option.id) && option.type === 'select' && option.category === 'mode' && !(option.id in config)) agentMode = option.currentValue
      else if (touched.includes(option.id) || (refreshOtherSavedOptions && option.id in config)) config[option.id] = option.currentValue
    }
    this.#update(id, { config, ...(agentMode === undefined ? {} : { agentMode }) })
  }
}

function startable(live: Live): boolean {
  return live.status === 'idle' || live.status === 'failed' || live.status === 'closed'
}

function describe(configId: string, choice: ConfigChoice): string {
  return configId === 'mode' ? `the mode ${String(choice)}` : `the ${configId} setting ${String(choice)}`
}
