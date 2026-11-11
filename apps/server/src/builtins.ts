import { acpRuntime } from '@mishu/acp-runtime'
import type { BuiltinRegistry } from '@mishu/plugin-host'

export function builtins(options: { dataDir: string; env: NodeJS.ProcessEnv }): BuiltinRegistry {
  return { 'acp-runtime': acpRuntime(options) }
}
