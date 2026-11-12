import { useMemo } from 'react'
import type { Api } from '../api/client.ts'
import type { ReviewLogEntry } from '../api/skill-review.ts'
import { useSkillReviewLive } from './useSkillReviewLive.ts'

const NONE: readonly ReviewLogEntry[] = []

export function useReviewLog(api: Api, sessionId: string | null): readonly ReviewLogEntry[] {
  const { frame } = useSkillReviewLive(api)
  return useMemo(() => {
    if (sessionId === null || !frame) return NONE
    const mine = frame.log.filter((entry) => entry.session === sessionId)
    return mine.length === 0 ? NONE : mine
  }, [frame, sessionId])
}
