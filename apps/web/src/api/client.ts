import { AgentCommandsResponse, AgentModelResponse, AgentSkillsResponse, AgentsResponse, ApiError, AskAgentResponse, AuthStatus, BranchPreviewResponse, BranchResponse, CommsMessagesResponse, CommsTeamsResponse, FileListResponse, ProjectDirectory, FolderListing, FolderPickResponse, ImportableResponse, ImportSessionResponse, PromptResponse, SearchResponse, SendCommsMessageResponse, SessionsResponse, SessionView, SetConfigResponse, SlotResponse, StoredAttachment, TranscriptEvent } from '@mishu/protocol'
import { createAppEvents } from './app-events.ts'
import { ATTACHMENTS_PATH, attachmentUrl } from './attachment-url.ts'
import { NO_ATTACHMENTS } from '../attachments/prompt.ts'
import type { PromptAttachments } from '../attachments/prompt.ts'
import { createHttpAuthApi } from './auth.ts'
import type { AuthApi } from './auth.ts'
import { createHttpLayoutApi } from './layout.ts'
import type { LayoutApi } from './layout.ts'
import { createHttpPluginsApi } from './plugins.ts'
import type { PluginsApi } from './plugins.ts'
import { createHttpSkillReviewApi } from './skill-review.ts'
import { createHttpTerminalApi } from './terminal.ts'
import type { TerminalApi } from './terminal.ts'
import { createHttpWritingApi } from './writing.ts'
import type { WritingApi } from './writing.ts'
import { reportSessionEnded, sessionHasEnded } from '../state/session-guard.ts'
import { parseJson } from './transport.ts'
import type { Transport } from './transport.ts'
import { ApiRequestError } from './request-error.ts'
import { realClock, reachServer } from './reach.ts'
import type { ReachClock } from './reach.ts'
import type { SkillReviewApi } from './skill-review.ts'
import type { A2uiAction, ActionSummary, AgentCommand, AgentId, AgentInfo, AskAgentRequest, BranchRequest, CommsMessage, ConfigChoice, ConfigOption, CreateSessionRequest, ImportSessionRequest, PermissionAnswerRequest, PromptDelivery, SelectOption, SlotEntryView, SlotName, TeamNode } from '@mishu/protocol'

export { ApiRequestError }

export interface EventStreamHandlers {
  onEvent(event: TranscriptEvent): void
  onReset(): void
  onSynced(): void
  onCursor(cursor: string): void
  onProblem(message: string): void
}

export type NativeFolderChoice =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'chosen'; readonly path: string }

export interface Api {
  listAgents(): Promise<AgentInfo[]>
  installAgent(id: AgentId): Promise<AgentInfo[]>
  listSessions(): Promise<SessionView[]>
  createSession(request: CreateSessionRequest): Promise<SessionView>
  listImportable(agent: AgentId, cwd?: string): Promise<ImportableResponse>
  importSession(request: ImportSessionRequest): Promise<ImportSessionResponse>
  deleteSession(sessionId: string): Promise<void>
  renameSession(sessionId: string, title: string): Promise<void>
  prompt(sessionId: string, text: string, attachments?: PromptAttachments, deliver?: PromptDelivery, clientMessageId?: string): Promise<void>
  a2uiAction(sessionId: string, action: A2uiAction, summary?: ActionSummary): Promise<PromptResponse>
  editQueued(sessionId: string, messageId: string, text: string): Promise<void>
  removeQueued(sessionId: string, messageId: string): Promise<void>
  resumeQueue(sessionId: string): Promise<void>
  branch(sessionId: string, request: BranchRequest): Promise<BranchResponse>
  branchPreview(sessionId: string, userId: string): Promise<BranchPreviewResponse>
  undoBranchFiles(sessionId: string): Promise<void>
  uploadAttachment(attachment: Blob): Promise<StoredAttachment>
  attachmentUrl(attachmentId: string): string
  listFiles(cwd: string, query: string): Promise<FileListResponse>
  projectDirectory(sessionId: string, path: string): Promise<ProjectDirectory>
  agentCommands(agent: AgentId): Promise<AgentCommand[]>
  codexSkills(cwd?: string): Promise<AgentCommand[]>
  agentModel(agent: AgentId): Promise<SelectOption | null>
  cancel(sessionId: string): Promise<void>
  answerPermission(sessionId: string, answer: PermissionAnswerRequest): Promise<void>
  markSeen(sessionId: string): Promise<void>
  setConfig(sessionId: string, configId: string, value: ConfigChoice): Promise<ConfigOption[]>
  slot(name: SlotName): Promise<SlotEntryView[]>
  request(path: string, method: 'GET' | 'POST', body?: unknown): Promise<unknown>
  upload(path: string, body: Blob): Promise<unknown>
  commsTeams(): Promise<TeamNode[]>
  commsMessages(sessionId: string): Promise<CommsMessage[]>
  askAgent(sessionId: string, request: AskAgentRequest): Promise<SessionView>
  sendCommsMessage(sessionId: string, to: string, message: string): Promise<CommsMessage>
  search(query: string, signal?: AbortSignal): Promise<SearchResponse>
  listFolders(path?: string, showHidden?: boolean): Promise<FolderListing>
  pickFolder(start?: string): Promise<NativeFolderChoice>
  auth: AuthApi
  skillReview: SkillReviewApi
  terminals: TerminalApi
  layout: LayoutApi
  writing: WritingApi
  plugins: PluginsApi
  openEvents(sessionId: string, handlers: EventStreamHandlers, after?: string): () => void
}

const LOGIN_CHECK_PATH = '/api/auth/status'
const JSON_HEADERS = { 'content-type': 'application/json' }

async function read(path: string, method: string, response: Response): Promise<unknown> {
  const text = await response.text()
  if (!response.ok) {
    const failure = ApiError.safeParse(parseJson(text))
    if (failure.success && failure.data.error.code === 'unauthorized' && path !== LOGIN_CHECK_PATH) reportSessionEnded()
    if (failure.success) throw new ApiRequestError(failure.data.error.message, response.status, failure.data.error.code, failure.data.error.dependents)
    throw new ApiRequestError(`${method} ${path} failed with ${String(response.status)}`, response.status, null)
  }
  return text === '' ? null : parseJson(text)
}

const PICK_FOLDER_PATH = '/__mishu/pick-folder'

async function pickNativeFolder(start: string | undefined): Promise<NativeFolderChoice> {
  try {
    const response = await fetch(PICK_FOLDER_PATH, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(start === undefined ? {} : { start }) })
    const picked = response.ok ? FolderPickResponse.safeParse(parseJson(await response.text())) : null
    if (picked?.success !== true) return { kind: 'unavailable' }
    return picked.data.path === null ? { kind: 'cancelled' } : { kind: 'chosen', path: picked.data.path }
  } catch {
    return { kind: 'unavailable' }
  }
}

const sessionPath = (id: string, tail: string) => `/api/sessions/${encodeURIComponent(id)}/${tail}`

async function checkSession(send: Transport): Promise<void> {
  if (sessionHasEnded()) return
  try {
    const status = AuthStatus.safeParse(await send(LOGIN_CHECK_PATH, 'GET'))
    if (status.success && status.data.required && !status.data.authenticated) reportSessionEnded()
  } catch {
    return
  }
}

export function createHttpApi(clock: ReachClock = realClock): Api {
  const reach = (method: string, attempt: () => Promise<Response>, signal?: AbortSignal) => reachServer(attempt, { retry: method === 'GET', signal, clock })
  const send: Transport = async (path, method, body, signal) =>
    read(path, method, await reach(method, () => fetch(path, {
      method,
      ...(signal === undefined ? {} : { signal }),
      ...(body === undefined ? {} : { headers: JSON_HEADERS, body: JSON.stringify(body) }),
    }), signal))
  const events = createAppEvents(['plugins', 'skill-review'], undefined, () => { void checkSession(send) })
  return {
    auth: createHttpAuthApi(send),
    listAgents: async () => AgentsResponse.parse(await send('/api/agents', 'GET')).agents,
    installAgent: async (id) => AgentsResponse.parse(await send(`/api/agents/${encodeURIComponent(id)}/install`, 'POST', {})).agents,
    listSessions: async () => SessionsResponse.parse(await send('/api/sessions', 'GET')).sessions,
    createSession: async (request) => SessionView.parse(await send('/api/sessions', 'POST', request)),
    listImportable: async (agent, cwd) =>
      ImportableResponse.parse(await send(`/api/agents/${encodeURIComponent(agent)}/importable${cwd === undefined ? '' : `?${new URLSearchParams({ cwd }).toString()}`}`, 'GET')),
    importSession: async (request) => ImportSessionResponse.parse(await send('/api/sessions/import', 'POST', request)),
    deleteSession: async (id) => { await send(`/api/sessions/${encodeURIComponent(id)}`, 'DELETE') },
    renameSession: async (id, title) => { await send(sessionPath(id, 'rename'), 'POST', { title }) },
    prompt: async (id, text, { images, files, mentions } = NO_ATTACHMENTS, deliver, clientMessageId) => {
      await send(sessionPath(id, 'prompt'), 'POST', {
        text,
        ...(clientMessageId === undefined ? {} : { clientMessageId }),
        ...(images.length > 0 ? { images } : {}),
        ...(files.length > 0 ? { files } : {}),
        ...(mentions.length > 0 ? { mentions } : {}),
        ...(deliver === 'queue' ? { deliver } : {}),
      })
    },
    a2uiAction: async (id, action, summary) => PromptResponse.parse(await send(`/api/a2ui/sessions/${encodeURIComponent(id)}/actions`, 'POST', summary === undefined ? action : { ...action, summary })),
    editQueued: async (id, messageId, text) => { await send(sessionPath(id, `queue/${encodeURIComponent(messageId)}`), 'POST', { text }) },
    removeQueued: async (id, messageId) => { await send(sessionPath(id, `queue/${encodeURIComponent(messageId)}`), 'DELETE') },
    resumeQueue: async (id) => { await send(sessionPath(id, 'resume-queue'), 'POST') },
    branch: async (id, request) => BranchResponse.parse(await send(sessionPath(id, 'branch'), 'POST', request)),
    branchPreview: async (id, userId) => BranchPreviewResponse.parse(await send(`${sessionPath(id, 'branch-preview')}?${new URLSearchParams({ userId }).toString()}`, 'GET')),
    undoBranchFiles: async (id) => { await send(sessionPath(id, 'branch/undo-files'), 'POST') },
    uploadAttachment: async (attachment) =>
      StoredAttachment.parse(await read(ATTACHMENTS_PATH, 'POST', await reach('POST', () => fetch(ATTACHMENTS_PATH, { method: 'POST', headers: { 'content-type': attachment.type }, body: attachment })))),
    attachmentUrl,
    projectDirectory: async (id, path) => ProjectDirectory.parse(await send(`${sessionPath(id, 'project-files')}?${new URLSearchParams({ path }).toString()}`, 'GET')),
    listFiles: async (cwd, query) => FileListResponse.parse(await send(`/api/files?${new URLSearchParams({ cwd, q: query }).toString()}`, 'GET')),
    agentCommands: async (agent) => AgentCommandsResponse.parse(await send(`/api/agents/${encodeURIComponent(agent)}/commands`, 'GET')).commands,
    codexSkills: async (cwd) =>
      AgentSkillsResponse.parse(await send(`/api/agents/codex/skills${cwd === undefined ? '' : `?${new URLSearchParams({ cwd }).toString()}`}`, 'GET')).skills,
    agentModel: async (agent) => AgentModelResponse.parse(await send(`/api/agents/${encodeURIComponent(agent)}/model`, 'GET')).option,
    cancel: async (id) => { await send(sessionPath(id, 'cancel'), 'POST', {}) },
    answerPermission: async (id, answer) => { await send(sessionPath(id, 'permission'), 'POST', answer) },
    markSeen: async (id) => { await send(sessionPath(id, 'seen'), 'POST', {}) },
    setConfig: async (id, configId, value) => SetConfigResponse.parse(await send(sessionPath(id, 'config'), 'POST', { configId, value })).options,
    slot: async (name) => SlotResponse.parse(await send(`/api/slots/${name}`, 'GET')).entries,
    request: send,
    upload: async (path, body) => read(path, 'POST', await reach('POST', () => fetch(path, { method: 'POST', headers: { 'content-type': body.type }, body }))),
    commsTeams: async () => CommsTeamsResponse.parse(await send('/api/comms/teams', 'GET')).teams,
    commsMessages: async (id) => CommsMessagesResponse.parse(await send(`/api/comms/messages?session=${encodeURIComponent(id)}`, 'GET')).messages,
    askAgent: async (id, request) => AskAgentResponse.parse(await send(`/api/comms/sessions/${encodeURIComponent(id)}/assign`, 'POST', request)).session,
    sendCommsMessage: async (id, to, message) =>
      SendCommsMessageResponse.parse(await send(`/api/comms/sessions/${encodeURIComponent(id)}/messages`, 'POST', { to, message })).message,
    search: async (query, signal) => SearchResponse.parse(await send(`/api/search?q=${encodeURIComponent(query)}`, 'GET', undefined, signal)),
    listFolders: async (path, showHidden = false) =>
      FolderListing.parse(await send(`/api/folders?${new URLSearchParams({ ...(path === undefined ? {} : { path }), ...(showHidden ? { hidden: '1' } : {}) }).toString()}`, 'GET')),
    pickFolder: pickNativeFolder,
    skillReview: createHttpSkillReviewApi(send, events),
    terminals: createHttpTerminalApi(send),
    layout: createHttpLayoutApi(send),
    writing: createHttpWritingApi(send),
    plugins: createHttpPluginsApi(send, events),
    openEvents(id, handlers, after) {
      const source = new EventSource(after === undefined ? sessionPath(id, 'events') : `${sessionPath(id, 'events')}?after=${encodeURIComponent(after)}`)
      source.addEventListener('message', (message: MessageEvent<string>) => {
        const parsed = TranscriptEvent.safeParse(parseJson(message.data))
        if (parsed.success) {
          handlers.onEvent(parsed.data)
          if (message.lastEventId !== '') handlers.onCursor(message.lastEventId)
        }
        else handlers.onProblem('The server sent an event this client does not understand.')
      })
      source.addEventListener('reset', () => { handlers.onReset() })
      source.addEventListener('synced', () => { handlers.onSynced() })
      source.addEventListener('error', () => {
        if (source.readyState === EventSource.CLOSED) {
          handlers.onProblem('The event stream closed.')
          void checkSession(send)
        }
      })
      return () => { source.close() }
    },
  }
}
