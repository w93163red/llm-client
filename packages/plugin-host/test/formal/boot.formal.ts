import fc from 'fast-check'
import { describe, it } from 'vitest'
import { DISPOSE_DEADLINE_MS, pluginName, runScenario, scenario, SERVICES } from './scenario.ts'
import type { Run, Scenario, Service, Snapshot, Spec } from './scenario.ts'

const NUM_RUNS = Number(process.env['MISHU_FORMAL_RUNS'] ?? '400')

type Check = (run: Run) => readonly string[]

function holds(check: Check, counterexample?: Scenario) {
  return async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async (input) => {
        const violations = check(await runScenario(input))
        if (violations.length > 0) throw new Error(violations.join('\n'))
      }),
      { numRuns: NUM_RUNS, examples: counterexample === undefined ? [] : [[counterexample]] },
    )
  }
}

const names = (run: Run) => run.scenario.plugins.map((_, i) => pluginName(i))

const specOf = (run: Run, name: string): Spec => {
  const found = run.scenario.plugins[names(run).indexOf(name)]
  if (found === undefined) throw new Error(`no spec for ${name}`)
  return found
}

const stateIn = (snapshot: Snapshot, name: string) => snapshot.statuses.get(name)?.state

const accepted = (run: Run, name: string, kind: 'provide' | 'contribute' | 'effect') =>
  run.calls.filter((c) => c.plugin === name && c.outcome === 'accepted' && c.step.kind === kind)

const provided = (run: Run, name: string, s: Service) =>
  accepted(run, name, 'provide').some((c) => c.step.kind === 'provide' && c.step.service === s)

const activeProviders = (run: Run, s: Service) => names(run).filter((n) => stateIn(run.booted, n) === 'active' && provided(run, n, s))

const order: Check = (run) =>
  names(run).flatMap((name) => {
    if (stateIn(run.booted, name) !== 'active') return []
    const startedAt = run.applied.indexOf(name)
    const unmet = specOf(run, name).inject.filter(
      (s) => !activeProviders(run, s).some((provider) => provider !== name && run.applied.indexOf(provider) < startedAt),
    )
    const foreign = run.calls.filter((c) => c.plugin === name && c.step.kind === 'use' && c.owner !== undefined && stateIn(run.booted, c.owner) !== 'active')
    return [
      ...unmet.map((s) => `${name} is active and injects ${s}, but no active plugin that started before it provided ${s}`),
      ...foreign.map((c) => `${name} used ${c.step.kind === 'use' ? c.step.service : ''} from ${c.owner ?? ''}, which is not active`),
    ]
  })

const containment: Check = (run) =>
  names(run).flatMap((name) => {
    const status = run.booted.statuses.get(name)
    if (status?.state !== 'failed' || status.error.code !== 'missing-service') return []
    const lacking = specOf(run, name).inject.filter((s) => activeProviders(run, s).length === 0)
    if (lacking.length > 0) return []
    const by = specOf(run, name).inject.map((s) => `${s} by ${activeProviders(run, s).join('+')}`)
    return [`${name} failed missing-service, yet every service it injects has an active provider (${by.join(', ')})`]
  })

const soleDeclarers: Check = (run) => {
  const declarers = (s: Service) => run.scenario.plugins.filter((p) => p.provides.includes(s)).length
  return SERVICES.every((s) => declarers(s) <= 1) ? containment(run) : []
}

const COMPATIBLE = new Set([undefined, '1.0'])

const blame: Check = (run) =>
  names(run).flatMap((name) => {
    const status = run.booted.statuses.get(name)
    const spec = specOf(run, name)
    const disabledBySafeMode = run.scenario.safeMode && !spec.essential
    const reached = run.reached.get(name)
    const out: string[] = []
    if (status === undefined) return [`${name} has no status`]
    if (disabledBySafeMode !== (status.state === 'disabled')) out.push(`${name} is ${status.state}; safe mode ${String(run.scenario.safeMode)}, essential ${String(spec.essential)}`)
    if (status.state === 'disabled' && run.applied.includes(name)) out.push(`${name} is disabled, yet its apply ran`)
    if (status.state === 'installed' || status.state === 'starting') out.push(`${name} is still ${status.state} after boot`)
    if (status.state === 'active' && reached !== 'return') out.push(`${name} is active, but its apply ended with ${reached ?? 'nothing'}`)
    const incompatible = !COMPATIBLE.has(spec.minHostApi)
    const hostApiFailure = status.state === 'failed' && (status.error.code === 'host-too-old' || status.error.code === 'host-api-unsupported')
    if (!disabledBySafeMode && incompatible !== hostApiFailure) out.push(`${name} needs host API ${spec.minHostApi ?? 'any'} and ends ${status.state}`)
    if (status.state === 'failed' && status.error.code === 'apply-failed' && reached !== 'throw') out.push(`${name} failed apply-failed, but its apply did not throw`)
    if (status.state === 'failed' && status.error.code === 'apply-timeout' && reached !== 'hang') out.push(`${name} failed apply-timeout, but its apply did not hang`)
    return out
  })

const isActive = (snapshot: Snapshot, name: string) => stateIn(snapshot, name) === 'active'

type Phase = 'booted' | 'settled' | 'disposed'

const rollback: Check = (run) =>
  (['booted', 'settled'] as const).flatMap((phase) => {
    const snapshot = run[phase]
    return [
      ...snapshot.slotOwners.filter((e) => !isActive(snapshot, e.plugin)).map((e) => `${phase}: ${e.plugin} is ${stateIn(snapshot, e.plugin) ?? '?'} but its slot entry ${e.id} is still listed`),
      ...SERVICES.flatMap((s) => {
        const owner = snapshot.services.get(s)
        return owner !== undefined && !isActive(snapshot, owner) ? [`${phase}: ${owner} is ${stateIn(snapshot, owner) ?? '?'} but host.service(${s}) still returns its value`] : []
      }),
    ]
  })

const effects: Check = (run) =>
  (['booted', 'settled', 'disposed'] as const satisfies readonly Phase[]).flatMap((phase) =>
    names(run)
      .filter((n) => !isActive(run.booted, n) && (run[phase].live.get(n) ?? 0) > 0)
      .map((n) => `${phase}: ${n} is ${stateIn(run.booted, n) ?? '?'} but ${String(run[phase].live.get(n))} of its effects are still set up`),
  )

function intact(run: Run, phase: 'booted' | 'settled'): string[] {
  const snapshot = run[phase]
  return names(run)
    .filter((n) => isActive(snapshot, n))
    .flatMap((n) => {
      const out: string[] = []
      const slots = snapshot.slotOwners.filter((e) => e.plugin === n).length
      const contributed = accepted(run, n, 'contribute').length
      if (slots !== contributed) out.push(`${phase}: active ${n} contributed ${String(contributed)} slot entries, ${String(slots)} are listed`)
      const effects = accepted(run, n, 'effect').length
      const live = snapshot.live.get(n) ?? 0
      if (live !== effects) out.push(`${phase}: active ${n} set up ${String(effects)} effects, ${String(live)} are live`)
      for (const s of SERVICES) {
        if (provided(run, n, s) && snapshot.services.get(s) !== n) out.push(`${phase}: active ${n} provided ${s}, host.service(${s}) returns ${snapshot.services.get(s) ?? 'nothing'}`)
      }
      return out
    })
}

const isolation: Check = (run) => [
  ...intact(run, 'booted'),
  ...intact(run, 'settled'),
  ...names(run)
    .filter((n) => stateIn(run.booted, n) !== stateIn(run.settled, n))
    .map((n) => `${n} went from ${stateIn(run.booted, n) ?? '?'} to ${stateIn(run.settled, n) ?? '?'} after boot`),
]

const shutdown: Check = (run) => (run.disposeReturned ? [] : [`host.dispose() did not return within ${String(DISPOSE_DEADLINE_MS)} ms`])

const teardown: Check = (run) =>
  run.disposeReturned
    ? [
        ...run.disposed.slotOwners.map((e) => `after dispose: ${e.plugin}'s slot entry ${e.id} is still listed`),
        ...SERVICES.filter((s) => run.disposed.services.get(s) !== undefined).map((s) => `after dispose: host.service(${s}) still returns ${run.disposed.services.get(s) ?? ''}'s value`),
        ...names(run)
          .filter((n) => isActive(run.booted, n) && (run.disposed.live.get(n) ?? 0) > 0)
          .map((n) => `after dispose: ${String(run.disposed.live.get(n))} effects of ${n}, which was active, are still set up`),
      ]
    : []

const gate: Check = (run) =>
  run.calls
    .filter((c) => c.outcome === 'accepted')
    .flatMap((c) => {
      const spec = specOf(run, c.plugin)
      if (c.afterFailure) return [`${c.plugin} called ${c.step.kind} after it failed, and the host accepted it`]
      if (c.step.kind === 'provide' && !spec.provides.includes(c.step.service)) return [`${c.plugin} provided ${c.step.service} without declaring it in provides`]
      if (c.step.kind === 'use' && !spec.inject.includes(c.step.service)) return [`${c.plugin} used ${c.step.service} without declaring it in inject`]
      return []
    })

const plugin = (overrides: Partial<Spec>): Spec => ({
  essential: false,
  minHostApi: undefined,
  provides: [],
  inject: [],
  steps: [],
  ending: { kind: 'return' },
  ...overrides,
})

const hangsForever = { kind: 'hang', release: { kind: 'never' }, then: [] } as const

const F1_DISPOSE_HANGS: Scenario = {
  safeMode: false,
  plugins: [
    plugin({ provides: ['alpha'], steps: [{ kind: 'provide', service: 'alpha' }] }),
    plugin({ inject: ['alpha'], ending: hangsForever }),
  ],
}

const F2_TIMED_OUT_EFFECT_STAYS: Scenario = {
  safeMode: false,
  plugins: [plugin({ steps: [{ kind: 'effect' }], ending: hangsForever })],
}

const F3_LAST_DECLARER_ONLY: Scenario = {
  safeMode: false,
  plugins: [
    plugin({ provides: ['beta'], inject: ['alpha'], steps: [{ kind: 'provide', service: 'beta' }] }),
    plugin({ provides: ['beta'], inject: ['beta'], steps: [{ kind: 'provide', service: 'beta' }] }),
    plugin({ provides: ['alpha'], steps: [{ kind: 'provide', service: 'alpha' }] }),
  ],
}

describe('PluginHost.boot over every generated plugin set', { timeout: 600_000 }, () => {
  it('order: an active plugin started after an active provider of every service it injects', holds(order))
  it('sole-provider: when each service has at most one declarer, missing-service fails a plugin only when no active plugin provides what it injects', holds(soleDeclarers))
  it('blame: every end state has its cause in the plugin itself or in safe mode', holds(blame))
  it('rollback: a plugin that is not active has no slot entry and no service', holds(rollback))
  it("isolation: one plugin's failure or late return leaves every active plugin's registrations intact", holds(isolation))
  it('teardown: after host.dispose no slot entry, service or effect of an active plugin remains', holds(teardown))
  it('gate: the host refuses provide or use of an undeclared service, and every call after failure', holds(gate))
  it.fails('FINDING F1 shutdown: host.dispose returns', holds(shutdown, F1_DISPOSE_HANGS))
  it.fails('FINDING F2 effects: a plugin that is not active has no live effect', holds(effects, F2_TIMED_OUT_EFFECT_STAYS))
  it.fails('FINDING F3 containment: missing-service fails a plugin only when no active plugin provides what it injects', holds(containment, F3_LAST_DECLARER_ONLY))
})
