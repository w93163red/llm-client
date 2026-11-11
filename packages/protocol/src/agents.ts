import { z } from 'zod'

export const AgentId = z.enum(['claude', 'codex', 'opencode', 'dsh', 'fake'])
export type AgentId = z.infer<typeof AgentId>

// ACP offers two levers for "ask before writing": a session mode or a config option.
// Some agents expose neither; their own config files decide (OpenCode `permission.edit`).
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
})
export type AgentCapabilities = z.infer<typeof AgentCapabilities>

export const AgentRegistryEntry = z.object({
  id: AgentId,
  command: z.string().min(1),
  args: z.array(z.string()),
  // A trailing `*` drops every variable with that prefix (`CLAUDE_CODE_*`).
  envDrop: z.array(z.string().min(1)),
  env: z.record(z.string(), z.string()).optional(),
  strictMode: StrictMode,
  capabilities: AgentCapabilities.optional(),
})
export type AgentRegistryEntry = z.infer<typeof AgentRegistryEntry>
