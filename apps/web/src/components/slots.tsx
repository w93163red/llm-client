import type { ComponentType } from 'react'
import type { SlotContribution } from '../api/types.ts'
import { BridgeWidget } from './BridgeWidget.tsx'

export const slotKey = (entry: Pick<SlotContribution, 'plugin' | 'id'>) => `${entry.plugin}/${entry.id}`

export const FALLBACK_WIDGETS: readonly SlotContribution[] = [{ plugin: 'agent-comms', id: 'bridge', payload: {} }]

const WIDGETS: Readonly<Record<string, ComponentType>> = {
  'agent-comms/bridge': BridgeWidget,
}

export function WidgetSlot({ entries }: { entries: readonly SlotContribution[] }) {
  return entries.map((entry) => {
    const View = WIDGETS[slotKey(entry)]
    return View === undefined ? null : <View key={slotKey(entry)} />
  })
}
