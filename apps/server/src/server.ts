import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { AgentNotManagedError, AgentsService, AttachmentError, AttachmentsService, SessionError, SessionsService } from '@mishu/acp-runtime'
import { AgentCommsService } from '@mishu/agent-comms'
import { PluginManager, PluginOpError } from '@mishu/plugin-host'
import type { BuiltinRegistry, PluginHost, PluginOpErrorCode } from '@mishu/plugin-host'
import {
  AddPluginRequest,
  AgentId,
  CreateSessionRequest,
  IMAGE_LIMITS,
  isSlotName,
  messageOf,
  newEpoch,
  PermissionAnswerRequest,
  PluginToggleRequest,
  PromptRequest,
  SafeModeRequest,
  SetConfigRequest,
} from '@mishu/protocol'
import { AutoUpdateRequest, ReviewSettingsPatch, SkillReviewError, SkillReviewKey } from '@mishu/skill-review'
import { TerminalsService } from '@mishu/terminal'
import type { AgentsResponse, ApiErrorCode, CommsMessagesResponse, CommsTeamsResponse, Epoch, OkResponse, PluginsFrame, SearchResponse, SessionsResponse, SetConfigResponse, SlotResponse } from '@mishu/protocol'
import { serveAppEvents } from './app-events.ts'
import { BootLog } from './boot-log.ts'
import { builtins } from './builtins.ts'
import { acquireDataDirLock } from './data-dir-lock.ts'
import { registerFolderRoutes } from './folders.ts'
import { HttpError, readBytes, readJson, sendError, sendJson } from './http.ts'
import { isLoopbackBind, loopbackRejection } from './loopback.ts'
import { Router } from './router.ts'
import { SearchIndex } from './search/search-index.ts'
import { SkillReviewTopic } from './skill-review-topic.ts'
import { serveEvents } from './sse.ts'
import { serveStatic } from './static.ts'
import { registerTerminalRoutes } from './terminals.ts'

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
}

export interface MishuServer {
  readonly url: string
  readonly epoch: Epoch
  readonly pluginHost: PluginHost
  readonly pluginManager: PluginManager
  close(): Promise<void>
}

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
  if (loopbackRejection(req) !== null) throw new HttpError('forbidden', 'the plugin manager only answers requests that come from this machine')
}

function toHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) return error
  if (error instanceof PluginOpError) return new HttpError(PLUGIN_ERROR_CODES[error.code], error.message, error.dependents.length > 0 ? error.dependents : undefined)
  if (error instanceof SessionError || error instanceof SkillReviewError || error instanceof AttachmentError) return new HttpError(error.code, error.message)
  if (error instanceof AgentNotManagedError) return new HttpError(error.known ? 'conflict' : 'not-found', error.message)
  return new HttpError('internal', messageOf(error))
}

export async function createMishuServer(options: MishuServerOptions): Promise<MishuServer> {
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
      server: {
        id: epoch,
        restart: options.shell === true ? 'shell' : 'manual',
        ...(list.safeMode && options.startCrashes !== undefined ? { startCrashes: options.startCrashes } : {}),
      },
    }
  }
  const skillReviewTopic = new SkillReviewTopic(pluginManager)
  await skillReviewTopic.poke()

  const search = SearchIndex.open({ path: join(options.dataDir, 'search.db'), source: sessions })
  const router = new Router()
  const open = new Set<() => void>()

  router.add('GET', '/api/search', ({ url }, res) => {
    const limit = Number(url.searchParams.get('limit') ?? '')
    const body: SearchResponse = search.search(url.searchParams.get('q') ?? '', Number.isInteger(limit) && limit > 0 ? limit : undefined)
    sendJson(res, 200, body)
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
  router.add('GET', '/api/sessions', (_ctx, res) => {
    const body: SessionsResponse = { sessions: sessions.list() }
    sendJson(res, 200, body)
  })
  router.add('POST', '/api/sessions', async ({ req }, res) => {
    const request = await readJson(req, CreateSessionRequest)
    sendJson(res, 201, await sessions.create(request))
  })
  registerFolderRoutes(router, env['HOME'] ?? homedir())
  const terminalService = pluginHost.service(TerminalsService)
  const terminalRoutes = terminalService
    ? registerTerminalRoutes(router, { terminals: terminalService, sessions, enabled: isLoopbackBind(options.host) })
    : undefined
  router.add('POST', '/api/sessions/:id/prompt', async ({ req, params }, res) => {
    const { text, images } = await readJson(req, PromptRequest)
    await sessions.prompt(params['id'] ?? '', text, text, undefined, images)
    sendJson(res, 202, OK)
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
      sendJson(res, 201, attachments.put(await readBytes(req, IMAGE_LIMITS.uploadCap), req.headers['content-type'] ?? ''))
    })
    router.add('GET', '/api/attachments/:id', ({ params }, res) => {
      const found = attachments.get(params['id'] ?? '')
      if (!found) throw new HttpError('not-found', `no image ${params['id'] ?? ''}`)
      res.writeHead(200, {
        'content-type': found.attachment.mimeType,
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
  router.add('GET', '/api/comms/messages', ({ url }, res) => {
    const body: CommsMessagesResponse = { messages: comms().messages(url.searchParams.get('session') ?? undefined) }
    sendJson(res, 200, body)
  })
  router.add('GET', '/api/comms/teams', (_ctx, res) => {
    const body: CommsTeamsResponse = { teams: comms().teams() }
    sendJson(res, 200, body)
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

  router.add('GET', '/api/events', ({ req }, res) => {
    requireLoopback(req)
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
    requireLoopback(req)
    sendJson(res, 200, pluginsFrame())
  })
  router.add('POST', '/api/plugins', async ({ req }, res) => {
    requireLoopback(req)
    const { path } = await readJson(req, AddPluginRequest)
    sendJson(res, 201, await pluginManager.add(path))
  })
  for (const verb of ['enable', 'disable', 'retry'] as const) {
    router.add('POST', `/api/plugins/:name/${verb}`, async ({ req, params }, res) => {
      requireLoopback(req)
      const { cascade, confirmHung } = await readJson(req, PluginToggleRequest, { allowEmpty: true })
      const confirmations = { ...(cascade === undefined ? {} : { cascade }), ...(confirmHung === undefined ? {} : { confirmHung }) }
      sendJson(res, 200, await pluginManager[verb](params['name'] ?? '', confirmations))
    })
  }
  router.add('POST', '/api/plugins/safe-mode', async ({ req }, res) => {
    requireLoopback(req)
    const { on } = await readJson(req, SafeModeRequest)
    await pluginManager.setSafeMode(on)
    sendJson(res, 200, pluginsFrame())
  })
  router.add('DELETE', '/api/plugins/:name', async ({ req, url, params }, res) => {
    requireLoopback(req)
    await pluginManager.remove(params['name'] ?? '', url.searchParams.get('cascade') === '1' ? { cascade: true } : {})
    sendJson(res, 200, OK)
  })

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const { webDir } = options
    const dispatched = webDir === undefined || url.pathname.startsWith('/api/') ? router.dispatch(req, res, url) : serveStatic(req, res, url.pathname, webDir)
    dispatched
      .catch((error: unknown) => {
        if (res.headersSent) {
          res.destroy()
          return
        }
        sendError(res, toHttpError(error))
      })
  })
  server.on('upgrade', (req, socket, head) => {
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
    async close() {
      await bootLog.markClean()
      skillReviewTopic.close()
      for (const end of [...open]) end()
      await terminalRoutes?.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => { resolve() }))
      await search.close()
      await sessions.close()
      await pluginManager.dispose()
    },
  }
}
