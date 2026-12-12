import { AgentInfo, Branch, FileAttachment, ImageAttachment, Session, SessionId, StoredAttachment, TranscriptEvent } from '@mishu/protocol'
import { Epoch, MARK_CLOSE, MARK_OPEN, MAX_HITS_PER_GROUP, formatActionMessage, formatCursor, parseCursor } from '@mishu/protocol'
import type { AgentId, AskAgentRequest, BranchPreviewResponse, BranchRequest, BranchResponse, CommsMessage, ConfigChoice, ConfigOption, CreateSessionRequest, ImportSessionRequest, ImportSessionResponse, LiveStatus, PermissionAnswerRequest, PromptDelivery, SearchGroup, SearchHit, SelectOption, SessionView, SlotEntryView, SlotName, TeamNode, UnsentMessage } from '@mishu/protocol'
import { attachmentUrl } from './attachment-url.ts'
import { reportSessionEnded } from '../state/session-guard.ts'
import { ApiRequestError } from './client.ts'
import type { Api, EventStreamHandlers } from './client.ts'
import { NO_ATTACHMENTS } from '../attachments/prompt.ts'
import { NO_SNAPSHOT } from '../sessions/branches.ts'
import { MOCK_DELEGATIONS, MOCK_MESSAGES, seedScenario } from './mock-scenario.ts'
import { createMockComposer, MOCK_COMMANDS } from './mock-composer.ts'
import { createMockFolders } from './mock-folders.ts'
import { listImportableSamples, sampleOf, seededImports, tooOldSentence } from './mock-import.ts'
import { createMockPlugins } from './mock-plugins.ts'
import type { MockPluginsOptions } from './mock-plugins.ts'
import { createMockSkillReview } from './mock-skill-review.ts'
import { createMockLayout } from './mock-layout.ts'
import { createMockTerminals } from './mock-terminal.ts'
import { createMockWriting } from './mock-writing.ts'
import type { HistoryStep, NewEvent, ScriptControls, SessionSeed } from './mock-scenario.ts'

export interface MockSession {
  readonly base: Session
  branch: Branch | undefined
  readonly events: TranscriptEvent[]
  readonly subscribers: Set<EventStreamHandlers>
  failed: boolean
  unseen: boolean
  running: boolean
  runningSince: string | undefined
  title: string
  options: ConfigOption[]
  config: Record<string, ConfigChoice>
  pending: Set<string>
  queued: UnsentMessage[]
  paused: boolean
  firstSubscribe: (() => void) | null
}

export interface MockClock {
  now: () => number
  later: (ms: number, task: () => void) => void
}

const isModelOption = (option: ConfigOption): option is SelectOption => option.type === 'select' && option.category === 'model'

const MOCK_EPOCH = Epoch.parse('00000000')

function deliver(handlers: EventStreamHandlers, event: TranscriptEvent): void {
  handlers.onEvent(event)
  handlers.onCursor(formatCursor({ epoch: MOCK_EPOCH, seq: event.seq }))
}

function replayFrom(events: readonly TranscriptEvent[], after: string | undefined, handlers: EventStreamHandlers): void {
  const cursor = after === undefined ? null : parseCursor(after)
  const resumable = cursor !== null && cursor.epoch === MOCK_EPOCH && cursor.seq <= (events.at(-1)?.seq ?? 0)
  if (after !== undefined && !resumable) handlers.onReset()
  const seen = resumable ? cursor.seq : -1
  for (const event of events) if (event.seq > seen) deliver(handlers, event)
  handlers.onSynced()
}

const MINUTE_MS = 60 * 1000
const WORDS_PER_CHUNK = 3
const CHUNK_MS = 70
const WHY_BEFORE_IMPORT = 'This message is from before the session was imported. Mishu did not watch the files then, so only the conversation can be rewound.'
const NOT_STEERABLE: ReadonlySet<AgentId> = new Set(['opencode', 'pi'])
const QUEUED_GONE = 'that message is no longer queued: it was already sent or removed'

const AGENTS: AgentInfo[] = (['claude', 'codex', 'opencode', 'dsh', 'pi'] as const).map((id) =>
  AgentInfo.parse({
    id,
    command: id,
    args: [],
    envDropPatterns: [],
    strictMode: { via: 'session-mode', modeId: 'default' },
    installed: id !== 'dsh',
    ...(id === 'claude' ? { capabilities: { sessionCapabilities: { fork: {} }, promptCapabilities: { image: true } } } : {}),
  }),
)

const SLOT_TABLE: Partial<Record<SlotName, SlotEntryView[]>> = {
  'panel.tab': [
    { plugin: 'agent-comms', id: 'tasks', order: 10, payload: { label: 'Tasks' } },
    { plugin: 'agent-comms', id: 'messages', order: 11, payload: { label: 'Messages' } },
  ],
  'sessions.children': [{ plugin: 'agent-comms', id: 'children', order: 0, payload: { opens: 'agent-comms/tasks' } }],
  'settings.section': [
    { plugin: 'skill-review', id: 'self-improvement', order: 20, payload: { title: 'Self-improvement', page: { id: 'skills', label: 'Skills', icon: 'book-open' } } },
  ],
}

export const realClock: MockClock = {
  now: () => Date.now(),
  later: (ms, task) => void setTimeout(task, ms),
}

export interface MockAuthOptions {
  readonly required?: boolean
  readonly expireAfterMs?: number
}

const announcedCommands = (at: number): HistoryStep[] => [{ event: { kind: 'commands', commands: [...MOCK_COMMANDS] }, at }]

export function createMockApi(clock: MockClock = realClock, plugins: MockPluginsOptions = {}, auth: MockAuthOptions = {}): Api {
  if (auth.expireAfterMs !== undefined) clock.later(auth.expireAfterMs, reportSessionEnded)
  const sessions = new Map<string, MockSession>()
  const attachments = new Map<string, { stored: StoredAttachment; url: string }>()
  const startedDelegations = new Map<string, { via: 'assign'; prompt: string }>()
  const sentMessages: CommsMessage[] = []
  const importedIds = seededImports()
  let nextId = 1

  const iso = (ms: number) => new Date(ms).toISOString()

  function push(m: MockSession, event: NewEvent, atMs: number = clock.now()): void {
    const parsed = TranscriptEvent.parse({ ...event, seq: m.events.length, ts: iso(atMs) })
    m.events.push(parsed)
    track(m, parsed)
    for (const handlers of m.subscribers) deliver(handlers, parsed)
  }

  function track(m: MockSession, event: TranscriptEvent): void {
    if (event.kind === 'status') {
      m.running = event.status.state === 'running'
      m.runningSince = m.running ? (m.runningSince ?? event.ts) : undefined
      if (!m.running) m.unseen = m.unseen || m.subscribers.size === 0
      if (!m.running && m.queued.length > 0 && !m.paused) clock.later(0, () => { startQueued(m) })
    } else if (event.kind === 'user') m.failed = false
    else if (event.kind === 'permission.request') m.pending.add(event.requestId)
    else if (event.kind === 'permission.resolved') m.pending.delete(event.requestId)
    else if (event.kind === 'title') m.title = event.text
    else if (event.kind === 'error') m.failed = true
  }

  function stream(m: MockSession, messageId: string, text: string, done: () => void): void {
    const words = text.split(/(?<=\s)/)
    let index = 0
    const step = () => {
      if (index >= words.length) {
        push(m, { kind: 'assistant', messageId, text })
        done()
        return
      }
      push(m, { kind: 'assistant.delta', messageId, text: words.slice(index, index + WORDS_PER_CHUNK).join('') })
      index += WORDS_PER_CHUNK
      clock.later(CHUNK_MS, step)
    }
    step()
  }

  function reply(m: MockSession, prompt: string): void {
    const callId = `read-${String(m.events.length)}`
    push(m, { kind: 'status', status: { state: 'running' } })
    push(m, {
      kind: 'tool.start',
      toolCallId: callId,
      title: 'Read',
      toolKind: 'read',
      rawInput: { file_path: 'README.md' },
    })
    clock.later(400, () => {
      push(m, { kind: 'tool.update', toolCallId: callId, status: 'completed', content: [] })
      push(m, { kind: 'tool.end', toolCallId: callId, ok: true, output: '42 lines', fullOutputLength: 8, durationMs: 400 })
      const earlier = m.base.imported === undefined ? undefined : m.events.find((event) => event.kind === 'user')
      const history = earlier?.kind === 'user' ? ` Going by the earlier conversation, which began with "${earlier.text}", I am continuing from there.` : ''
      stream(m, `reply-${String(m.events.length)}`, `You asked: "${prompt}". This is a scripted reply from the mock backend, streamed word by word.${history}`, () => {
        push(m, { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } })
      })
    })
  }

  function fail(m: MockSession): void {
    push(m, { kind: 'status', status: { state: 'running' } })
    push(m, { kind: 'error', message: 'The agent could not finish this turn: scripted failure.', source: 'prompt' })
    push(m, { kind: 'status', status: { state: 'idle', stopReason: 'failed' } })
  }

  const steerable = (m: MockSession): boolean => !NOT_STEERABLE.has(m.base.agent)

  function appendUser(m: MockSession, text: string, images: readonly ImageAttachment[], files: readonly FileAttachment[], mentions: readonly string[], clientMessageId?: string): void {
    push(m, {
      kind: 'user',
      id: clientMessageId ?? `u-${String(m.events.length)}`,
      text,
      images: [...images],
      ...(files.length > 0 ? { files: [...files] } : {}),
      ...(mentions.length > 0 ? { mentions: [...mentions] } : {}),
    })
    if (!m.events.some((event) => event.kind === 'title')) push(m, { kind: 'title', text: text.slice(0, 48) })
  }

  function steer(m: MockSession, text: string, images: readonly ImageAttachment[], files: readonly FileAttachment[], mentions: readonly string[], clientMessageId?: string): void {
    appendUser(m, text, images, files, mentions, clientMessageId)
    stream(m, `steered-${String(m.events.length)}`, `Taking "${text}" into the turn that is already running.`, () => undefined)
  }

  function deliverPrompt(m: MockSession, text: string, images: readonly ImageAttachment[], files: readonly FileAttachment[], mentions: readonly string[], clientMessageId?: string): void {
    appendUser(m, text, images, files, mentions, clientMessageId)
    if (m.running) return
    if (/\bfail\b/i.test(text) || (images.length > 0 && /rejectimages/i.test(text))) fail(m)
    else reply(m, text)
  }

  function startQueued(m: MockSession): void {
    if (m.running || m.pending.size > 0) return
    const head = m.queued.shift()
    if (head !== undefined) deliverPrompt(m, head.text, head.images, head.files ?? [], head.mentions ?? [])
  }

  function liveStatus(m: MockSession): LiveStatus {
    if (m.pending.size > 0) return 'needs-permission'
    if (m.running) return 'running'
    return m.failed ? 'failed' : 'idle'
  }

  function summarize(m: MockSession): SessionView {
    const last = m.events.at(-1)
    return {
      ...m.base,
      title: m.title,
      ...(m.branch === undefined ? {} : { branch: m.branch }),
      config: m.config,
      configOptions: m.options,
      started: m.events.some((event) => event.kind === 'user'),
      updatedAt: last?.ts ?? m.base.updatedAt,
      status: liveStatus(m),
      ...(steerable(m) ? { steerable: true } : {}),
      unsent: m.queued,
      ...(m.paused ? { queuePaused: true } : {}),
      unseen: m.unseen,
      ...(m.runningSince === undefined ? {} : { runningSince: m.runningSince }),
    }
  }

  function newestOptions(agent: AgentId): ConfigOption[] | undefined {
    const newest = [...sessions.values()].map(summarize).filter((view) => view.agent === agent && view.configOptions?.some(isModelOption) === true).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return newest[0]?.configOptions
  }

  const controls = (m: MockSession): ScriptControls => ({
    push: (event) => { push(m, event) },
    stream: (messageId, text, done) => { stream(m, messageId, text, done) },
    later: clock.later,
  })

  function add(seed: SessionSeed): MockSession {
    const m: MockSession = {
      base: seed.session,
      branch: seed.session.branch,
      events: [],
      subscribers: new Set(),
      failed: false,
      unseen: seed.unseen,
      running: false,
      runningSince: undefined,
      title: seed.session.title,
      options: seed.session.configOptions ?? [],
      config: seed.session.config,
      pending: new Set(),
      queued: [],
      paused: false,
      firstSubscribe: seed.live === undefined ? null : () => { seed.live?.(controls(m)) },
    }
    sessions.set(seed.session.id, m)
    for (const step of seed.history) push(m, step.event, step.at)
    m.unseen = seed.unseen
    return m
  }

  const get = (id: string): MockSession => {
    const m = sessions.get(id)
    if (m === undefined) throw new Error(`mock: no session ${id}`)
    return m
  }

  for (const seed of seedScenario(clock.now())) add(seed)

  function marked(text: string, query: string): string | null {
    const at = text.toLowerCase().indexOf(query.toLowerCase())
    if (at < 0) return null
    return `${text.slice(0, at)}${MARK_OPEN}${text.slice(at, at + query.length)}${MARK_CLOSE}${text.slice(at + query.length)}`
  }

  function searchHit(event: TranscriptEvent, query: string): SearchHit | null {
    const found = (kind: SearchHit['kind'], anchor: string, text: string): SearchHit | null => {
      const snippet = marked(text, query)
      return snippet === null ? null : { seq: event.seq, kind, ts: event.ts, anchor, snippet }
    }
    if (event.kind === 'user') return found('user', `user:${event.id}`, event.text)
    if (event.kind === 'assistant') return found('assistant', `assistant:${event.messageId}`, event.text)
    if (event.kind === 'tool.start') return found('tool', `tool:${event.toolCallId}`, event.title)
    return null
  }

  function search(query: string): SearchGroup[] {
    const needle = query.trim()
    if (needle === '') return []
    return [...sessions.values()].flatMap((m) => {
      const hits = m.events.flatMap((event) => searchHit(event, needle) ?? [])
      const titleSnippet = marked(m.title, needle)
      return hits.length === 0 && titleSnippet === null ? [] : [{ sessionId: m.base.id, title: m.title, titleSnippet, hits: hits.slice(0, MAX_HITS_PER_GROUP) }]
    })
  }

  function teams(): TeamNode[] {
    const views = [...sessions.values()].map(summarize)
    const node = (view: SessionView, depth: number): TeamNode => ({
      id: SessionId.parse(view.id),
      agent: view.agent,
      title: view.title,
      status: view.status,
      depth,
      createdAt: view.createdAt,
      ...(startedDelegations.get(view.id) ?? MOCK_DELEGATIONS[view.id]),
      children: views.filter((child) => child.parent === view.id).map((child) => node(child, depth + 1)),
    })
    return views.filter((view) => view.parent === undefined && views.some((child) => child.parent === view.id)).map((root) => node(root, 0))
  }

  function depthOf(id: string): number {
    let depth = 0
    for (let at = sessions.get(id)?.base.parent; at !== undefined; at = sessions.get(at)?.base.parent) depth += 1
    return depth
  }

  function askAgent(id: string, request: AskAgentRequest): Promise<SessionView> {
    const parent = sessions.get(id)
    if (parent === undefined) return Promise.reject(new ApiRequestError(`unknown calling session ${id}`, 404, 'not-found'))
    if (depthOf(id) >= 2) return Promise.reject(new ApiRequestError('refused: this session is at depth 2 and the cap is 2, so it cannot start another session', 409, 'conflict'))
    const childId = SessionId.parse(`s-new-${String(nextId++)}`)
    const title = `Assignment: ${request.prompt.replace(/\s+/g, ' ').slice(0, 48)}`
    const base = Session.parse({ ...newSession(childId, request.agent, request.cwd ?? parent.base.cwd, title, iso(clock.now())), parent: id, titleLocked: true })
    startedDelegations.set(childId, { via: 'assign', prompt: request.prompt })
    const child = add({ session: base, history: announcedCommands(clock.now()), unseen: false })
    push(child, { kind: 'user', id: `u-${String(child.events.length)}`, text: request.prompt, images: [] })
    reply(child, request.prompt)
    clock.later(2000, () => {
      sentMessages.push({ id: `mock-sent-${String(sentMessages.length)}`, from: childId, to: SessionId.parse(id), kind: 'result', text: `You asked: "${request.prompt}".`, state: 'delivered', createdAt: iso(clock.now()), deliveredAt: iso(clock.now()) })
    })
    return Promise.resolve(summarize(child))
  }

  function sendMessage(id: string, to: string, message: string): Promise<CommsMessage> {
    const from = sessions.get(id)
    const target = sessions.get(to)
    if (from === undefined || target === undefined) return Promise.reject(new ApiRequestError(`no session ${from === undefined ? id : to}`, 404, 'not-found'))
    if (from === target) return Promise.reject(new ApiRequestError('a session cannot message itself', 400, 'bad-request'))
    if (from.base.parent !== to && target.base.parent !== id) {
      return Promise.reject(new ApiRequestError(`not allowed: session ${id} may message only its caller and its own children (see list_agents)`, 403, 'forbidden'))
    }
    const busy = target.running || target.pending.size > 0
    const sent: CommsMessage = {
      id: `mock-sent-${String(sentMessages.length)}`,
      from: SessionId.parse(id),
      to: SessionId.parse(to),
      kind: 'message',
      origin: 'user',
      text: message,
      state: busy ? 'queued' : 'delivered',
      createdAt: iso(clock.now()),
      ...(busy ? {} : { deliveredAt: iso(clock.now()) }),
    }
    sentMessages.push(sent)
    if (!busy) {
      push(target, { kind: 'user', id: `u-${String(target.events.length)}`, text: message, images: [] })
      reply(target, message)
    }
    return Promise.resolve(sent)
  }

  const userAt = (m: MockSession, userId: string) => m.events.findIndex((event) => event.kind === 'user' && event.id === userId)

  function refused(m: MockSession): ApiRequestError | null {
    if (m.base.parent !== undefined) return new ApiRequestError('this session was started by another agent; branch its parent session instead', 409, 'conflict')
    if (m.running || m.pending.size > 0) return new ApiRequestError('stop the turn first', 409, 'conflict')
    return null
  }

  function contextAt(m: MockSession, at: number): Branch['context'] {
    if (!m.events.slice(0, at).some((event) => event.kind === 'user')) return 'fresh'
    return m.base.agent === 'claude' ? 'forked' : 'replayed'
  }

  function previewBranch(id: string, userId: string): Promise<BranchPreviewResponse> {
    const m = get(id)
    const at = userAt(m, userId)
    if (at < 0) return Promise.reject(new ApiRequestError(`no message ${userId} in this session`, 404, 'not-found'))
    const snapshot = m.events.some((event) => event.kind === 'checkpoint' && event.userId === userId && event.snapshot !== null)
    const beforeImport = at < m.events.findLastIndex((event) => event.kind === 'imported')
    return Promise.resolve({
      context: contextAt(m, at),
      files: snapshot
        ? { state: 'restorable', changes: { added: ['docs/retry.md'], modified: ['packages/client/src/retry.ts', 'packages/client/test/retry.test.ts'], deleted: [], more: 0 } }
        : { state: 'unavailable', why: beforeImport ? WHY_BEFORE_IMPORT : NO_SNAPSHOT },
    })
  }

  function branchSession(id: string, request: BranchRequest): Promise<BranchResponse> {
    const source = get(id)
    const blocked = refused(source)
    if (blocked !== null) return Promise.reject(blocked)
    const at = userAt(source, request.userId)
    const original = source.events[at]
    if (original?.kind !== 'user') return Promise.reject(new ApiRequestError(`no message ${request.userId} in this session`, 404, 'not-found'))
    const filesRestored = request.files === 'restore' && source.events.some((event) => event.kind === 'checkpoint' && event.userId === request.userId && event.snapshot !== null)
    const branch = Branch.parse({
      from: id,
      beforeUserId: request.userId,
      context: contextAt(source, at),
      replayPending: false,
      filesRestored,
      ...(filesRestored ? { undoSnapshot: `mock-undo-${String(nextId)}` } : {}),
    })
    const childId = SessionId.parse(`s-new-${String(nextId++)}`)
    const base = Session.parse({ ...newSession(childId, source.base.agent, source.base.cwd, `${source.title} (branch)`, iso(clock.now())), codexContextWindow: source.base.codexContextWindow, titleLocked: true })
    const m = add({ session: base, history: [], unseen: false })
    m.options = source.options
    m.config = source.config
    m.branch = branch
    for (const event of source.events.slice(0, at)) push(m, { ...event, carried: true }, Date.parse(event.ts))
    push(m, { kind: 'branch', from: id, fromTitle: source.title, beforeUserId: request.userId, context: branch.context, filesRestored })
    if (request.action === 'rewind') return Promise.resolve({ session: summarize(m), draft: original.text, sent: false })
    deliverPrompt(m, request.action === 'edit' ? (request.text ?? original.text) : original.text, original.images, original.files ?? [], original.mentions ?? [])
    return Promise.resolve({ session: summarize(m), sent: true })
  }

  function undoFiles(id: string): Promise<void> {
    const m = get(id)
    if (m.branch?.undoSnapshot === undefined) return Promise.reject(new ApiRequestError('this session has no file restore to undo', 409, 'conflict'))
    m.branch = Branch.parse({ from: m.branch.from, beforeUserId: m.branch.beforeUserId, context: m.branch.context, replayPending: m.branch.replayPending, filesRestored: true })
    return Promise.resolve()
  }

  function renameSession(id: string, title: string): Promise<void> {
    const m = get(id)
    m.title = title
    push(m, { kind: 'title', text: title })
    return Promise.resolve()
  }

  function messagesOf(id: string): CommsMessage[] {
    return [...scriptedMessagesOf(id), ...sentMessages.filter((m) => m.from === id || m.to === id)]
  }

  function scriptedMessagesOf(id: string): CommsMessage[] {
    return MOCK_MESSAGES.filter((m) => m.from === id || m.to === id).map((m, index) => ({
      id: `mock-message-${String(index)}`,
      from: SessionId.parse(m.from),
      to: SessionId.parse(m.to),
      kind: m.kind,
      text: m.text,
      state: m.state,
      createdAt: iso(clock.now() - m.agoMs),
    }))
  }

  function importSession(request: ImportSessionRequest): Promise<ImportSessionResponse> {
    const key = `${request.agent}:${request.agentSessionId}`
    const known = importedIds.get(key)
    const existing = known === undefined ? undefined : sessions.get(known)
    if (existing !== undefined) return Promise.resolve({ session: summarize(existing), existing: true })
    const sample = sampleOf(request.agent, request.agentSessionId)
    if (sample === undefined || sample.broken === true) return Promise.reject(new ApiRequestError(tooOldSentence(request.agent), 404, 'not-found'))
    const at = clock.now()
    const messages = sample.turns.length
    const lastActivity = request.updatedAt ?? iso(at - sample.agoMs)
    const id = SessionId.parse(`s-new-${String(nextId++)}`)
    const base = Session.parse({
      ...newSession(id, request.agent, request.cwd, request.title ?? sample.title ?? 'Imported session', iso(at)),
      titleLocked: true,
      imported: { at: iso(at), messages },
    })
    const m = add({ session: base, history: announcedCommands(at), unseen: false })
    const began = Date.parse(lastActivity) - sample.turns.length * MINUTE_MS
    sample.turns.forEach((turn, index) => {
      const turnAt = began + index * MINUTE_MS
      push(m, { kind: 'user', id: `u-${String(m.events.length)}`, text: turn.user, images: [], replayed: true }, turnAt)
      push(m, { kind: 'assistant', messageId: `m-${String(m.events.length)}`, text: turn.assistant, replayed: true }, turnAt + MINUTE_MS / 2)
    })
    push(m, { kind: 'imported', agent: request.agent, messages, lastActivity })
    importedIds.set(key, id)
    return Promise.resolve({ session: summarize(m), existing: false })
  }

  return {
    listAgents: () => Promise.resolve(AGENTS),
    installAgent: () => Promise.reject(new Error('The demo server has nothing to install.')),
    listSessions: () => Promise.resolve([...sessions.values()].map(summarize)),
    createSession(request: CreateSessionRequest) {
      const now = iso(clock.now())
      const id = SessionId.parse(`s-new-${String(nextId++)}`)
      const base = Session.parse({ ...newSession(id, request.agent, request.cwd, request.title ?? 'New session', now), codexContextWindow: request.codexContextWindow })
      const m = add({ session: base, history: announcedCommands(clock.now()), unseen: false })
      const { model } = request
      m.options = (newestOptions(request.agent) ?? []).map((o) => (model !== undefined && isModelOption(o) ? { ...o, currentValue: model } : o))
      return Promise.resolve(summarize(m))
    },
    agentModel: (agent) => Promise.resolve(newestOptions(agent)?.find(isModelOption) ?? null),
    listImportable: (agent, cwd) => {
      try {
        return Promise.resolve(listImportableSamples(agent, clock.now(), importedIds, cwd))
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('The sessions could not be listed.'))
      }
    },
    importSession,
    deleteSession(id) {
      const m = get(id)
      if (m.running || m.pending.size > 0) return Promise.reject(new ApiRequestError('stop the session before deleting it', 409, 'conflict'))
      sessions.delete(id)
      return Promise.resolve()
    },
    async uploadAttachment(attachment) {
      const digest = await crypto.subtle.digest('SHA-256', await attachment.arrayBuffer())
      const id = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
      const stored = StoredAttachment.parse({ id, mimeType: attachment.type, bytes: attachment.size })
      attachments.set(id, { stored, url: URL.createObjectURL(attachment) })
      return stored
    },
    attachmentUrl: (id) => attachments.get(id)?.url ?? attachmentUrl(id),
    prompt(id, text, { images = [], files = [], mentions = [] } = NO_ATTACHMENTS, deliver: PromptDelivery = 'now', clientMessageId?: string) {
      const m = get(id)
      const refs = images.flatMap((imageId) => {
        const stored = attachments.get(imageId)?.stored
        return stored === undefined ? [] : [ImageAttachment.parse(stored)]
      })
      const documents = files.flatMap((file) => {
        const stored = attachments.get(file.id)?.stored
        return stored === undefined ? [] : [FileAttachment.parse({ ...stored, name: file.name })]
      })
      if (m.running && m.pending.size === 0 && deliver === 'now' && steerable(m)) {
        steer(m, text, refs, documents, mentions, clientMessageId)
        return Promise.resolve()
      }
      if (m.running || m.pending.size > 0 || (m.queued.length > 0 && !m.paused)) {
        const queued: UnsentMessage = {
          id: `q-${String(nextId++)}`,
          text,
          images: refs,
          ...(documents.length > 0 ? { files: documents } : {}),
          ...(mentions.length > 0 ? { mentions: [...mentions] } : {}),
          at: iso(clock.now()),
        }
        m.queued.push(queued)
        return Promise.resolve()
      }
      deliverPrompt(m, text, refs, documents, mentions, clientMessageId)
      return Promise.resolve()
    },
    a2uiAction(id, action, summary) {
      const m = get(id)
      push(m, { kind: 'user', id: `u-${String(m.events.length)}`, text: formatActionMessage(action), origin: 'a2ui', ...(summary === undefined ? {} : { actionSummary: summary }), images: [] })
      return Promise.resolve({ ok: true })
    },
    editQueued(id, messageId, text) {
      const m = get(id)
      const at = m.queued.findIndex((queued) => queued.id === messageId)
      if (at < 0) return Promise.reject(new ApiRequestError(QUEUED_GONE, 404, 'not-found'))
      m.queued[at] = { ...m.queued[at] as UnsentMessage, text }
      return Promise.resolve()
    },
    removeQueued(id, messageId) {
      const m = get(id)
      if (!m.queued.some((queued) => queued.id === messageId)) return Promise.reject(new ApiRequestError(QUEUED_GONE, 404, 'not-found'))
      m.queued = m.queued.filter((queued) => queued.id !== messageId)
      if (m.queued.length === 0) m.paused = false
      return Promise.resolve()
    },
    resumeQueue(id) {
      const m = get(id)
      if (m.queued.length === 0) return Promise.reject(new ApiRequestError('no message is waiting in the queue', 404, 'not-found'))
      m.paused = false
      if (!m.running) clock.later(0, () => { startQueued(m) })
      return Promise.resolve()
    },
    branch: branchSession,
    branchPreview: previewBranch,
    undoBranchFiles: undoFiles,
    cancel(id) {
      const m = get(id)
      for (const requestId of [...m.pending]) push(m, { kind: 'permission.resolved', requestId, outcome: { outcome: 'cancelled' } })
      if (m.running && m.queued.length > 0) m.paused = true
      if (m.running) push(m, { kind: 'status', status: { state: 'idle', stopReason: 'cancelled' } })
      return Promise.resolve()
    },
    answerPermission(id, answer: PermissionAnswerRequest) {
      const m = get(id)
      push(m, { kind: 'permission.resolved', requestId: answer.requestId, outcome: { outcome: 'selected', kind: answer.kind } })
      const allowed = answer.kind === 'allow_once' || answer.kind === 'allow_always'
      const toolCallId = m.events.findLast((event) => event.kind === 'permission.request' && event.requestId === answer.requestId)
      const callId = toolCallId?.kind === 'permission.request' ? toolCallId.toolCallId : undefined
      if (callId !== undefined) {
        push(m, { kind: 'tool.end', toolCallId: callId, ok: allowed, output: allowed ? 'applied' : 'rejected', fullOutputLength: 7, durationMs: 120 })
      }
      if (allowed) {
        clock.later(250, () => {
          stream(m, `done-${String(m.events.length)}`, 'Applied the edit. The retry test now drains the timers and passes 200 runs in a row.', () => {
            push(m, { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } })
          })
        })
      } else push(m, { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } })
      return Promise.resolve()
    },
    markSeen(id) {
      get(id).unseen = false
      return Promise.resolve()
    },
    setConfig(id, configId, value) {
      const m = get(id)
      const option = m.options.find((o) => o.id === configId)
      if (option === undefined) return Promise.reject(new Error(`the agent has no setting ${configId}`))
      m.options = m.options.map((o) => {
        if (o.id !== configId) return o
        if (o.type === 'select' && typeof value === 'string') return { ...o, currentValue: value }
        if (o.type === 'boolean' && typeof value === 'boolean') return { ...o, currentValue: value }
        return o
      })
      m.config = { ...m.config, [configId]: value }
      return Promise.resolve(m.options)
    },
    slot: (name) => Promise.resolve(SLOT_TABLE[name] ?? []),
    request: (path) => Promise.reject(new ApiRequestError(`The mock backend has no route ${path}.`, 404, 'not-found')),
    upload: (path) => Promise.reject(new ApiRequestError(`The mock backend has no route ${path}.`, 404, 'not-found')),
    commsTeams: () => Promise.resolve(teams()),
    commsMessages: (id) => Promise.resolve(messagesOf(id)),
    askAgent,
    sendCommsMessage: sendMessage,
    renameSession,
    search: (query) => Promise.resolve({ indexing: false, groups: search(query) }),
    ...createMockFolders(),
    ...createMockComposer(),
    pickFolder: () => Promise.resolve({ kind: 'unavailable' }),
    auth: {
      status: () => Promise.resolve({ required: auth.required === true, authenticated: true }),
      logout: () => Promise.resolve(),
    },
    skillReview: createMockSkillReview(() => clock.now()),
    terminals: createMockTerminals(),
    layout: createMockLayout(),
    writing: createMockWriting(),
    plugins: createMockPlugins(plugins),
    openEvents(id, handlers, after) {
      const m = get(id)
      let open = true
      clock.later(0, () => {
        if (!open) return
        replayFrom(m.events, after, handlers)
        m.subscribers.add(handlers)
        const script = m.firstSubscribe
        m.firstSubscribe = null
        script?.()
      })
      return () => {
        open = false
        m.subscribers.delete(handlers)
      }
    },
  }
}

function newSession(id: string, agent: AgentId, cwd: string, title: string, now: string) {
  return {
    id,
    agent,
    owner: 'local',
    cwd,
    extraDirs: [],
    appMode: 'code',
    config: {},
    title,
    titleLocked: false,
    started: false,
    unseen: false,
    unsent: [],
    gone: false,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  }
}
