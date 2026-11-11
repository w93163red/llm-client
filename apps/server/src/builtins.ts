import { acpRuntime } from '@mishu/acp-runtime'
import { agentComms } from '@mishu/agent-comms'
import type { BuiltinRegistry } from '@mishu/plugin-host'

export function builtins(options: { dataDir: string; env: NodeJS.ProcessEnv }): BuiltinRegistry {
  return { 'acp-runtime': acpRuntime(options), 'agent-comms': agentComms() }
}
