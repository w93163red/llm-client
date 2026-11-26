import { releaseWhileHidden } from './tab-visibility.ts'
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

export function createAppEvents(topics: readonly string[], open: () => EventSource = () => new EventSource('/api/events'), onClosed: () => void = () => undefined): AppEvents {
  const subscribers = new Set<Subscriber>()
  const latest = new Map<string, unknown>()
  let source: EventSource | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopWatchingVisibility: (() => void) | null = null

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
      // A failed connect (a 503 from the shell) closes an EventSource for good; the browser does not retry it.
      if (current.readyState !== current.CLOSED) return
      current.close()
      onClosed()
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

  const closeStreamForBackForwardCache = () => { close() }
  const reconnectIfClosed = () => {
    if (source === null && timer === undefined && subscribers.size > 0) connect()
  }
  const returnToPage = (event: PageTransitionEvent) => {
    if (event.persisted) reconnectIfClosed()
  }

  const disconnect = () => {
    close()
    latest.clear()
    window.removeEventListener('pagehide', closeStreamForBackForwardCache)
    window.removeEventListener('pageshow', returnToPage)
    stopWatchingVisibility?.()
    stopWatchingVisibility = null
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
        window.addEventListener('pagehide', closeStreamForBackForwardCache)
        window.addEventListener('pageshow', returnToPage)
        stopWatchingVisibility = releaseWhileHidden(close, reconnectIfClosed)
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
