import { useCallback } from 'react'
import type { Api } from '../api/client.ts'
import type { ReviewLogEntry } from '../api/skill-review.ts'
import { usePoll } from './usePoll.ts'

const NONE: readonly ReviewLogEntry[] = []

export function useReviewLog(api: Api, sessionId: string | null, intervalMs = 2000): readonly ReviewLogEntry[] {
  const load = useCallback(() => (sessionId === null ? Promise.resolve(NONE) : api.skillReview.log(sessionId)), [api, sessionId])
  return usePoll(load, intervalMs).value ?? NONE
}
