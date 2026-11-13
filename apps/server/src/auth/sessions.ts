import { createHash, randomBytes } from 'node:crypto'

export const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000
export const MAX_SESSIONS = 256

export function digestOf(token: string): string {
  return createHash('sha256').update(token).digest('base64url')
}

export class AuthSessions {
  readonly #expiry = new Map<string, number>()
  readonly #now: () => number
  readonly #onEnd: (digest: string) => void

  constructor(now: () => number = Date.now, onEnd: (digest: string) => void = () => undefined) {
    this.#now = now
    this.#onEnd = onEnd
  }

  issue(): string {
    this.sweep()
    while (this.#expiry.size >= MAX_SESSIONS) {
      const oldest = this.#expiry.keys().next()
      if (oldest.done) break
      this.#end(oldest.value)
    }
    const token = randomBytes(32).toString('base64url')
    this.#expiry.set(digestOf(token), this.#now() + SESSION_LIFETIME_MS)
    return token
  }

  valid(token: string): boolean {
    const digest = digestOf(token)
    const expires = this.#expiry.get(digest)
    if (expires === undefined) return false
    if (expires <= this.#now()) {
      this.#end(digest)
      return false
    }
    return true
  }

  revoke(token: string): void {
    this.#end(digestOf(token))
  }

  sweep(): void {
    const now = this.#now()
    for (const [digest, expires] of this.#expiry) if (expires <= now) this.#end(digest)
  }

  #end(digest: string): void {
    if (this.#expiry.delete(digest)) this.#onEnd(digest)
  }
}
