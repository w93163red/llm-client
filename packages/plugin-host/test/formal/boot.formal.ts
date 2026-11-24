import fc from 'fast-check'
import { describe, it } from 'vitest'
import { DISPOSE_DEADLINE_MS, pluginName, runScenario, scenario, SERVICES } from './scenario.ts'
import type { Run, Scenario, Service, SlotOwner, Snapshot, Spec } from './scenario.ts'

const NUM_RUNS = Number(process.env['MISHU_FORMAL_RUNS'] ?? '400')

type Check = (run: Run) => readonly string[]

function holds(check: Check, ...counterexamples: readonly Scenario[]) {
  return async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async (input) => {
        const violations = check(await runScenario(input))
        if (violations.length > 0) throw new Error(violations.join('\n'))
      }),
      { numRuns: NUM_RUNS, examples: counterexamples.map((example) => [example]) },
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

const ROLLED_BACK = new Set(['failed', 'disabled', 'removed'])

const rollback: Check = (run) => [
  ...run.slots.notices.flatMap((notice, i) =>
    notice.entries
      .filter((e) => ROLLED_BACK.has(notice.states.get(e.plugin) ?? ''))
      .map((e) => `slot notice ${String(i)}: ${e.plugin} is ${notice.states.get(e.plugin) ?? '?'} but a subscriber sees its slot entry ${e.id}`),
  ),
  ...(['booted', 'settled'] as const).flatMap((phase) => {
    const snapshot = run[phase]
    return [
      ...snapshot.slotOwners.filter((e) => !isActive(snapshot, e.plugin)).map((e) => `${phase}: ${e.plugin} is ${stateIn(snapshot, e.plugin) ?? '?'} but its slot entry ${e.id} is still listed`),
      ...SERVICES.flatMap((s) => {
        const owner = snapshot.services.get(s)
        return owner !== undefined && !isActive(snapshot, owner) ? [`${phase}: ${owner} is ${stateIn(snapshot, owner) ?? '?'} but host.service(${s}) still returns its value`] : []
      }),
    ]
  }),
]

const key = (e: SlotOwner) => `${e.plugin}/${e.id}`

const describeEntries = (entries: readonly SlotOwner[]) => `[${entries.map(key).join(', ')}]`

function oneChange(before: readonly SlotOwner[], after: readonly SlotOwner[]): boolean {
  const was = new Set(before.map(key))
  const now = new Set(after.map(key))
  const added = [...now].filter((k) => !was.has(k)).length
  const removed = [...was].filter((k) => !now.has(k)).length
  return added + removed === 1
}

const notify: Check = (run) => {
  const { initialRevision, notices } = run.slots
  return [
    ...notices.flatMap((notice, i) => {
      const previous = notices[i - 1]
      const out: string[] = []
      const expected = (previous?.revision ?? initialRevision) + 1
      if (notice.revision !== expected) out.push(`slot notice ${String(i)}: revision ${String(notice.revision)}, expected ${String(expected)}`)
      if (!oneChange(previous?.entries ?? [], notice.entries)) out.push(`slot notice ${String(i)}: a subscriber went from ${describeEntries(previous?.entries ?? [])} to ${describeEntries(notice.entries)}, not one entry added or removed`)
      return out
    }),
    ...(['booted', 'settled', 'disposed'] as const satisfies readonly Phase[]).flatMap((phase) => {
      const { slotOwners, slotsSeen } = run[phase]
      return describeEntries(slotOwners) === describeEntries(slotsSeen) ? [] : [`${phase}: the registry lists ${describeEntries(slotOwners)}, the last slot notice showed ${describeEntries(slotsSeen)}`]
    }),
    ...(run.disposeReturned
      ? [
          ...notices.slice(run.noticesAtDispose).map((notice) => `after dispose: a slot notice arrived when every hung apply woke, showing ${describeEntries(notice.entries)}`),
          ...run.afterWake.map((e) => `after dispose: ${key(e)} is listed once every hung apply woke`),
        ]
      : []),
  ]
}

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

const DISPOSE_BLOCKED_BY_HUNG_CONSUMER: Scenario = {
  safeMode: false,
  subscriberThrows: false,
  plugins: [
    plugin({ provides: ['alpha'], steps: [{ kind: 'provide', service: 'alpha' }] }),
    plugin({ inject: ['alpha'], ending: hangsForever }),
  ],
}

const EFFECT_OF_TIMED_OUT_PLUGIN: Scenario = {
  safeMode: false,
  subscriberThrows: false,
  plugins: [plugin({ steps: [{ kind: 'effect' }], ending: hangsForever })],
}

const WAIT_FOR_EVERY_DECLARER: Scenario = {
  safeMode: false,
  subscriberThrows: false,
  plugins: [
    plugin({ provides: ['beta'], inject: ['alpha'], steps: [{ kind: 'provide', service: 'beta' }] }),
    plugin({ provides: ['beta'], inject: ['beta'], steps: [{ kind: 'provide', service: 'beta' }] }),
    plugin({ provides: ['alpha'], steps: [{ kind: 'provide', service: 'alpha' }] }),
  ],
}

const CYCLE_BROKEN_AT_AN_ABSENT_SERVICE: Scenario = {
  safeMode: false,
  subscriberThrows: false,
  plugins: [
    plugin({ provides: ['beta'], steps: [{ kind: 'provide', service: 'beta' }] }),
    plugin({ provides: ['beta'], inject: ['alpha'] }),
    plugin({ provides: ['alpha'], inject: ['beta'], steps: [{ kind: 'provide', service: 'alpha' }] }),
  ],
}

const SUBSCRIBER_THROWS_ON_CONTRIBUTE: Scenario = {
  safeMode: false,
  subscriberThrows: true,
  plugins: [plugin({ steps: [{ kind: 'contribute' }] }), plugin({ steps: [{ kind: 'contribute' }], ending: { kind: 'throw' } })],
}

describe('PluginHost.boot over every generated plugin set', { timeout: 600_000 }, () => {
  it('order: an active plugin started after an active provider of every service it injects', holds(order))
  it('blame: every end state has its cause in the plugin itself or in safe mode', holds(blame))
  it('rollback: a plugin that is not active has no slot entry and no service, and no slot subscriber sees one', holds(rollback, SUBSCRIBER_THROWS_ON_CONTRIBUTE))
  it("isolation: one plugin's failure or late return leaves every active plugin's registrations intact", holds(isolation, SUBSCRIBER_THROWS_ON_CONTRIBUTE))
  it('notify: every slot change reaches subscribers once, in order, and none arrives after dispose', holds(notify))
  it('teardown: after host.dispose no slot entry, service or effect of an active plugin remains', holds(teardown))
  it('gate: the host refuses provide or use of an undeclared service, and every call after failure', holds(gate))
  it('shutdown: host.dispose returns', holds(shutdown, DISPOSE_BLOCKED_BY_HUNG_CONSUMER))
  it('effects: a plugin that is not active has no live effect', holds(effects, EFFECT_OF_TIMED_OUT_PLUGIN))
  it('containment: missing-service fails a plugin only when no active plugin provides what it injects', holds(containment, WAIT_FOR_EVERY_DECLARER, CYCLE_BROKEN_AT_AN_ABSENT_SERVICE))
})
