import { methods } from '@agentclientprotocol/sdk'
import type { PermissionOption, RequestPermissionRequest, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import { supportsFork, TranscriptEvent } from '@mishu/protocol'
import type { PermissionOptionKind, Session } from '@mishu/protocol'
import { z } from 'zod'
import type { Adapter } from './adapter.ts'
import { UpdateMapper } from './mapper.ts'

export interface SideTurnPermission {
  readonly title: string
  readonly toolKind: string | undefined
  readonly rawInput: unknown
}

export interface SideTurnOptions {
  readonly prompt: string
  readonly mode: 'fork' | 'fresh'
  readonly model?: string
  readonly decide?: (request: SideTurnPermission) => PermissionOptionKind
}

export type SideTurnResult = { readonly kind: 'stopped'; readonly stopReason: string } | { readonly kind: 'failed'; readonly message: string }

export interface SideTurn {
  readonly forked: boolean
  readonly events: readonly TranscriptEvent[]
  readonly done: Promise<SideTurnResult>
  cancel(): Promise<void>
}

const AGENT_GONE_CODES = new Set(['EPIPE', 'ERR_STREAM_PREMATURE_CLOSE'])
const ACP_CLOSED_MESSAGE = 'ACP connection closed'

// Writing to an agent that has already exited rejects with an untyped SDK close error or a Node stream error, never a typed ACP error.
function agentGone(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const { code } = error as NodeJS.ErrnoException
  return error.name === 'AbortError' || error.message === ACP_CLOSED_MESSAGE || (code !== undefined && AGENT_GONE_CODES.has(code))
}

const FORK_METHOD = 'session/fork'
const ForkResponse = z.object({ sessionId: z.string().min(1) })

function answer(options: readonly PermissionOption[], kind: PermissionOptionKind): RequestPermissionResponse {
  const wanted = options.find((o) => o.kind === kind)
  const fallback = options.find((o) => o.kind === 'reject_once' || o.kind === 'reject_always')
  const chosen = wanted ?? fallback
  return chosen ? { outcome: { outcome: 'selected', optionId: chosen.optionId } } : { outcome: { outcome: 'cancelled' } }
}

export async function startSideTurn(adapter: Adapter, session: Session, options: SideTurnOptions, now: () => number): Promise<SideTurn> {
  const { agentSessionId } = session
  if (agentSessionId === undefined) throw new Error('session has no agent session')
  const forked = options.mode === 'fork'
  if (forked && !supportsFork(adapter.capabilities)) throw new Error(`${session.agent} does not support session/fork`)
  const created = forked
    ? ForkResponse.parse(await adapter.agent.request(FORK_METHOD, { sessionId: agentSessionId, cwd: session.cwd, mcpServers: [] }))
    : await adapter.agent.request(methods.agent.session.new, { cwd: session.cwd, mcpServers: [] })
  const sideId = created.sessionId

  const mapper = new UpdateMapper(now)
  const events: TranscriptEvent[] = []
  let collecting = false
  const record = (drafts: ReturnType<UpdateMapper['map']>): void => {
    for (const draft of drafts) {
      events.push(TranscriptEvent.parse({ ...draft, seq: events.length + 1, ts: new Date(now()).toISOString() }))
    }
  }
  const detach = adapter.register(sideId, {
    onUpdate: (update) => {
      if (collecting) record(mapper.map(update))
    },
    onPermission: (request: RequestPermissionRequest) => {
      const kind = options.decide?.({ title: request.toolCall.title ?? '', toolKind: request.toolCall.kind ?? undefined, rawInput: request.toolCall.rawInput }) ?? 'reject_once'
      return Promise.resolve(answer(request.options, kind))
    },
  })

  if (options.model !== undefined) {
    await adapter.agent
      .request(methods.agent.session.setConfigOption, { sessionId: sideId, configId: 'model', value: options.model })
      .catch(() => undefined)
  }

  collecting = true
  const done = adapter.agent
    .request(methods.agent.session.prompt, { sessionId: sideId, prompt: [{ type: 'text', text: options.prompt }] })
    .then(
      (response): SideTurnResult => {
        record(mapper.endTurn())
        return { kind: 'stopped', stopReason: response.stopReason }
      },
      (error: unknown): SideTurnResult => ({ kind: 'failed', message: error instanceof Error ? error.message : String(error) }),
    )
    .finally(() => {
      detach()
      void adapter.agent.request(methods.agent.session.close, { sessionId: sideId }).catch(() => undefined)
    })

  return {
    forked,
    events,
    done,
    cancel: () =>
      adapter.agent.notify(methods.agent.session.cancel, { sessionId: sideId }).catch((error: unknown) => {
        if (!agentGone(error)) throw error
      }),
  }
}
