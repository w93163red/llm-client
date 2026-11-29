import type { SlotEntryView } from '@mishu/protocol'

export const slotKey = (entry: Pick<SlotEntryView, 'plugin' | 'id'>) => `${entry.plugin}/${entry.id}`

export const WORK_TAB_KEY = 'core/agents'

export const BUILTIN_PANEL_TABS: readonly SlotEntryView[] = [
  { plugin: 'core', id: 'agents', order: -1, payload: { label: 'Work' } },
  { plugin: 'core', id: 'review', order: 1, payload: { label: 'Review' } },
  { plugin: 'core', id: 'files', order: 2, payload: { label: 'Files' } },
]

export const PREVIEW_TAB_KEY = 'writing/preview'

export const FALLBACK_PREVIEW_TAB: SlotEntryView = { plugin: 'writing', id: 'preview', order: 4, payload: { label: 'Preview' } }
