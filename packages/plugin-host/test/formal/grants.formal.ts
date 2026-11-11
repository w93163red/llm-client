import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { parsePluginManifest } from '@mishu/plugin-host'
import type { Grants } from '@mishu/protocol'

const NUM_RUNS = Number(process.env['MISHU_FORMAL_RUNS'] ?? '400') * 20

const GATE_RANK = { card: 0, human: 1 } as const

const grants: fc.Arbitrary<Grants> = fc.record(
  {
    tabs: fc.array(fc.record({ origin: fc.constantFrom('a.test', 'b.test'), methods: fc.subarray(['get', 'list', 'send']) }), { maxLength: 3 }),
    kube: fc.record({ contexts: fc.subarray(['dev', 'prod']), write: fc.boolean() }),
    writes: fc.array(
      fc.record({ system: fc.constantFrom('git', 'mail'), name: fc.constantFrom('push', 'send'), gate: fc.constantFrom('card' as const, 'human' as const) }),
      { maxLength: 3 },
    ),
    human: fc.boolean(),
  },
  { requiredKeys: [] },
)

type Path = readonly (string | number)[]

function firstOutside(asked: Grants, caps: Grants): Path | null {
  for (const [i, tab] of (asked.tabs ?? []).entries()) {
    const sameOrigin = (caps.tabs ?? []).filter((cap) => cap.origin === tab.origin)
    if (sameOrigin.length === 0) return ['tabs', i, 'origin']
    const j = tab.methods.findIndex((method) => !sameOrigin.some((cap) => cap.methods.includes(method)))
    if (j !== -1) return ['tabs', i, 'methods', j]
  }
  if (asked.kube) {
    if (!caps.kube) return ['kube']
    const capKube = caps.kube
    const j = asked.kube.contexts.findIndex((context) => !capKube.contexts.includes(context))
    if (j !== -1) return ['kube', 'contexts', j]
    if (asked.kube.write && !capKube.write) return ['kube', 'write']
  }
  for (const [i, write] of (asked.writes ?? []).entries()) {
    const sameTarget = (caps.writes ?? []).filter((cap) => cap.system === write.system && cap.name === write.name)
    if (sameTarget.length === 0) return ['writes', i]
    if (!sameTarget.some((cap) => GATE_RANK[write.gate] >= GATE_RANK[cap.gate])) return ['writes', i, 'gate']
  }
  if (asked.human === true && caps.human !== true) return ['human']
  return null
}

const F4_DUPLICATE_WRITE_CAPS: Grants = {
  writes: [
    { system: 'mail', name: 'push', gate: 'human' },
    { system: 'mail', name: 'push', gate: 'card' },
  ],
}

const manifest = (asked: Grants) => ({
  name: 'granted',
  version: '1.0.0',
  mishu: { manifestVersion: 1, bundle: { patch: './patch.json' }, grants: asked },
})

describe('parsePluginManifest grant caps over every generated grants and caps', () => {
  it('soundness: it never accepts a grant that no cap allows', () => {
    fc.assert(
      fc.property(grants, grants, (asked, caps) => {
        if (firstOutside(asked, caps) !== null) expect(parsePluginManifest(manifest(asked), caps).kind).toBe('invalid-manifest')
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it.fails('FINDING F4 exactness: it accepts every grant some cap allows, and names the first grant no cap allows', () => {
    fc.assert(
      fc.property(grants, grants, (asked, caps) => {
        const outside = firstOutside(asked, caps)
        const result = parsePluginManifest(manifest(asked), caps)
        if (outside === null) expect(result).toMatchObject({ kind: 'ok' })
        else expect(result).toEqual({ kind: 'invalid-manifest', path: ['mishu', 'grants', ...outside].join('.'), message: "exceeds the profile's grant caps" })
      }),
      { numRuns: NUM_RUNS, examples: [[{ writes: [{ system: 'mail', name: 'push', gate: 'card' }] }, F4_DUPLICATE_WRITE_CAPS]] },
    )
  })
})
