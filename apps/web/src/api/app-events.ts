import { parseJson } from './transport.ts'

export interface TopicHandlers<T> {
  onState(state: T): void
  onProblem(message: string): void
}

interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false }
}

export interface AppEvents {
  watch<T>(topic: string, schema: Schema<T>, handlers: TopicHandlers<T>): () => void
}

interface Subscriber {
  readonly topic: string
  readonly deliver: (raw: unknown) => void
  readonly problem: (message: string) => void
}

export const RECONNECT_MS = 1000

const UNREACHABLE = 'Mishu could not reach the server. Showing the last data.'

/**
 * One EventSource for every topic of `/api/events`. The server sends each topic
 * once when a connection opens, so the hub listens for all `topics` from the
 * start and keeps the last frame of each for watchers that arrive later. A
 * page that goes into the back/forward cache closes the stream on `pagehide`
 * and reopens it when it comes back, because an open stream keeps the page out
 * of the cache. A source that fails while
 * connecting (the shell answers 503 during a server restart) is closed for good
 * by the browser, so the hub opens a new one itself. The server sends every
 * topic again on each connection, so a late subscriber needs only the cache.
 */
export function createAppEvents(topics: readonly string[], open: () => EventSource = () => new EventSource('/api/events')): AppEvents {
  const subscribers = new Set<Subscriber>()
  const latest = new Map<string, unknown>()
  let source: EventSource | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  const attach = (current: EventSource, topic: string) => {
    current.addEventListener(topic, (message: MessageEvent<string>) => {
      const value = parseJson(message.data)
      latest.set(topic, value)
      for (const subscriber of subscribers) if (subscriber.topic === topic) subscriber.deliver(value)
    })
  }

  const connect = () => {
    timer = undefined
    const current = open()
    source = current
    for (const topic of topics) attach(current, topic)
    current.addEventListener('error', () => {
      for (const subscriber of subscribers) subscriber.problem(UNREACHABLE)
      if (current.readyState !== current.CLOSED) return
      current.close()
      if (source === current) source = null
      if (subscribers.size > 0) timer = setTimeout(connect, RECONNECT_MS)
    })
  }

  const close = () => {
    clearTimeout(timer)
    timer = undefined
    source?.close()
    source = null
  }

  const leavePage = () => { close() }
  const returnToPage = (event: PageTransitionEvent) => {
    if (event.persisted && source === null && timer === undefined && subscribers.size > 0) connect()
  }

  const disconnect = () => {
    close()
    latest.clear()
    window.removeEventListener('pagehide', leavePage)
    window.removeEventListener('pageshow', returnToPage)
  }

  return {
    watch(topic, schema, handlers) {
      const subscriber: Subscriber = {
        topic,
        deliver(raw) {
          const parsed = schema.safeParse(raw)
          if (parsed.success) handlers.onState(parsed.data)
          else handlers.onProblem('The server sent data this client does not understand.')
        },
        problem: (message) => { handlers.onProblem(message) },
      }
      subscribers.add(subscriber)
      if (subscribers.size === 1) {
        window.addEventListener('pagehide', leavePage)
        window.addEventListener('pageshow', returnToPage)
      }
      if (source === null && timer === undefined) connect()
      if (latest.has(topic)) {
        const cached = latest.get(topic)
        queueMicrotask(() => { if (subscribers.has(subscriber)) subscriber.deliver(cached) })
      }
      return () => {
        subscribers.delete(subscriber)
        if (subscribers.size === 0) disconnect()
      }
    },
  }
}
