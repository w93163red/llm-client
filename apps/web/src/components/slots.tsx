import type { ComponentType } from 'react'
import type { SlotEntryView } from '@mishu/protocol'
import { BridgeWidget } from './BridgeWidget.tsx'

export const slotKey = (entry: Pick<SlotEntryView, 'plugin' | 'id'>) => `${entry.plugin}/${entry.id}`

export const BUILTIN_PANEL_TABS: readonly SlotEntryView[] = [
  { plugin: 'core', id: 'agents', order: -1, payload: { label: 'Work' } },
  { plugin: 'core', id: 'shells', order: 0, payload: { label: 'Shells' } },
  { plugin: 'core', id: 'review', order: 1, payload: { label: 'Review' } },
  { plugin: 'core', id: 'files', order: 2, payload: { label: 'Files' } },
]

export const PDF_TAB_KEY = 'writing/pdf'

export const UPLOAD_PDF_TAB: SlotEntryView = { plugin: 'writing', id: 'pdf', order: 4, payload: { label: 'PDF' } }

const WIDGETS: Readonly<Record<string, ComponentType>> = {
  'agent-comms/bridge': BridgeWidget,
}

export function WidgetSlot({ entries }: { entries: readonly SlotEntryView[] }) {
  return entries.map((entry) => {
    const View = WIDGETS[slotKey(entry)]
    return View === undefined ? null : <View key={slotKey(entry)} />
  })
}
