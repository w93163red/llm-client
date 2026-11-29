import { useEffect, useState } from 'react'
import type { PluginsApi } from '../api/plugins.ts'

const builtRevision: unknown = import.meta.env['VITE_MISHU_SOURCE_REVISION']

function hasDraft(): boolean {
  return Array.from(document.querySelectorAll('textarea')).some((field) => field.value !== '')
    || document.querySelector('[data-testid="attachment"], [role="dialog"]') !== null
}

export function useSourceReload(plugins: PluginsApi, canReload: boolean): void {
  const [current, setCurrent] = useState<string | undefined>()

  useEffect(() => {
    if (typeof builtRevision !== 'string') return
    return plugins.watch({
      onState: ({ server }) => { setCurrent(server.revision) },
      onProblem: () => undefined,
    })
  }, [plugins])

  useEffect(() => {
    if (current === undefined || current === builtRevision || !canReload) return
    const reload = () => {
      if (!hasDraft()) window.location.reload()
    }
    reload()
    const timer = setInterval(reload, 1000)
    return () => { clearInterval(timer) }
  }, [current, canReload])
}
