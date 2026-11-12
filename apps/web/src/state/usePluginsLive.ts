import { useEffect, useState } from 'react'
import type { PluginsFrame } from '@mishu/protocol'
import type { PluginsApi } from '../api/plugins.ts'

interface LivePlugins {
  readonly value: PluginsFrame | null
  readonly problem: string | null
}

export function usePluginsLive(api: PluginsApi): LivePlugins {
  const [value, setValue] = useState<PluginsFrame | null>(null)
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
