import { TranscriptEvent } from '@mishu/protocol'
import type { AgentRegistryEntry, SlotName } from '@mishu/protocol'
import { AgentList, SessionList, SessionSummary, SlotContributions } from './types.ts'
import type { CreateSessionRequest, PermissionAnswer, SlotContribution } from './types.ts'

export interface EventStreamHandlers {
  onEvent(event: TranscriptEvent): void
  onReset(): void
  onSynced(): void
  onProblem(message: string): void
}

export interface Api {
  listAgents(): Promise<AgentRegistryEntry[]>
  listSessions(): Promise<SessionSummary[]>
  createSession(request: CreateSessionRequest): Promise<SessionSummary>
  prompt(sessionId: string, text: string): Promise<void>
  cancel(sessionId: string): Promise<void>
  answerPermission(sessionId: string, answer: PermissionAnswer): Promise<void>
  markSeen(sessionId: string): Promise<void>
  slot(name: SlotName): Promise<SlotContribution[]>
  openEvents(sessionId: string, handlers: EventStreamHandlers): () => void
}

const JSON_HEADERS = { 'content-type': 'application/json' }

async function send(path: string, method: 'GET' | 'POST', body?: unknown): Promise<unknown> {
  const response = await fetch(path, {
    method,
    ...(body === undefined ? {} : { headers: JSON_HEADERS, body: JSON.stringify(body) }),
  })
  if (!response.ok) throw new Error(`${method} ${path} failed with ${String(response.status)}`)
  const text = await response.text()
  return text === '' ? null : (JSON.parse(text) as unknown)
}

const sessionPath = (id: string, tail: string) => `/api/sessions/${encodeURIComponent(id)}/${tail}`

export function createHttpApi(): Api {
  return {
    listAgents: async () => AgentList.parse(await send('/api/agents', 'GET')),
    listSessions: async () => SessionList.parse(await send('/api/sessions', 'GET')),
    createSession: async (request) => SessionSummary.parse(await send('/api/sessions', 'POST', request)),
    prompt: async (id, text) => { await send(sessionPath(id, 'prompt'), 'POST', { text }) },
    cancel: async (id) => { await send(sessionPath(id, 'cancel'), 'POST', {}) },
    answerPermission: async (id, answer) => { await send(sessionPath(id, 'permission'), 'POST', answer) },
    markSeen: async (id) => { await send(sessionPath(id, 'seen'), 'POST', {}) },
    slot: async (name) => SlotContributions.parse(await send(`/api/slots/${name}`, 'GET')),
    openEvents(id, handlers) {
      const source = new EventSource(sessionPath(id, 'events'))
      source.addEventListener('message', (message: MessageEvent<string>) => {
        const parsed = TranscriptEvent.safeParse(JSON.parse(message.data))
        if (parsed.success) handlers.onEvent(parsed.data)
        else handlers.onProblem('The server sent an event this client does not understand.')
      })
      source.addEventListener('reset', () => { handlers.onReset() })
      source.addEventListener('synced', () => { handlers.onSynced() })
      source.addEventListener('error', () => {
        if (source.readyState === EventSource.CLOSED) handlers.onProblem('The event stream closed.')
      })
      return () => { source.close() }
    },
  }
}
