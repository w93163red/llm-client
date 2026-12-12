import type { TranscriptEvent } from '@mishu/protocol'
import type { PromptDelivery } from '@mishu/protocol'
import type { EventStreamHandlers } from '../src/api/client.ts'
import type { PromptAttachments } from '../src/attachments/prompt.ts'
import type { ChatApi } from '../src/chat/session-chat.ts'
import { eventStream } from './fixtures.ts'

export const tick = () => new Promise<void>((resolve) => { setTimeout(resolve, 0) })

export interface SentPrompt {
  readonly text: string
  readonly attachments: PromptAttachments | undefined
  readonly deliver: PromptDelivery | undefined
  readonly clientMessageId: string | undefined
}

/**
 * A server stand-in for one session: it hands the test the stream handlers, records prompts,
 * and lets the test play the log the real server would append.
 */
export function fakeServer() {
  let handlers: EventStreamHandlers | null = null
  const sent: SentPrompt[] = []
  const opened: (string | undefined)[] = []
  let closed = 0
  let onPrompt: (prompt: SentPrompt) => void | Promise<void> = () => undefined
  const api: ChatApi = {
    attachmentUrl: (id) => `/attachments/${id}`,
    openEvents: (_id, next, after) => {
      handlers = next
      opened.push(after)
      return () => { closed += 1; handlers = null }
    },
    prompt: async (_id, text, attachments, deliver, clientMessageId) => {
      const prompt = { text, attachments, deliver, clientMessageId }
      sent.push(prompt)
      await onPrompt(prompt)
    },
    cancel: () => Promise.resolve(),
    answerPermission: () => Promise.resolve(),
    editQueued: () => Promise.resolve(),
    removeQueued: () => Promise.resolve(),
    resumeQueue: () => Promise.resolve(),
  }
  const live = () => {
    if (handlers === null) throw new Error('the session has no open event stream')
    return handlers
  }
  return {
    api,
    sent,
    opened,
    closes: () => closed,
    whenPrompted: (handler: typeof onPrompt) => { onPrompt = handler },
    replay: async (events: readonly TranscriptEvent[]) => {
      for (const event of events) live().onEvent(event)
      live().onSynced()
      await tick()
    },
    play: async (events: readonly TranscriptEvent[]) => {
      for (const event of events) {
        live().onEvent(event)
        await tick()
      }
    },
    push: (event: TranscriptEvent) => { live().onEvent(event) },
    reset: () => { live().onReset() },
    problem: (message: string) => { live().onProblem(message) },
    cursor: (cursor: string) => { live().onCursor(cursor) },
  }
}

export const logOf = (bodies: readonly Record<string, unknown>[], start = 0): TranscriptEvent[] => {
  const next = eventStream(start)
  return bodies.map(next)
}
