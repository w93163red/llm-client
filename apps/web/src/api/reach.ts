import { ApiRequestError } from './request-error.ts'

export const RETRYING_MESSAGE = 'Mishu server is not reachable. Retrying...'
export const GAVE_UP_MESSAGE = 'Mishu server is not reachable. Check that it is running, then try again.'

const FIRST_DELAY_MS = 250
const MAX_DELAY_MS = 4000
const WINDOW_MS = 60_000
const PROBE_PATH = '/api/auth/status'

export class ServerUnreachableError extends ApiRequestError {
  constructor(message: string) {
    super(message, 0, null)
    this.name = 'ServerUnreachableError'
  }
}

export interface ReachClock {
  now(): number
  wait(ms: number, signal?: AbortSignal): Promise<void>
}

function abortReason(signal: AbortSignal | undefined): Error {
  return signal?.reason instanceof Error ? signal.reason : new DOMException('The request was aborted.', 'AbortError')
}

export const realClock: ReachClock = {
  now: () => Date.now(),
  wait: (ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(abortReason(signal))
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortReason(signal))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  }),
}

export type Connection =
  | { readonly state: 'online' }
  | { readonly state: 'retrying'; readonly message: string }
  | { readonly state: 'failed'; readonly message: string }

const ONLINE: Connection = { state: 'online' }
let connection: Connection = ONLINE
const listeners = new Set<() => void>()

function set(next: Connection): void {
  if (connection.state === next.state && (connection.state === 'online' || (next.state !== 'online' && connection.message === next.message))) return
  connection = next
  for (const listener of listeners) listener()
}

export const getConnection = (): Connection => connection
export const markOnline = (): void => { set(ONLINE) }
export const markRetrying = (): void => { if (connection.state !== 'failed') set({ state: 'retrying', message: RETRYING_MESSAGE }) }
export const markFailed = (message: string): void => { set({ state: 'failed', message }) }
export const resetConnection = markOnline

export function subscribeConnection(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function networkFailure(error: unknown): boolean {
  return error instanceof TypeError
}

export interface ReachOptions {
  readonly retry: boolean
  readonly signal?: AbortSignal | undefined
  readonly clock: ReachClock
}

export async function reachServer(attempt: () => Promise<Response>, { retry, signal, clock }: ReachOptions): Promise<Response> {
  const started = clock.now()
  let delay = FIRST_DELAY_MS
  for (;;) {
    try {
      const response = await attempt()
      markOnline()
      return response
    } catch (error) {
      if (!networkFailure(error)) throw error
      if (!retry || clock.now() - started + delay > WINDOW_MS) {
        markFailed(GAVE_UP_MESSAGE)
        throw new ServerUnreachableError(GAVE_UP_MESSAGE)
      }
      markRetrying()
      await clock.wait(delay, signal)
      delay = Math.min(delay * 2, MAX_DELAY_MS)
    }
  }
}

export async function probeServer(): Promise<void> {
  try {
    await fetch(PROBE_PATH)
    markOnline()
  } catch {
    markFailed(GAVE_UP_MESSAGE)
  }
}
