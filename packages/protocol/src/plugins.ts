import { z } from 'zod'
import { Grants } from './manifest.ts'
import { AbsolutePath, IsoTime } from './session.ts'

export const PluginState = z.enum(['installed', 'starting', 'active', 'stopping', 'failed', 'disabled', 'removed'])
export type PluginState = z.infer<typeof PluginState>

export const PluginDisabledReason = z.enum(['safe-mode', 'user', 'config-unreadable'])
export type PluginDisabledReason = z.infer<typeof PluginDisabledReason>

export const PluginView = z.object({
  name: z.string(),
  source: z.enum(['builtin', 'local']),
  path: z.string().optional(),
  version: z.string().optional(),
  description: z.string().optional(),
  essential: z.boolean(),
  state: PluginState,
  error: z.object({ code: z.string(), message: z.string() }).optional(),
  disabledReason: PluginDisabledReason.optional(),
  provides: z.array(z.string()),
  injects: z.array(z.string()),
  dependents: z.array(z.string()),
  grants: Grants.optional(),
})
export type PluginView = z.infer<typeof PluginView>

export const PluginsResponse = z.object({
  plugins: z.array(PluginView),
  configError: z.string().optional(),
  warnings: z.array(z.string()),
})
export type PluginsResponse = z.infer<typeof PluginsResponse>

export const PluginToggleRequest = z.object({ cascade: z.boolean().optional() })
export type PluginToggleRequest = z.infer<typeof PluginToggleRequest>

export const AddPluginRequest = z.object({ path: AbsolutePath })
export type AddPluginRequest = z.infer<typeof AddPluginRequest>

export const PluginsFile = z.object({
  version: z.literal(1),
  disabled: z.array(z.string()),
  local: z.array(z.object({ name: z.string(), path: AbsolutePath, addedAt: IsoTime })),
})
export type PluginsFile = z.infer<typeof PluginsFile>
