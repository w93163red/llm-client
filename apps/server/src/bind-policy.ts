import { isLoopbackBind } from './loopback.ts'

export interface BindFacts {
  readonly host: string
  readonly hasPassword: boolean
  readonly openNetwork: boolean
}

export function isUnsafeBind(facts: BindFacts): boolean {
  return !facts.hasPassword && !facts.openNetwork && !isLoopbackBind(facts.host)
}

export type TerminalAccess = 'switched-off' | 'signed-in-only' | 'closed-network' | 'loopback-only'

export function terminalAccess(facts: { readonly host: string; readonly hasPassword: boolean; readonly enabled: boolean }): TerminalAccess {
  if (!facts.enabled) return 'switched-off'
  if (facts.hasPassword) return 'signed-in-only'
  return isLoopbackBind(facts.host) ? 'loopback-only' : 'closed-network'
}
