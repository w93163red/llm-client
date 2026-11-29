import { z } from 'zod'
import { Grants } from './manifest.ts'
import { AbsolutePath, IsoTime } from './session.ts'

export const PluginState = z.enum(['installed', 'starting', 'active', 'stopping', 'failed', 'disabled'])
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
  hungAttempts: z.number().int().min(0),
  grants: Grants.optional(),
})
export type PluginView = z.infer<typeof PluginView>

export const CrashLoop = z.object({ count: z.number().int().min(1), windowSeconds: z.number().int().min(1) })
export type CrashLoop = z.infer<typeof CrashLoop>

export const PluginsResponse = z.object({
  plugins: z.array(PluginView),
  safeMode: z.boolean(),
  crashLoop: CrashLoop.optional(),
  configError: z.string().optional(),
  warnings: z.array(z.string()),
})
export type PluginsResponse = z.infer<typeof PluginsResponse>

export const RestartSupport = z.enum(['shell', 'manual'])
export type RestartSupport = z.infer<typeof RestartSupport>

export const ServerInfo = z.object({
  id: z.string().min(1),
  restart: RestartSupport,
  revision: z.string().min(1).optional(),
  startCrashes: z.number().int().min(1).optional(),
})
export type ServerInfo = z.infer<typeof ServerInfo>

export const PluginsFrame = PluginsResponse.extend({ server: ServerInfo, slotsRevision: z.number().int().nonnegative().optional() })
export type PluginsFrame = z.infer<typeof PluginsFrame>

export const PluginToggleRequest = z.object({ cascade: z.boolean().optional(), confirmHung: z.boolean().optional() })
export type PluginToggleRequest = z.infer<typeof PluginToggleRequest>

export const SafeModeRequest = z.object({ on: z.boolean() })
export type SafeModeRequest = z.infer<typeof SafeModeRequest>

export const AddPluginRequest = z.object({ path: AbsolutePath })
export type AddPluginRequest = z.infer<typeof AddPluginRequest>

export const PluginsFile = z.object({
  version: z.literal(1),
  disabled: z.array(z.string()),
  local: z.array(z.object({ name: z.string(), path: AbsolutePath, addedAt: IsoTime })),
})
export type PluginsFile = z.infer<typeof PluginsFile>
