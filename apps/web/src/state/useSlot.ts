import { useEffect, useState } from 'react'
import type { SlotEntryView, SlotName } from '@mishu/protocol'
import type { Api } from '../api/client.ts'

const key = (entry: SlotEntryView) => `${entry.plugin}/${entry.id}`

export function useSlot(api: Api, name: SlotName, builtins: readonly SlotEntryView[]): readonly SlotEntryView[] {
  const [entries, setEntries] = useState<readonly SlotEntryView[]>(builtins)
  useEffect(() => {
    let current = true
    api.slot(name).then(
      (served) => {
        if (current) setEntries([...builtins, ...served.filter((entry) => !builtins.some((own) => key(own) === key(entry)))])
      },
      () => { if (current) setEntries(builtins) },
    )
    return () => { current = false }
  }, [api, name, builtins])
  return entries
}
