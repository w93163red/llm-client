import { acpRuntime } from '@mishu/acp-runtime'
import type { BuiltinRegistry } from '@mishu/plugin-host'
import { skillReview } from '@mishu/skill-review'

export function builtins(options: { dataDir: string; env: NodeJS.ProcessEnv }): BuiltinRegistry {
  return { 'acp-runtime': acpRuntime(options), 'skill-review': skillReview(options) }
}
