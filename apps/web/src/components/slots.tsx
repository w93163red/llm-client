import type { SlotEntryView } from '@mishu/protocol'

export const slotKey = (entry: Pick<SlotEntryView, 'plugin' | 'id'>) => `${entry.plugin}/${entry.id}`

export const BUILTIN_PANEL_TABS: readonly SlotEntryView[] = [
  { plugin: 'core', id: 'agents', order: -1, payload: { label: 'Work' } },
  { plugin: 'core', id: 'shells', order: 0, payload: { label: 'Shells' } },
  { plugin: 'core', id: 'review', order: 1, payload: { label: 'Review' } },
  { plugin: 'core', id: 'files', order: 2, payload: { label: 'Files' } },
]

export const PDF_TAB_KEY = 'writing/pdf'

export const UPLOAD_PDF_TAB: SlotEntryView = { plugin: 'writing', id: 'pdf', order: 4, payload: { label: 'PDF' } }
