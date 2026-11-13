import { createHash, randomBytes } from 'node:crypto'

export const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000
export const MAX_SESSIONS = 256

export class AuthSessions {
  readonly #expiry = new Map<string, number>()
  readonly #now: () => number

  constructor(now: () => number = Date.now) {
    this.#now = now
  }

  static #digest(token: string): string {
    return createHash('sha256').update(token).digest('base64url')
  }

  issue(): string {
    this.#sweep()
    while (this.#expiry.size >= MAX_SESSIONS) {
      const oldest = this.#expiry.keys().next()
      if (oldest.done) break
      this.#expiry.delete(oldest.value)
    }
    const token = randomBytes(32).toString('base64url')
    this.#expiry.set(AuthSessions.#digest(token), this.#now() + SESSION_LIFETIME_MS)
    return token
  }

  valid(token: string): boolean {
    const digest = AuthSessions.#digest(token)
    const expires = this.#expiry.get(digest)
    if (expires === undefined) return false
    if (expires <= this.#now()) {
      this.#expiry.delete(digest)
      return false
    }
    return true
  }

  revoke(token: string): void {
    this.#expiry.delete(AuthSessions.#digest(token))
  }

  #sweep(): void {
    const now = this.#now()
    for (const [digest, expires] of this.#expiry) if (expires <= now) this.#expiry.delete(digest)
  }
}
