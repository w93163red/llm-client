import { useCallback, useEffect, useRef, useState } from 'react'
import type { Api } from '../../api/client.ts'
import type { ReviewSettings, ReviewSettingsPatch, SkillReviewFrame } from '../../api/skill-review.ts'
import { useSkillReviewLive } from '../../state/useSkillReviewLive.ts'

export interface SkillReviewSettingsState {
  readonly settings: ReviewSettings | null
  readonly frame: SkillReviewFrame | undefined
  readonly error: string | null
  readonly streamProblem: string | null
  readonly update: (patch: ReviewSettingsPatch) => void
}

const message = (failure: unknown) => (failure instanceof Error ? failure.message : 'The change could not be saved.')

export function useSkillReviewSettings(api: Api): SkillReviewSettingsState {
  const { frame, problem: streamProblem } = useSkillReviewLive(api)
  const [settings, setSettings] = useState<ReviewSettings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const served = useRef<ReviewSettings | null>(null)

  useEffect(() => {
    served.current = frame?.settings ?? null
    setSettings(served.current)
  }, [frame])

  const update = useCallback((patch: ReviewSettingsPatch) => {
    setSettings((current) => (current === null ? current : { ...current, ...patch }))
    setError(null)
    api.skillReview.updateSettings(patch).then(setSettings, (failure: unknown) => {
      setError(message(failure))
      setSettings(served.current)
    })
  }, [api])

  return { settings, frame, error, streamProblem, update }
}
