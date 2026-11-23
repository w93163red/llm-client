import { useEffect, useState } from 'react'
import type { SlotEntryView, SlotName } from '@mishu/protocol'
import type { Api } from '../api/client.ts'

const key = (entry: SlotEntryView) => `${entry.plugin}/${entry.id}`

export interface SlotState {
  readonly entries: readonly SlotEntryView[]
  readonly loaded: boolean
}

export function useSlotState(api: Api, name: SlotName, builtins: readonly SlotEntryView[]): SlotState {
  const [state, setState] = useState<SlotState>({ entries: builtins, loaded: false })
  useEffect(() => {
    let current = true
    let latest = 0
    const read = () => {
      const turn = ++latest
      api.slot(name).then(
        (served) => {
          if (current && turn === latest) setState({ entries: [...builtins, ...served.filter((entry) => !builtins.some((own) => key(own) === key(entry)))], loaded: true })
        },
        () => { if (current && turn === latest) setState({ entries: builtins, loaded: true }) },
      )
    }
    read()
    const stop = api.plugins.watch({ onState: read, onProblem: () => undefined })
    return () => {
      current = false
      stop()
    }
  }, [api, name, builtins])
  return state
}

export function useSlot(api: Api, name: SlotName, builtins: readonly SlotEntryView[]): readonly SlotEntryView[] {
  return useSlotState(api, name, builtins).entries
}
