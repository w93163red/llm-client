import { isLoopbackBind } from './loopback.ts'

export interface BindFacts {
  readonly host: string
  readonly hasPassword: boolean
  readonly openNetwork: boolean
  readonly publicUrls: number
}

export function bindProblem(facts: BindFacts): string | null {
  if (facts.hasPassword || isLoopbackBind(facts.host)) return null
  if (!facts.openNetwork) {
    return `Mishu would listen on ${facts.host} without a password. Anyone who can reach it could run code as you. Set MISHU_PASSWORD or MISHU_HASHED_PASSWORD, listen on 127.0.0.1, or set MISHU_AUTH=none together with MISHU_PUBLIC_URL if something in front of Mishu already signs people in.`
  }
  return facts.publicUrls === 0
    ? `MISHU_AUTH=none on ${facts.host} also needs MISHU_PUBLIC_URL, the address people use to reach Mishu through whatever signs them in. Without it Mishu cannot tell a real request from a DNS-rebinding page.`
    : null
}

export function isOpenNetwork(facts: Pick<BindFacts, 'hasPassword' | 'openNetwork' | 'publicUrls'>): boolean {
  return !facts.hasPassword && facts.openNetwork && facts.publicUrls > 0
}

export type TerminalAccess = 'switched-off' | 'signed-in-only' | 'open-network' | 'closed-network' | 'loopback-only'

export function terminalAccess(facts: { readonly host: string; readonly hasPassword: boolean; readonly enabled: boolean; readonly openNetwork: boolean }): TerminalAccess {
  if (!facts.enabled) return 'switched-off'
  if (facts.hasPassword) return 'signed-in-only'
  if (facts.openNetwork) return 'open-network'
  return isLoopbackBind(facts.host) ? 'loopback-only' : 'closed-network'
}
