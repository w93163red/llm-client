export type PluginState = 'installed' | 'starting' | 'active' | 'stopping' | 'failed' | 'disabled' | 'removed'

export const PLUGIN_TRANSITIONS = {
  installed: ['starting', 'failed', 'disabled', 'removed'],
  starting: ['active', 'failed'],
  active: ['stopping'],
  stopping: ['disabled', 'failed', 'removed'],
  failed: ['starting', 'failed', 'disabled', 'removed'],
  disabled: ['starting', 'failed', 'removed'],
  removed: [],
} as const satisfies Record<PluginState, readonly PluginState[]>

export function canTransition(from: PluginState, to: PluginState): boolean {
  const allowed: readonly PluginState[] = PLUGIN_TRANSITIONS[from]
  return allowed.includes(to)
}
