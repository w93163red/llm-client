import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { AgentNotManagedError, AgentsService, AttachmentError, AttachmentsService, codexSkills, codexSubagentEvents, SessionError, SessionsService } from '@mishu/acp-runtime'
import { UiService } from '@mishu/a2ui'
import { AgentCommsService } from '@mishu/agent-comms'
import { PaperRunsKey } from '@mishu/paper-pipeline'
import { PluginManager, PluginOpError } from '@mishu/plugin-host'
import type { BuiltinRegistry, PluginHost, PluginOpErrorCode } from '@mishu/plugin-host'
import {
  A2uiActionRequest,
  AddPluginRequest,
  AgentId,
  AskAgentRequest,
  BranchRequest,
  CreateSessionRequest,
  EditQueuedRequest,
  FILE_LIMITS,
  ImportSessionRequest,
  isSlotName,
  messageOf,
  newEpoch,
  PermissionAnswerRequest,
  PluginToggleRequest,
  PromptRequest,
  RenameSessionRequest,
  SafeModeRequest,
  SendCommsMessageRequest,
  SetConfigRequest,
} from '@mishu/protocol'
import { AddSourceRequest, AdoptRequest, AutoUpdateRequest, ResetSourceRequest, RestoreRequest, ReviewSettingsPatch, SkillReviewError, SkillReviewKey } from '@mishu/skill-review'
import { TerminalsService } from '@mishu/terminal'
import { WritingKey } from '@mishu/writing'
import type { AgentCommandsResponse, AgentModelResponse, AgentsResponse, ApiErrorCode, AskAgentResponse, AuthStatus, BranchPreviewResponse, BranchResponse, CommsMessagesResponse, CommsTeamsResponse, Epoch, ImportableResponse, ImportSessionResponse, OkResponse, PluginsFrame, PromptResponse, SearchResponse, SendCommsMessageResponse, SessionsResponse, SetConfigResponse, SlotResponse } from '@mishu/protocol'
import { serveAppEvents } from './app-events.ts'
import { AuthGate, publicOriginsOf } from './auth/index.ts'
import type { AuthOptions } from './auth/index.ts'
import { hostAndOriginProblem } from './auth/gate.ts'
import { BootLog } from './boot-log.ts'
import { bindProblem, isOpenNetwork, terminalAccess } from './bind-policy.ts'
import { builtins } from './builtins.ts'
import { acquireDataDirLock } from './data-dir-lock.ts'
import { FileIndex, registerFileRoutes, requireFolder } from './files.ts'
import { registerFolderRoutes } from './folders.ts'
import { registerProjectFiles } from './project-files.ts'
import { registerLayoutRoutes } from './layout.ts'
import { HttpError, readBytes, readJson, sendError, sendJson } from './http.ts'
import { loopbackRejection } from './loopback.ts'
import { registerPaperRoutes } from './paper.ts'
import { registerPaperViewRoutes } from './paper-views.ts'
import { Router } from './router.ts'
import { SearchIndex } from './search/search-index.ts'
import { SkillReviewTopic } from './skill-review-topic.ts'
import { serveEvents } from './sse.ts'
import { serveStatic } from './static.ts'
import { registerTerminalRoutes } from './terminals.ts'
import { registerWritingRoutes } from './writing.ts'

export interface MishuServerOptions {
  readonly dataDir: string
  readonly host: string
  readonly port: number
  readonly env?: NodeJS.ProcessEnv
  readonly heartbeatMs?: number
  readonly builtins?: BuiltinRegistry
  readonly webDir?: string | undefined
  readonly safeMode?: boolean
  readonly applyTimeoutMs?: number
  readonly shell?: boolean
  readonly startCrashes?: number | undefined
  readonly auth?: AuthOptions
  readonly openNetwork?: boolean
  readonly hostGuard?: HostGuardOptions
  readonly terminals?: boolean
}

export interface HostGuardOptions {
  readonly publicUrls?: readonly string[]
  readonly anyHost?: boolean
}

export class UnsafeBindError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnsafeBindError'
  }
}

export interface MishuServer {
  readonly url: string
  readonly epoch: Epoch
  readonly pluginHost: PluginHost
  readonly pluginManager: PluginManager
  tryPrepareRestart(): boolean
  close(): Promise<void>
}

// Browsers and proxies reuse idle sockets for longer than Node's 5 s default, and a reuse that races the close fails with ECONNRESET.
const KEEP_ALIVE_TIMEOUT_MS = 65_000
const HEADERS_TIMEOUT_MS = KEEP_ALIVE_TIMEOUT_MS + 1000

const OK: OkResponse = { ok: true }

export const SAFE_MODE_HINT = 'If Mishu keeps stopping while it starts, a plugin may be the cause. Start it with --safe-mode or MISHU_SAFE_MODE=1 to run only the core plugins.'

const PLUGIN_ERROR_CODES: Readonly<Record<PluginOpErrorCode, ApiErrorCode>> = {
  'unknown-plugin': 'not-found',
  'illegal-transition': 'conflict',
  essential: 'conflict',
  'has-dependents': 'conflict',
  'safe-mode': 'conflict',
  'config-unreadable': 'conflict',
  'duplicate-name': 'conflict',
  'not-removable': 'conflict',
  'hung-attempt': 'hung-attempt',
  'invalid-folder': 'bad-request',
  disposed: 'internal',
}

function requireLoopback(req: IncomingMessage): void {
  if (loopbackRejection(req) !== null) throw new HttpError('forbidden', 'adding a plugin from a folder is only allowed for requests that come from this machine')
}

function toHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) return error
  if (error instanceof PluginOpError) return new HttpError(PLUGIN_ERROR_CODES[error.code], error.message, error.dependents.length > 0 ? error.dependents : undefined)
  if (error instanceof SessionError || error instanceof SkillReviewError || error instanceof AttachmentError) return new HttpError(error.code, error.message)
  if (error instanceof AgentNotManagedError) return new HttpError(error.known ? 'conflict' : 'not-found', error.message)
  return new HttpError('internal', messageOf(error))
}

export async function createMishuServer(options: MishuServerOptions): Promise<MishuServer> {
  const problem = bindProblem({ host: options.host, hasPassword: options.auth !== undefined, openNetwork: options.openNetwork === true, publicUrls: options.hostGuard?.publicUrls?.length ?? 0 })
  if (problem !== null) throw new UnsafeBindError(problem)
  const lock = await acquireDataDirLock(options.dataDir)
  try {
    const server = await startServer(options)
    return {
      ...server,
      async close() {
        try {
          await server.close()
        } finally {
          lock.release()
        }
      },
    }
  } catch (error) {
    lock.release()
    throw error
  }
}

async function startServer(options: MishuServerOptions): Promise<MishuServer> {
  const env = options.env ?? process.env
  const epoch = newEpoch()
  const bootLog = await BootLog.open(options.dataDir)
  if (bootLog.crashLoop !== undefined && options.safeMode !== true) console.error(SAFE_MODE_HINT)
  const pluginManager = await PluginManager.open({
    dataDir: options.dataDir,
    builtins: options.builtins ?? builtins({ dataDir: options.dataDir, env }),
    ...(options.safeMode === undefined ? {} : { safeMode: options.safeMode }),
    ...(options.applyTimeoutMs === undefined ? {} : { applyTimeoutMs: options.applyTimeoutMs }),
    ...(bootLog.crashLoop === undefined ? {} : { crashLoop: bootLog.crashLoop }),
  })
  const pluginHost = pluginManager.host
  await pluginManager.boot()
  const agents = pluginHost.service(AgentsService)
  const sessions = pluginHost.service(SessionsService)
  const attachments = pluginHost.service(AttachmentsService)
  if (!agents || !sessions) {
    const failed = pluginHost.statuses().map((s) => `${s.name}: ${s.state}${s.state === 'failed' ? ` (${s.error.message})` : ''}`)
    await pluginManager.dispose()
    throw new Error(`the acp-runtime plugin did not start: ${failed.join(', ')}`)
  }

  const pluginsFrame = (): PluginsFrame => {
    const list = pluginManager.list()
    return {
      ...list,
      slotsRevision: pluginManager.host.slots.revision,
      server: {
        id: epoch,
        restart: options.shell === true ? 'shell' : 'manual',
        ...(env['MISHU_MANAGED_REVISION'] === undefined ? {} : { revision: env['MISHU_MANAGED_REVISION'] }),
        ...(list.safeMode && options.startCrashes !== undefined ? { startCrashes: options.startCrashes } : {}),
      },
    }
  }
  const skillReviewTopic = new SkillReviewTopic(pluginManager)
  await skillReviewTopic.poke()

  const gate = options.auth === undefined ? undefined : new AuthGate(options.auth)
  const hostRules = { publicOrigins: publicOriginsOf(options.hostGuard?.publicUrls ?? []), anyHost: options.hostGuard?.anyHost === true }
  const unguardedRefusal = (req: IncomingMessage): string | null => (gate ? null : hostAndOriginProblem(req.headers.host, req.headers.origin, hostRules))
  const openNetwork = isOpenNetwork({ hasPassword: gate !== undefined, openNetwork: options.openNetwork === true, publicUrls: options.hostGuard?.publicUrls?.length ?? 0 })
  const mayOperate = (req: IncomingMessage): boolean => (gate ? gate.isAuthenticated(req) : openNetwork || loopbackRejection(req) === null)
  const requireOperator = (req: IncomingMessage): void => {
    if (!mayOperate(req)) throw new HttpError('forbidden', 'the plugin manager only answers requests that come from this machine or sign in first')
  }
  const terminalRejection = (req: IncomingMessage): string | null => {
    switch (terminalAccess({ host: options.host, hasPassword: gate !== undefined, enabled: options.terminals !== false, openNetwork })) {
      case 'switched-off':
        return 'terminals are switched off (MISHU_TERMINALS=0)'
      case 'signed-in-only':
      case 'open-network':
        return null
      case 'closed-network':
        return 'terminals are off because this server listens beyond loopback without a password'
      case 'loopback-only':
        return loopbackRejection(req)
    }
  }

  const search = SearchIndex.open({ path: join(options.dataDir, 'search.db'), source: sessions })
  const router = new Router()
  const open = new Set<() => void>()

  router.add('GET', '/api/search', ({ url }, res) => {
    const limit = Number(url.searchParams.get('limit') ?? '')
    const body: SearchResponse = search.search(url.searchParams.get('q') ?? '', Number.isInteger(limit) && limit > 0 ? limit : undefined)
    sendJson(res, 200, body)
  })

  router.add('GET', '/api/auth/status', (_ctx, res) => {
    const body: AuthStatus = { required: false, authenticated: true }
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/auth/logout', (_ctx, res) => {
    sendJson(res, 200, OK)
  })

  router.add('GET', '/api/agents', (_ctx, res) => {
    const body: AgentsResponse = { agents: agents.list() }
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/agents/:id/install', ({ params }, res) => {
    const id = AgentId.safeParse(params['id'])
    if (!id.success) throw new HttpError('not-found', `unknown agent ${params['id'] ?? ''}`)
    agents.install(id.data)
    const body: AgentsResponse = { agents: agents.list() }
    sendJson(res, 202, body)
  })
  router.add('GET', '/api/agents/:id/commands', ({ params }, res) => {
    const id = AgentId.safeParse(params['id'])
    if (!id.success) throw new HttpError('not-found', `unknown agent ${params['id'] ?? ''}`)
    const body: AgentCommandsResponse = { commands: sessions.latestCommands(id.data) }
    sendJson(res, 200, body)
  })
  router.add('GET', '/api/agents/codex/skills', async ({ req, url }, res) => {
    if (!mayOperate(req)) throw new HttpError('forbidden', 'skills are only listed for requests that come from this machine or sign in first')
    const cwd = await requireFolder(url.searchParams.get('cwd') ?? env['HOME'] ?? homedir())
    sendJson(res, 200, await codexSkills(agents, cwd))
  })
  router.add('GET', '/api/agents/:id/model', ({ params }, res) => {
    const id = AgentId.safeParse(params['id'])
    if (!id.success) throw new HttpError('not-found', `unknown agent ${params['id'] ?? ''}`)
    const body: AgentModelResponse = { option: sessions.latestModel(id.data) }
    sendJson(res, 200, body)
  })
  router.add('GET', '/api/agents/:id/importable', async ({ url, params }, res) => {
    const id = AgentId.safeParse(params['id'])
    if (!id.success) throw new HttpError('not-found', `unknown agent ${params['id'] ?? ''}`)
    const cwd = url.searchParams.get('cwd')
    if (cwd !== null && !cwd.startsWith('/')) throw new HttpError('bad-request', 'cwd must be an absolute path')
    const body: ImportableResponse = await sessions.listImportable(id.data, cwd === null ? {} : { cwd })
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/sessions/import', async ({ req }, res) => {
    const request = await readJson(req, ImportSessionRequest)
    const { session, existing } = await sessions.importSession(request)
    const body: ImportSessionResponse = { session, existing }
    sendJson(res, existing ? 200 : 201, body)
  })
  router.add('GET', '/api/sessions', (_ctx, res) => {
    const body: SessionsResponse = { sessions: sessions.list() }
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/sessions', async ({ req }, res) => {
    const request = await readJson(req, CreateSessionRequest)
    sendJson(res, 201, await sessions.create(request))
  })
  registerFolderRoutes(router, env['HOME'] ?? homedir(), mayOperate)
  registerLayoutRoutes(router, options.dataDir)
  registerFileRoutes(router, new FileIndex({ env }), mayOperate)
  registerProjectFiles(router, (id) => sessions.get(id)?.cwd, mayOperate)
  const terminalService = pluginHost.service(TerminalsService)
  const terminalRoutes = terminalService
    ? registerTerminalRoutes(router, { terminals: terminalService, sessions, rejection: terminalRejection })
    : undefined
  router.add('POST', '/api/sessions/:id/prompt', async ({ req, params }, res) => {
    const { text, deliver, images, files, mentions, clientMessageId } = await readJson(req, PromptRequest)
    const submission = await sessions.submit(params['id'] ?? '', text, { images, files, mentions }, deliver, undefined, undefined, clientMessageId)
    const body: PromptResponse = submission.kind === 'queued' ? { ok: true, queued: submission.message } : submission.kind === 'steered' ? { ok: true, steered: true } : OK
    sendJson(res, 202, body)
  })
  router.add('POST', '/api/sessions/:id/queue/:messageId', async ({ req, params }, res) => {
    const { text } = await readJson(req, EditQueuedRequest)
    const queued = await sessions.editQueued(params['id'] ?? '', params['messageId'] ?? '', text)
    const body: PromptResponse = { ok: true, queued }
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/sessions/:id/resume-queue', async ({ params }, res) => {
    await sessions.resumeQueue(params['id'] ?? '')
    sendJson(res, 200, OK)
  })
  router.add('DELETE', '/api/sessions/:id/queue/:messageId', async ({ params }, res) => {
    await sessions.removeQueued(params['id'] ?? '', params['messageId'] ?? '')
    sendJson(res, 200, OK)
  })
  router.add('POST', '/api/sessions/:id/branch', async ({ req, params }, res) => {
    const request = await readJson(req, BranchRequest)
    const body: BranchResponse = await sessions.branch(params['id'] ?? '', request)
    sendJson(res, 201, body)
  })
  router.add('GET', '/api/sessions/:id/branch-preview', async ({ url, params }, res) => {
    const userId = url.searchParams.get('userId') ?? ''
    if (userId === '') throw new HttpError('bad-request', 'userId is required')
    const body: BranchPreviewResponse = await sessions.branchPreview(params['id'] ?? '', userId)
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/sessions/:id/branch/undo-files', async ({ params }, res) => {
    await sessions.undoBranchFiles(params['id'] ?? '')
    sendJson(res, 200, OK)
  })
  router.add('DELETE', '/api/sessions/:id', async ({ params }, res) => {
    const id = params['id'] ?? ''
    await sessions.delete(id)
    await terminalService?.killSession(id)
    sendJson(res, 200, OK)
  })
  router.add('POST', '/api/sessions/:id/cancel', async ({ params }, res) => {
    await sessions.cancel(params['id'] ?? '')
    sendJson(res, 200, OK)
  })
  router.add('POST', '/api/sessions/:id/rename', async ({ req, params }, res) => {
    const { title } = await readJson(req, RenameSessionRequest)
    sessions.rename(params['id'] ?? '', title)
    sendJson(res, 200, OK)
  })
  router.add('POST', '/api/sessions/:id/permission', async ({ req, params }, res) => {
    const { requestId, kind } = await readJson(req, PermissionAnswerRequest)
    sessions.answerPermission(params['id'] ?? '', requestId, kind)
    sendJson(res, 200, OK)
  })
  router.add('POST', '/api/sessions/:id/config', async ({ req, params }, res) => {
    const { configId, value } = await readJson(req, SetConfigRequest)
    const body: SetConfigResponse = { ok: true, options: await sessions.setConfig(params['id'] ?? '', configId, value) }
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/sessions/:id/seen', (ctx, res) => {
    sessions.markSeen(ctx.params['id'] ?? '')
    sendJson(res, 200, OK)
  })
  router.add('GET', '/api/sessions/:id/subagents/:toolCallId/events', async ({ req, params }, res) => {
    if (!mayOperate(req)) throw new HttpError('forbidden', 'child transcripts are only available to local or signed-in clients')
    sendJson(res, 200, await codexSubagentEvents(agents, sessions, params['id'] ?? '', params['toolCallId'] ?? ''))
  })
  router.add('GET', '/api/sessions/:id/events', ({ req, url, params }, res) => {
    const id = params['id'] ?? ''
    if (!sessions.get(id)) throw new HttpError('not-found', `no session ${id}`)
    const end = serveEvents(
      req,
      res,
      url,
      {
        attach: (listener) => ({ snapshot: [...sessions.events(id)], detach: sessions.subscribe(id, listener) }),
      },
      { epoch, heartbeatMs: options.heartbeatMs ?? 15_000 },
    )
    open.add(end)
    res.once('close', () => open.delete(end))
  })
  if (attachments) {
    router.add('POST', '/api/attachments', async ({ req }, res) => {
      sendJson(res, 201, attachments.put(await readBytes(req, FILE_LIMITS.uploadCap), req.headers['content-type'] ?? ''))
    })
    router.add('GET', '/api/attachments/:id', ({ params }, res) => {
      const found = attachments.get(params['id'] ?? '')
      if (!found) throw new HttpError('not-found', `no attachment ${params['id'] ?? ''}`)
      res.writeHead(200, {
        'content-type': found.attachment.mimeType,
        'content-disposition': 'inline',
        'content-length': found.data.length,
        'cache-control': 'private, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      })
      res.end(found.data)
    })
  }
  const comms = () => {
    const state = pluginHost.service(AgentCommsService)
    if (!state) throw new HttpError('not-found', 'the agent-comms plugin is not running')
    return state
  }
  router.add('POST', '/api/a2ui/sessions/:id/actions', async ({ req, params }, res) => {
    const ui = pluginHost.service(UiService)
    if (!ui) throw new HttpError('not-found', 'the a2ui plugin is not running')
    const { summary, ...action } = await readJson(req, A2uiActionRequest)
    const submission = await ui.act(params['id'] ?? '', action, summary)
    const body: PromptResponse = submission.kind === 'queued' ? { ok: true, queued: submission.message } : OK
    sendJson(res, 202, body)
  })
  router.add('GET', '/api/comms/messages', ({ url }, res) => {
    const body: CommsMessagesResponse = { messages: comms().messages(url.searchParams.get('session') ?? undefined) }
    sendJson(res, 200, body)
  })
  router.add('GET', '/api/comms/teams', (_ctx, res) => {
    const body: CommsTeamsResponse = { teams: comms().teams() }
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/comms/sessions/:id/assign', async ({ req, params }, res) => {
    const request = await readJson(req, AskAgentRequest)
    const outcome = await comms().askAgent(params['id'] ?? '', request)
    if (!outcome.ok) throw new HttpError(outcome.code, outcome.text)
    const body: AskAgentResponse = { session: outcome.value }
    sendJson(res, 201, body)
  })
  router.add('POST', '/api/comms/sessions/:id/messages', async ({ req, params }, res) => {
    const request = await readJson(req, SendCommsMessageRequest)
    const outcome = await comms().sendFromUser(params['id'] ?? '', request)
    if (!outcome.ok) throw new HttpError(outcome.code, outcome.text)
    const body: SendCommsMessageResponse = { message: outcome.value }
    sendJson(res, 202, body)
  })
  router.add('GET', '/api/slots/:slot', ({ params }, res) => {
    const slot = params['slot'] ?? ''
    if (!isSlotName(slot)) throw new HttpError('not-found', `no slot ${slot}`)
    const body: SlotResponse = {
      slot,
      entries: pluginHost.slots.list(slot).map(({ plugin, id, order, payload }) => ({ plugin, id, order, payload })),
    }
    sendJson(res, 200, body)
  })

  const skillReview = () => {
    const service = pluginHost.service(SkillReviewKey)
    if (!service) throw new HttpError('not-found', 'the skill-review plugin is not running')
    return service
  }
  router.add('GET', '/api/skill-review/settings', (_ctx, res) => {
    sendJson(res, 200, { settings: skillReview().settings() })
  })
  router.add('POST', '/api/skill-review/settings', async ({ req }, res) => {
    const patch = await readJson(req, ReviewSettingsPatch)
    const settings = await skillReview().update(patch)
    await skillReviewTopic.poke()
    sendJson(res, 200, { settings })
  })
  router.add('GET', '/api/skill-review/log', ({ url }, res) => {
    sendJson(res, 200, { entries: skillReview().log(url.searchParams.get('session') ?? undefined) })
  })
  router.add('GET', '/api/skill-review/state', (_ctx, res) => {
    sendJson(res, 200, skillReview().state())
  })
  router.add('GET', '/api/skill-review/skills', async (_ctx, res) => {
    sendJson(res, 200, { skills: await skillReview().skills() })
  })
  router.add('POST', '/api/skill-review/skills/:name', async ({ req, params }, res) => {
    const { autoUpdate } = await readJson(req, AutoUpdateRequest)
    const skill = await skillReview().setAutoUpdate(params['name'] ?? '', autoUpdate)
    await skillReviewTopic.poke()
    sendJson(res, 200, { skill })
  })
  router.add('POST', '/api/skill-review/adopt', async ({ req }, res) => {
    const { path, name } = await readJson(req, AdoptRequest)
    const skill = await skillReview().adopt(path, name)
    await skillReviewTopic.poke()
    sendJson(res, 200, { skill })
  })
  router.add('DELETE', '/api/skill-review/adopted/:name', async ({ params }, res) => {
    await skillReview().release(params['name'] ?? '')
    await skillReviewTopic.poke()
    sendJson(res, 200, { released: params['name'] ?? '' })
  })
  router.add('GET', '/api/skill-review/sources', async (_ctx, res) => {
    sendJson(res, 200, { sources: await skillReview().sources() })
  })
  router.add('POST', '/api/skill-review/sources', async ({ req }, res) => {
    requireOperator(req)
    const source = await skillReview().addSource(await readJson(req, AddSourceRequest))
    await skillReviewTopic.poke()
    sendJson(res, 200, { source })
  })
  router.add('POST', '/api/skill-review/sources/sync', async ({ req }, res) => {
    requireOperator(req)
    const sources = await skillReview().syncSources()
    await skillReviewTopic.poke()
    sendJson(res, 200, { sources })
  })
  router.add('POST', '/api/skill-review/sources/:name/sync', async ({ req, params }, res) => {
    requireOperator(req)
    const source = await skillReview().syncSource(params['name'] ?? '')
    await skillReviewTopic.poke()
    sendJson(res, 200, { source })
  })
  router.add('POST', '/api/skill-review/sources/:name/reset', async ({ req, params }, res) => {
    requireOperator(req)
    await readJson(req, ResetSourceRequest)
    const source = await skillReview().resetSource(params['name'] ?? '')
    await skillReviewTopic.poke()
    sendJson(res, 200, { source })
  })
  router.add('DELETE', '/api/skill-review/sources/:name', async ({ req, params }, res) => {
    requireOperator(req)
    await skillReview().removeSource(params['name'] ?? '')
    await skillReviewTopic.poke()
    sendJson(res, 200, { removed: params['name'] ?? '' })
  })
  router.add('GET', '/api/skill-review/snapshots', async (_ctx, res) => {
    sendJson(res, 200, { snapshots: await skillReview().snapshots() })
  })
  router.add('POST', '/api/skill-review/snapshots/restore', async ({ req }, res) => {
    const { skill, id } = await readJson(req, RestoreRequest)
    const result = await skillReview().restore(skill, id)
    await skillReviewTopic.poke()
    sendJson(res, 200, result)
  })

  registerWritingRoutes(router, () => {
    const service = pluginHost.service(WritingKey)
    if (!service) throw new HttpError('not-found', 'the writing plugin is not running')
    return service
  })

  const paperRuns = () => {
    const service = pluginHost.service(PaperRunsKey)
    if (!service) throw new HttpError('not-found', 'the paper-pipeline plugin is not running')
    return service
  }
  registerPaperRoutes(router, paperRuns)
  registerPaperViewRoutes(router, paperRuns)

  router.add('GET', '/api/events', ({ req }, res) => {
    requireOperator(req)
    const end = serveAppEvents(res, {
      heartbeatMs: options.heartbeatMs ?? 15_000,
      topics: {
        plugins: { snapshot: pluginsFrame, subscribe: (changed) => pluginManager.subscribe(changed) },
        'skill-review': skillReviewTopic,
      },
    })
    open.add(end)
    res.once('close', () => open.delete(end))
  })
  router.add('GET', '/api/plugins', ({ req }, res) => {
    requireOperator(req)
    sendJson(res, 200, pluginsFrame())
  })
  router.add('POST', '/api/plugins', async ({ req }, res) => {
    requireLoopback(req)
    const { path } = await readJson(req, AddPluginRequest)
    sendJson(res, 201, await pluginManager.add(path))
  })
  for (const verb of ['enable', 'disable', 'retry'] as const) {
    router.add('POST', `/api/plugins/:name/${verb}`, async ({ req, params }, res) => {
      requireOperator(req)
      const { cascade, confirmHung } = await readJson(req, PluginToggleRequest, { allowEmpty: true })
      const confirmations = { ...(cascade === undefined ? {} : { cascade }), ...(confirmHung === undefined ? {} : { confirmHung }) }
      sendJson(res, 200, await pluginManager[verb](params['name'] ?? '', confirmations))
    })
  }
  router.add('POST', '/api/plugins/safe-mode', async ({ req }, res) => {
    requireOperator(req)
    const { on } = await readJson(req, SafeModeRequest)
    await pluginManager.setSafeMode(on)
    sendJson(res, 200, pluginsFrame())
  })
  router.add('DELETE', '/api/plugins/:name', async ({ req, url, params }, res) => {
    requireOperator(req)
    await pluginManager.remove(params['name'] ?? '', url.searchParams.get('cascade') === '1' ? { cascade: true } : {})
    sendJson(res, 200, OK)
  })

  let servingRequests = 0
  let restarting = false

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (restarting) {
      res.writeHead(503, { 'retry-after': '1' })
      res.end('Mishu is restarting')
      return
    }
    const url = new URL(req.url ?? '/', 'http://localhost')
    const { webDir } = options
    const route = () => (webDir === undefined || url.pathname.startsWith('/api/') ? router.dispatch(req, res, url) : serveStatic(req, res, url.pathname, webDir))
    const refusal = unguardedRefusal(req)
    if (refusal !== null) {
      sendError(res, new HttpError('forbidden', refusal))
      return
    }
    servingRequests++
    const dispatched = gate ? gate.handle(req, res).then((answered) => (answered ? undefined : route())) : route()
    dispatched
      .catch((error: unknown) => {
        if (res.headersSent) {
          res.destroy()
          return
        }
        sendError(res, toHttpError(error))
      })
      .finally(() => { servingRequests-- })
  })
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS
  server.headersTimeout = HEADERS_TIMEOUT_MS
  server.on('upgrade', (req, socket, head) => {
    if (restarting) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    const refusal = unguardedRefusal(req)
    if (refusal !== null) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    const verdict = gate?.verdict(req)
    if (verdict !== undefined && verdict.kind !== 'allow') {
      socket.end(`HTTP/1.1 ${verdict.kind === 'forbidden' ? '403 Forbidden' : '401 Unauthorized'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
      return
    }
    if (terminalRoutes) terminalRoutes.upgrade(req, socket, head)
    else socket.destroy()
  })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(options.port, options.host, resolve)
    })
  } catch (error) {
    await search.close()
    await sessions.close()
    await pluginManager.dispose()
    throw error
  }
  const { port } = server.address() as AddressInfo
  const shownHost = options.host.includes(':') ? `[${options.host}]` : options.host

  return {
    url: `http://${shownHost}:${String(port)}`,
    epoch,
    pluginHost,
    pluginManager,
    tryPrepareRestart() {
      if (restarting || servingRequests > 0 || terminalService?.hasRunningTerminal() === true) return false
      const review = pluginHost.service(SkillReviewKey)?.state()
      if (review && review.running !== null) return false
      if (pluginHost.service(PaperRunsKey)?.list().some((run) => run.status === 'working') === true) return false
      if (!sessions.tryPrepareRestart()) return false
      restarting = true
      return true
    },
    async close() {
      await bootLog.markClean()
      skillReviewTopic.close()
      gate?.close()
      for (const end of [...open]) end()
      await terminalRoutes?.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => { resolve() }))
      await search.close()
      await pluginManager.dispose()
      await sessions.close()
    },
  }
}
