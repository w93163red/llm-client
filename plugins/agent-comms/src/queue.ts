import { randomUUID } from 'node:crypto'
import type { CommsMessage, CommsMessageState, LiveStatus, SessionId } from '@mishu/protocol'

export interface NewMessage {
  readonly from: SessionId
  readonly to: SessionId
  readonly kind: CommsMessage['kind']
  readonly text: string
}

function waitingState(receiver: LiveStatus | undefined): CommsMessageState {
  return receiver === 'needs-permission' ? 'blocked' : 'queued'
}

export class MessageQueue {
  readonly #messages: CommsMessage[] = []
  readonly #clock: () => string

  constructor(clock: () => string) {
    this.#clock = clock
  }

  enqueue(message: NewMessage, receiver: LiveStatus | undefined): CommsMessage {
    const created: CommsMessage = { id: randomUUID(), ...message, state: waitingState(receiver), createdAt: this.#clock() }
    this.#messages.push(created)
    return created
  }

  list(session?: string): CommsMessage[] {
    return this.#messages.filter((m) => session === undefined || m.from === session || m.to === session)
  }

  oldestWaiting(to: string): CommsMessage | undefined {
    return this.#messages.find((m) => m.to === to && (m.state === 'queued' || m.state === 'blocked'))
  }

  refresh(to: string, receiver: LiveStatus | undefined): void {
    this.#replace((m) => (m.to === to && (m.state === 'queued' || m.state === 'blocked') ? { ...m, state: waitingState(receiver) } : m))
  }

  markDelivered(id: string): void {
    this.#replace((m) => (m.id === id ? { ...m, state: 'delivered', deliveredAt: this.#clock() } : m))
  }

  markFailed(id: string, reason: string): void {
    this.#replace((m) => (m.id === id ? { ...m, state: 'failed', reason } : m))
  }

  #replace(change: (message: CommsMessage) => CommsMessage): void {
    for (const [i, message] of this.#messages.entries()) this.#messages[i] = change(message)
  }
}
