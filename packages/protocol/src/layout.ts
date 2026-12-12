import { z } from 'zod'

export const LAYOUT_IDS = ['sidebar', 'panel', 'active', 'terminal', 'peek', 'settingsNav', 'paperRuns'] as const

export const LayoutId = z.enum(LAYOUT_IDS)
export type LayoutId = z.infer<typeof LayoutId>

export const LayoutPx = z.number().int().min(1).max(10_000)

export const LayoutSizes = z.partialRecord(LayoutId, LayoutPx)
export type LayoutSizes = z.infer<typeof LayoutSizes>

export const SHELL_PANES = ['sidebar', 'panel'] as const

export const ShellPane = z.enum(SHELL_PANES)
export type ShellPane = z.infer<typeof ShellPane>

export const LayoutShown = z.partialRecord(ShellPane, z.boolean())
export type LayoutShown = z.infer<typeof LayoutShown>

export const LayoutResponse = z.object({ sizes: LayoutSizes, shown: LayoutShown.default({}) })
export type LayoutResponse = z.infer<typeof LayoutResponse>

export const LayoutSizePatch = z.object({ id: LayoutId, size: LayoutPx.nullable() })
export const LayoutShownPatch = z.object({ pane: ShellPane, shown: z.boolean() })
export const LayoutPatchRequest = z.union([LayoutSizePatch, LayoutShownPatch])
export type LayoutPatchRequest = z.infer<typeof LayoutPatchRequest>
