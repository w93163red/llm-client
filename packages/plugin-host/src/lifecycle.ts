import type { PluginState } from '@mishu/protocol'

export type { PluginState }

export type LifecycleState = PluginState | 'removed'

export const PLUGIN_TRANSITIONS = {
  installed: ['starting', 'failed', 'disabled', 'removed'],
  starting: ['active', 'failed'],
  active: ['stopping'],
  stopping: ['disabled', 'failed', 'removed'],
  failed: ['starting', 'failed', 'disabled', 'removed'],
  disabled: ['starting', 'failed', 'removed'],
  removed: [],
} as const satisfies Record<LifecycleState, readonly LifecycleState[]>

export function canTransition(from: LifecycleState, to: LifecycleState): boolean {
  const allowed: readonly LifecycleState[] = PLUGIN_TRANSITIONS[from]
  return allowed.includes(to)
}
