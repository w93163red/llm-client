import { useCallback, useEffect, useState } from 'react'
import type { Api } from '../../api/client.ts'
import type { ReviewSettings, ReviewSettingsPatch } from '../../api/skill-review.ts'

export interface SkillReviewSettingsState {
  readonly settings: ReviewSettings | null
  readonly error: string | null
  readonly update: (patch: ReviewSettingsPatch) => void
}

const message = (failure: unknown) => (failure instanceof Error ? failure.message : 'The change could not be saved.')

export function useSkillReviewSettings(api: Api): SkillReviewSettingsState {
  const [settings, setSettings] = useState<ReviewSettings | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    api.skillReview.settings().then(
      (loaded) => { if (live) setSettings(loaded) },
      (failure: unknown) => { if (live) setError(message(failure)) },
    )
    return () => { live = false }
  }, [api])

  const update = useCallback((patch: ReviewSettingsPatch) => {
    setSettings((current) => (current === null ? current : { ...current, ...patch }))
    setError(null)
    api.skillReview.updateSettings(patch).then(
      setSettings,
      (failure: unknown) => {
        setError(message(failure))
        api.skillReview.settings().then(setSettings, () => undefined)
      },
    )
  }, [api])

  return { settings, error, update }
}
