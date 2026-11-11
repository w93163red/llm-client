export type PluginState = 'installed' | 'starting' | 'active' | 'failed' | 'disabled'

export const PLUGIN_TRANSITIONS = {
  installed: ['starting', 'failed', 'disabled'],
  starting: ['active', 'failed'],
  active: [],
  failed: [],
  disabled: [],
} as const satisfies Record<PluginState, readonly PluginState[]>

export function canTransition(from: PluginState, to: PluginState): boolean {
  const allowed: readonly PluginState[] = PLUGIN_TRANSITIONS[from]
  return allowed.includes(to)
}
