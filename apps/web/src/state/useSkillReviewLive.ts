import { useEffect, useState } from 'react'
import type { Api } from '../api/client.ts'
import type { SkillReviewFrame } from '../api/skill-review.ts'

export interface SkillReviewLive {
  readonly frame: SkillReviewFrame | undefined
  readonly problem: string | null
}

export function useSkillReviewLive(api: Api): SkillReviewLive {
  const [frame, setFrame] = useState<SkillReviewFrame | undefined>(undefined)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(
    () =>
      api.skillReview.watch({
        onState: (state) => {
          setFrame(state)
          setProblem(null)
        },
        onProblem: setProblem,
      }),
    [api],
  )
  return { frame, problem }
}
