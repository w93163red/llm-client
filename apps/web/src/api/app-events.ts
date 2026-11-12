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
 * One EventSource for every topic of `/api/events`. A source that fails while
 * connecting (the shell answers 503 during a server restart) is closed for good
 * by the browser, so the hub opens a new one itself. The server sends every
 * topic again on each connection, so a late subscriber needs only the cache.
 */
export function createAppEvents(open: () => EventSource = () => new EventSource('/api/events')): AppEvents {
  const subscribers = new Set<Subscriber>()
  const latest = new Map<string, unknown>()
  const attached = new Set<string>()
  let source: EventSource | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  const attach = (topic: string) => {
    if (source === null || attached.has(topic)) return
    attached.add(topic)
    source.addEventListener(topic, (message: MessageEvent<string>) => {
      const value = parseJson(message.data)
      latest.set(topic, value)
      for (const subscriber of subscribers) if (subscriber.topic === topic) subscriber.deliver(value)
    })
  }

  const connect = () => {
    timer = undefined
    attached.clear()
    const current = open()
    source = current
    for (const subscriber of subscribers) attach(subscriber.topic)
    current.addEventListener('error', () => {
      for (const subscriber of subscribers) subscriber.problem(UNREACHABLE)
      if (current.readyState !== current.CLOSED) return
      current.close()
      if (source === current) source = null
      if (subscribers.size > 0) timer = setTimeout(connect, RECONNECT_MS)
    })
  }

  const disconnect = () => {
    clearTimeout(timer)
    timer = undefined
    source?.close()
    source = null
    attached.clear()
    latest.clear()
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
      if (source === null && timer === undefined) connect()
      else attach(topic)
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
