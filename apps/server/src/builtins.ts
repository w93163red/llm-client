import { acpRuntime } from '@mishu/acp-runtime'
import { agentComms } from '@mishu/agent-comms'
import type { BuiltinRegistry } from '@mishu/plugin-host'
import { skillReview } from '@mishu/skill-review'

export function builtins(options: { dataDir: string; env: NodeJS.ProcessEnv }): BuiltinRegistry {
  return { 'acp-runtime': acpRuntime(options), 'agent-comms': agentComms({ dataDir: options.dataDir }), 'skill-review': skillReview(options) }
}
