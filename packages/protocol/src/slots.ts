import { z } from 'zod'

const label = z.string().min(1).max(60)

export const RailBadge = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('count'), value: z.number().int().positive() }),
  z.object({ kind: z.literal('dot') }),
  z.object({ kind: z.literal('dim') }),
])
export type RailBadge = z.infer<typeof RailBadge>

export const SLOTS = {
  'shell.overlay': z.object({}),
  'panel.tab': z.object({ label, widthRem: z.number().positive().optional(), visibleFor: z.literal('team').optional() }),
  'sessions.widget': z.object({}),
  'settings.section': z.looseObject({}),
  'rail.entry': z.object({ label, icon: z.string().min(1), badge: RailBadge.optional() }),
  'sidebar.tab': z.object({ label }),
  'agents.view': z.object({ label, takes: z.literal('list').optional() }),
  'sessions.children': z.object({ opens: z.string().min(1) }),
} as const

export type SlotName = keyof typeof SLOTS
export type SlotPayload<S extends SlotName> = z.infer<(typeof SLOTS)[S]>

export function isSlotName(value: string): value is SlotName {
  return Object.hasOwn(SLOTS, value)
}
