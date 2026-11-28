import { z } from 'zod'

export const AgentId = z.enum(['claude', 'codex', 'opencode', 'dsh', 'pi', 'fake'])
export type AgentId = z.infer<typeof AgentId>

export const StrictMode = z.discriminatedUnion('via', [
  z.object({ via: z.literal('session-mode'), modeId: z.string().min(1) }),
  z.object({ via: z.literal('config-option'), optionId: z.string().min(1), value: z.string().min(1) }),
  z.object({ via: z.literal('agent-config') }),
])
export type StrictMode = z.infer<typeof StrictMode>

export const AgentCapabilities = z.looseObject({
  loadSession: z.boolean().optional(),
  promptCapabilities: z
    .looseObject({
      image: z.boolean().optional(),
      audio: z.boolean().optional(),
      embeddedContext: z.boolean().optional(),
    })
    .optional(),
  mcpCapabilities: z
    .looseObject({
      http: z.boolean().optional(),
      sse: z.boolean().optional(),
    })
    .optional(),
  sessionCapabilities: z.looseObject({ fork: z.unknown().optional(), additionalDirectories: z.unknown().optional(), list: z.unknown().optional(), resume: z.unknown().optional() }).optional(),
  steering: z.boolean().optional(),
})
export type AgentCapabilities = z.infer<typeof AgentCapabilities>

export function supportsSteering(capabilities: AgentCapabilities | undefined): boolean {
  return capabilities?.steering === true
}

export function supportsFork(capabilities: AgentCapabilities | undefined): boolean {
  const fork = capabilities?.sessionCapabilities?.fork
  return fork !== undefined && fork !== null
}

export function supportsList(capabilities: AgentCapabilities | undefined): boolean {
  const list = capabilities?.sessionCapabilities?.list
  return list !== undefined && list !== null
}

export function supportsAdditionalDirectories(capabilities: AgentCapabilities | undefined): boolean {
  const directories = capabilities?.sessionCapabilities?.additionalDirectories
  return directories !== undefined && directories !== null
}

export const AgentRegistryEntry = z.object({
  id: AgentId,
  command: z.string().min(1),
  args: z.array(z.string()),
  envDropPatterns: z.array(z.string().min(1)),
  env: z.record(z.string(), z.string()).optional(),
  strictMode: StrictMode,
  capabilities: AgentCapabilities.optional(),
})
export type AgentRegistryEntry = z.infer<typeof AgentRegistryEntry>
