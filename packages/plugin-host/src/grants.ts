import type { Grants } from '@mishu/protocol'

type Path = readonly (string | number)[]

const GATE_STRICTNESS = { card: 0, human: 1 } as const

// Returns the path, relative to `grants`, of the first request the caps do not cover.
export function firstGrantOutsideCaps(grants: Grants, caps: Grants): Path | null {
  for (const [i, tab] of (grants.tabs ?? []).entries()) {
    const capsForOrigin = (caps.tabs ?? []).filter((cap) => cap.origin === tab.origin)
    if (capsForOrigin.length === 0) return ['tabs', i, 'origin']
    const allowed = new Set(capsForOrigin.flatMap((cap) => cap.methods))
    const j = tab.methods.findIndex((method) => !allowed.has(method))
    if (j !== -1) return ['tabs', i, 'methods', j]
  }

  if (grants.kube) {
    if (!caps.kube) return ['kube']
    const capContexts = new Set(caps.kube.contexts)
    const j = grants.kube.contexts.findIndex((context) => !capContexts.has(context))
    if (j !== -1) return ['kube', 'contexts', j]
    if (grants.kube.write && !caps.kube.write) return ['kube', 'write']
  }

  for (const [i, write] of (grants.writes ?? []).entries()) {
    const cap = (caps.writes ?? []).find((c) => c.system === write.system && c.name === write.name)
    if (!cap) return ['writes', i]
    if (GATE_STRICTNESS[write.gate] < GATE_STRICTNESS[cap.gate]) return ['writes', i, 'gate']
  }

  if (grants.human === true && caps.human !== true) return ['human']
  return null
}
