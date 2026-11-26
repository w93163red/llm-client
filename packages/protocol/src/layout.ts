import { z } from 'zod'

export const LAYOUT_IDS = ['sidebar', 'panel', 'active', 'terminal', 'peek', 'settingsNav', 'paperRuns'] as const

export const LayoutId = z.enum(LAYOUT_IDS)
export type LayoutId = z.infer<typeof LayoutId>

export const LayoutPx = z.number().int().min(1).max(10_000)

export const LayoutSizes = z.partialRecord(LayoutId, LayoutPx)
export type LayoutSizes = z.infer<typeof LayoutSizes>

export const LayoutResponse = z.object({ sizes: LayoutSizes })
export type LayoutResponse = z.infer<typeof LayoutResponse>

export const LayoutPatchRequest = z.object({ id: LayoutId, size: LayoutPx.nullable() })
export type LayoutPatchRequest = z.infer<typeof LayoutPatchRequest>
