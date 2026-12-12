import type { ConversationState } from '../conversation/reducer.ts'

const KEPT_SESSIONS = 4

export interface CachedConversation {
  readonly state: ConversationState
  readonly epoch: string
}

const caches = new WeakMap<object, Map<string, CachedConversation>>()

function cacheOf(owner: object): Map<string, CachedConversation> {
  let cache = caches.get(owner)
  if (cache === undefined) {
    cache = new Map()
    caches.set(owner, cache)
  }
  return cache
}

/** Remembers the last transcripts the owner (one API client) showed, so a return resumes after their cursor instead of replaying. */
export function rememberConversation(owner: object, sessionId: string, entry: CachedConversation): void {
  const cache = cacheOf(owner)
  cache.delete(sessionId)
  cache.set(sessionId, entry)
  for (const stale of cache.keys()) {
    if (cache.size <= KEPT_SESSIONS) break
    cache.delete(stale)
  }
}

export function recallConversation(owner: object, sessionId: string): CachedConversation | undefined {
  return cacheOf(owner).get(sessionId)
}

export function forgetConversation(owner: object, sessionId: string): void {
  cacheOf(owner).delete(sessionId)
}
