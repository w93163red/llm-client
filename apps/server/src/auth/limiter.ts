export const WINDOW_MS = 15 * 60 * 1000
export const PER_CLIENT_FAILURES = 5
export const ALL_CLIENTS_FAILURES = 100
export const MAX_TRACKED_CLIENTS = 10_000
export const MAX_KNOWN_CLIENTS = 256

export type Attempt = { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number }

export class LoginLimiter {
  readonly #failures = new Map<string, number[]>()
  readonly #all: number[] = []
  readonly #known = new Set<string>()
  readonly #now: () => number

  constructor(now: () => number = Date.now) {
    this.#now = now
  }

  check(client: string): Attempt {
    const now = this.#now()
    const own = this.#recent(client, now)
    this.#trim(this.#all, now)
    const waits: number[] = []
    if (own.length >= PER_CLIENT_FAILURES) waits.push(this.#wait(own, PER_CLIENT_FAILURES, now))
    if (this.#all.length >= ALL_CLIENTS_FAILURES && !this.#known.has(client)) waits.push(this.#wait(this.#all, ALL_CLIENTS_FAILURES, now))
    return waits.length === 0 ? { allowed: true } : { allowed: false, retryAfterSeconds: Math.max(...waits) }
  }

  record(client: string): void {
    const now = this.#now()
    const own = this.#recent(client, now)
    own.push(now)
    this.#failures.delete(client)
    this.#failures.set(client, own)
    this.#all.push(now)
    while (this.#failures.size > MAX_TRACKED_CLIENTS) {
      const oldest = this.#failures.keys().next()
      if (oldest.done) break
      this.#failures.delete(oldest.value)
    }
  }

  forgive(client: string): void {
    this.#failures.delete(client)
    this.#all.pop()
    this.#known.delete(client)
    this.#known.add(client)
    while (this.#known.size > MAX_KNOWN_CLIENTS) {
      const oldest = this.#known.values().next()
      if (oldest.done) break
      this.#known.delete(oldest.value)
    }
  }

  #recent(client: string, now: number): number[] {
    const own = this.#failures.get(client) ?? []
    this.#trim(own, now)
    return own
  }

  #trim(times: number[], now: number): void {
    while (times.length > 0 && (times[0] ?? 0) <= now - WINDOW_MS) times.shift()
  }

  #wait(times: readonly number[], limit: number, now: number): number {
    const blocking = times[times.length - limit] ?? now
    return Math.max(1, Math.ceil((blocking + WINDOW_MS - now) / 1000))
  }
}
