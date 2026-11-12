import type { ServerResponse } from 'node:http'
import { openEventStream } from './sse.ts'

export interface AppTopic {
  snapshot(): unknown
  subscribe(changed: () => void): () => void
}

export interface AppEventsOptions {
  readonly heartbeatMs: number
  readonly topics: Readonly<Record<string, AppTopic>>
}

// Every connection starts with each topic's whole state, so a client that reconnects after a cut or a server restart is current again without a cursor.
export function serveAppEvents(res: ServerResponse, options: AppEventsOptions): () => void {
  const { send, end } = openEventStream(res, options.heartbeatMs)
  const last = new Map<string, string>()
  const pending = new Set<string>()
  let flushing = false

  const push = (name: string, topic: AppTopic) => {
    const data = JSON.stringify(topic.snapshot())
    if (last.get(name) === data) return
    last.set(name, data)
    send(`event: ${name}\ndata: ${data}\n\n`)
  }
  const flush = () => {
    flushing = false
    for (const name of pending) {
      const topic = options.topics[name]
      if (topic) push(name, topic)
    }
    pending.clear()
  }
  const detachers = Object.entries(options.topics).map(([name, topic]) => {
    push(name, topic)
    return topic.subscribe(() => {
      pending.add(name)
      if (flushing) return
      flushing = true
      setImmediate(flush)
    })
  })
  return end(() => {
    for (const detach of detachers) detach()
  })
}
