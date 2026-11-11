import { useEffect, useState } from 'react'
import type { SlotName } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import type { SlotContribution } from '../api/types.ts'

export function useSlot(api: Api, name: SlotName, fallback: readonly SlotContribution[]): readonly SlotContribution[] {
  const [entries, setEntries] = useState<readonly SlotContribution[]>(fallback)
  useEffect(() => {
    let current = true
    api.slot(name).then(
      (loaded) => { if (current) setEntries(loaded) },
      () => { if (current) setEntries(fallback) },
    )
    return () => { current = false }
  }, [api, name, fallback])
  return entries
}
