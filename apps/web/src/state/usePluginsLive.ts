import { useEffect, useState } from 'react'
import type { PluginsResponse } from '@mishu/protocol'
import type { PluginsApi } from '../api/plugins.ts'

export interface LivePlugins {
  readonly value: PluginsResponse | null
  readonly problem: string | null
}

export function usePluginsLive(api: PluginsApi): LivePlugins {
  const [value, setValue] = useState<PluginsResponse | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(
    () =>
      api.watch({
        onState: (state) => {
          setValue(state)
          setProblem(null)
        },
        onProblem: setProblem,
      }),
    [api],
  )
  return { value, problem }
}
