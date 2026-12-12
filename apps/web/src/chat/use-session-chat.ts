import { useChat } from '@ai-sdk/react'
import type { ChatStatus } from 'ai'
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { AgentCommand, PermissionOptionKind, PromptDelivery, UnsentMessage } from '@mishu/protocol'
import type { PromptAttachments } from '../attachments/prompt.ts'
import { useMaybeApi } from '../state/api-context.tsx'
import { chatRegistry } from './registry.ts'
import type { ChatApi } from './session-chat.ts'
import { MishuChat } from './state.ts'
import type { MishuMessage, PendingPermission, RunState, SessionMeta, TurnEnd } from './types.ts'

export interface SessionQueueSource {
  readonly unsent: readonly UnsentMessage[]
  readonly queuePaused?: boolean | undefined
}

export interface SessionChatView {
  readonly chat: MishuChat
  readonly messages: MishuMessage[]
  readonly status: ChatStatus
  readonly error: Error | undefined
  readonly run: RunState
  readonly permissions: readonly PendingPermission[]
  readonly title: string | null
  readonly usage: SessionMeta['usage']
  readonly commands: readonly AgentCommand[]
  readonly turnEnds: readonly TurnEnd[]
  readonly lastSeq: number
  readonly synced: boolean
  readonly syncs: number
  readonly queue: {
    readonly items: readonly UnsentMessage[]
    readonly paused: boolean
    edit(messageId: string, text: string): Promise<void>
    remove(messageId: string): Promise<void>
    resume(): Promise<void>
  }
  send(text: string, attachments?: PromptAttachments, deliver?: PromptDelivery): Promise<void>
  stop(): Promise<void>
  answerPermission(requestId: string, kind: PermissionOptionKind): Promise<void>
}

const NO_QUEUE: SessionQueueSource = { unsent: [] }

/**
 * The state of one session's chat: the AI SDK Chat's messages and status, Mishu's run state, and the routes
 * that stay outside the Chat (queue, stop, permission answers). The Chat and its event stream outlive the component:
 * a session opened again picks up where it was.
 */
export function useSessionChat(sessionId: string | null, source: SessionQueueSource = NO_QUEUE, override?: ChatApi): SessionChatView {
  const inContext = useMaybeApi()
  const api = override ?? inContext
  if (api === null) throw new Error('useSessionChat needs an ApiProvider above it, or an api argument')
  const registry = chatRegistry(api)
  const entry = useMemo(() => (sessionId === null ? null : registry.get(sessionId)), [registry, sessionId])
  useEffect(() => {
    if (sessionId === null) return undefined
    const retained = registry.retain(sessionId)
    return () => { registry.release(retained) }
  }, [registry, sessionId])
  const idle = useMemo(() => new MishuChat({ id: 'no-session' }), [])
  const chat = entry?.chat ?? idle
  const { messages, status, error } = useChat<MishuMessage>({ chat })
  const meta = useSyncExternalStore(entry?.subscribeMeta ?? subscribeNothing, entry?.getMeta ?? emptyMeta)
  const send = useCallback((text: string, attachments?: PromptAttachments, deliver?: PromptDelivery) => (entry === null ? Promise.resolve() : entry.send(text, attachments, deliver)), [entry])
  const stop = useCallback(() => (entry === null ? Promise.resolve() : entry.stop()), [entry])
  const answerPermission = useCallback((requestId: string, kind: PermissionOptionKind) => (entry === null ? Promise.resolve() : entry.answerPermission(requestId, kind)), [entry])
  const queue = useMemo(() => ({
    items: source.unsent,
    paused: source.queuePaused === true,
    edit: (messageId: string, text: string) => (entry === null ? Promise.resolve() : entry.editQueued(messageId, text)),
    remove: (messageId: string) => (entry === null ? Promise.resolve() : entry.removeQueued(messageId)),
    resume: () => (entry === null ? Promise.resolve() : entry.resumeQueue()),
  }), [entry, source.unsent, source.queuePaused])
  return { chat, messages, status, error, ...meta, queue, send, stop, answerPermission }
}

const subscribeNothing = () => () => undefined
const EMPTY_META: SessionMeta = { run: { state: 'idle', stopReason: null }, permissions: [], title: null, usage: null, commands: [], turnEnds: [], lastSeq: -1, synced: false, syncs: 0 }
const emptyMeta = () => EMPTY_META
