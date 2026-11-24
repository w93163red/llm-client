import fc from 'fast-check'
import { describe, it } from 'vitest'
import { opsScenario, runOps } from './ops.ts'
import type { Op, OpsRun, OpsScenario, OpSpec, PluginSnapshot, Snapshot, Step } from './ops.ts'

const NUM_RUNS = Math.max(1, Math.ceil(Number(process.env['MISHU_FORMAL_RUNS'] ?? '400') / 2))

type Check = (run: OpsRun) => readonly string[]

function holds(check: Check, ...counterexamples: readonly OpsScenario[]) {
  return async () => {
    await fc.assert(
      fc.asyncProperty(opsScenario, async (input) => {
        const violations = check(await runOps(input))
        if (violations.length > 0) throw new Error(violations.join('\n'))
      }),
      { numRuns: NUM_RUNS, examples: counterexamples.map((example) => [example]) },
    )
  }
}

const byName = (snapshot: Snapshot, name: string): PluginSnapshot | undefined => snapshot.find((p) => p.name === name)

function oracleDependents(snapshot: Snapshot, name: string): Set<string> {
  const target = byName(snapshot, name)
  if (target?.state !== 'active') return new Set()
  const gone = new Set([name])
  for (let grew = true; grew; ) {
    grew = false
    for (const plugin of snapshot) {
      if (plugin.state !== 'active' || gone.has(plugin.name)) continue
      const lost = plugin.injects.some((service) => {
        const providers = snapshot.filter((other) => other.state === 'active' && other.provides.includes(service))
        return providers.length > 0 && providers.every((provider) => gone.has(provider.name))
      })
      if (lost) {
        gone.add(plugin.name)
        grew = true
      }
    }
  }
  gone.delete(name)
  return gone
}

const dependency: Check = (run) =>
  run.events.flatMap((snapshot, i) =>
    snapshot
      .filter((p) => p.state === 'active')
      .flatMap((p) =>
        p.injects
          .filter((service) => !snapshot.some((other) => other.name !== p.name && other.state === 'active' && other.provides.includes(service)))
          .map((service) => `status change ${String(i)}: ${p.name} is active but no active plugin provides ${service}, which it needs`),
      ),
  )

const fibers: Check = (run) => [
  ...run.events.flatMap((snapshot, i) => snapshot.filter((p) => p.liveFibers > 1).map((p) => `status change ${String(i)}: ${p.name} has ${String(p.liveFibers)} live fibers`)),
  ...run.steps.flatMap((step, i) =>
    step.after
      .filter((p) => p.liveFibers !== (p.state === 'active' ? 1 : 0))
      .map((p) => `after step ${String(i)} (${step.op.kind} ${step.name}): ${p.name} is ${p.state} with ${String(p.liveFibers)} live fibers`),
  ),
  ...run.calls
    .filter((c) => c.accepted && (c.attempt !== c.latestAttempt || (c.state !== 'active' && c.state !== 'starting')))
    .map((c) => `${c.plugin} attempt ${String(c.attempt)} (latest ${String(c.latestAttempt)}, now ${c.state}) was still able to call the host after it was retired`),
]

function allowed(step: Step): boolean {
  if (step.op.kind === 'safeOn' || step.op.kind === 'safeOff') return true
  const state = byName(step.before, step.name)
  if (!state) return false
  const dependents = oracleDependents(step.before, step.name)
  const free = dependents.size === 0 || step.op.cascade || step.op.kind === 'cycle'
  const confirmed = state.hangsStarted === 0 || step.op.confirmHung
  switch (step.op.kind) {
    case 'enable':
      return state.state === 'disabled' && state.reason === 'user' && !step.safe && confirmed
    case 'retry':
      return state.state === 'failed' && confirmed
    case 'disable':
    case 'cycle':
      return (state.state === 'active' || state.state === 'failed') && !state.essential && free
    case 'remove':
      return !state.essential && free
  }
}

const outcome: Check = (run) =>
  run.steps.flatMap((step, i) => {
    const label = `step ${String(i)} (${step.op.kind}${step.op.cascade ? ' cascade' : ''} ${step.name})`
    const out: string[] = []
    if (!step.returnedInTime) out.push(`${label} did not return`)
    if (step.outcome.accepted !== allowed(step)) out.push(`${label} was ${step.outcome.accepted ? 'accepted' : `refused (${step.outcome.code})`}, expected the opposite`)
    if (!step.outcome.accepted) {
      const dependents = oracleDependents(step.before, step.name)
      if (step.outcome.code === 'has-dependents' && [...dependents].sort().join() !== [...step.outcome.dependents].sort().join()) {
        out.push(`${label} named dependents ${step.outcome.dependents.join('+')}, expected ${[...dependents].sort().join('+')}`)
      }
      if (JSON.stringify(step.before) !== JSON.stringify(step.after)) out.push(`${label} was refused but changed the plugins`)
    }
    return out
  })

const settle: Check = (run) =>
  run.steps.flatMap((step, i) => {
    const label = `step ${String(i)} (${step.op.kind} ${step.name})`
    const out = step.after
      .filter((p) => p.state !== 'active' && p.state !== 'failed' && p.state !== 'disabled')
      .map((p) => `${label}: ${p.name} is stuck in ${p.state}`)
    const mine = byName(step.after, step.name)
    if (step.outcome.accepted) {
      if ((step.op.kind === 'enable' || step.op.kind === 'retry') && mine?.state !== 'active' && mine?.state !== 'failed') out.push(`${label} ended ${mine?.state ?? 'removed'}`)
      if (step.op.kind === 'remove' && mine !== undefined) out.push(`${label}: the plugin is still listed as ${mine.state}`)
      if (step.op.kind === 'disable' && mine?.state !== 'disabled') out.push(`${label} ended ${mine?.state ?? 'removed'}, expected disabled`)
      if (step.op.kind === 'cycle') {
        if (byName(step.middle, step.name)?.state !== 'disabled') out.push(`${label}: after the disable it was ${byName(step.middle, step.name)?.state ?? 'removed'}`)
        const unconfirmed = (byName(step.middle, step.name)?.hangsStarted ?? 0) > 0 && !step.op.confirmHung
        if (step.second?.accepted !== true && !unconfirmed) out.push(`${label}: enable after disable was refused`)
        if (unconfirmed ? mine?.state !== 'disabled' : mine?.state !== 'active' && mine?.state !== 'failed') out.push(`${label} ended ${mine?.state ?? 'removed'}, neither running nor failed`)
      }
      if (step.op.kind === 'disable' || step.op.kind === 'cycle' || step.op.kind === 'remove') {
        for (const dependent of oracleDependents(step.before, step.name)) {
          const state = byName(step.middle, dependent)?.state
          if (state !== 'failed') out.push(`${label}: dependent ${dependent} is ${state ?? 'removed'}, expected failed`)
        }
      }
    }
    return out
  })

const isolation: Check = (run) =>
  run.steps.filter((step) => step.op.kind !== 'safeOn').flatMap((step, i) => {
    const touched = new Set([step.name, ...oracleDependents(step.before, step.name)])
    return step.before
      .filter((p) => p.state === 'active' && !touched.has(p.name))
      .filter((p) => byName(step.after, p.name)?.state !== 'active')
      .map((p) => `step ${String(i)} (${step.op.kind} ${step.name}): ${p.name} was active and unrelated, now ${byName(step.after, p.name)?.state ?? 'removed'}`)
  })

const hung: Check = (run) =>
  run.steps.flatMap((step, i) => [
    ...step.before
      .filter((p) => p.hangsStarted > 0)
      .filter((p) => (byName(step.after, p.name)?.starts ?? p.starts) > p.starts && !(p.name === step.name && ['enable', 'retry', 'cycle'].includes(step.op.kind) && step.op.confirmHung))
      .map((p) => `step ${String(i)} (${step.op.kind} ${step.name}): ${p.name} has an unfinished start and was started again without a confirmation`),
    ...step.after.filter((p) => p.hung !== p.hangsStarted).map((p) => `after step ${String(i)} (${step.op.kind} ${step.name}): ${p.name} reports ${String(p.hung)} unfinished starts, but ${String(p.hangsStarted)} began and none ended`),
  ])

const safe: Check = (run) =>
  run.steps.flatMap((step, i) => {
    const label = `step ${String(i)} (${step.op.kind})`
    if (step.op.kind === 'safeOn') {
      return step.after.flatMap((p) => {
        const was = byName(step.before, p.name)
        if (p.essential) return was?.state === p.state ? [] : [`${label}: core plugin ${p.name} went from ${was?.state ?? 'removed'} to ${p.state}`]
        if (p.state !== 'disabled') return [`${label}: ${p.name} is ${p.state} in safe mode`]
        const expected = was?.state === 'disabled' ? was.reason : 'safe-mode'
        return p.reason === expected ? [] : [`${label}: ${p.name} is disabled for ${p.reason ?? 'no reason'}, expected ${expected ?? 'a reason'}`]
      })
    }
    if (step.op.kind === 'safeOff') {
      return step.after.flatMap((p) => {
        const was = byName(step.before, p.name)
        const held = was?.state === 'disabled' && was.reason === 'safe-mode'
        if (held) return p.state === 'active' || p.state === 'failed' ? [] : [`${label}: ${p.name} was held by safe mode and is now ${p.state}`]
        return p.state === was?.state ? [] : [`${label}: ${p.name} was ${was?.state ?? 'removed'} and is now ${p.state}, though safe mode did not hold it`]
      })
    }
    return []
  })

const ROLLED_BACK = new Set(['failed', 'disabled', 'removed'])

const owners = (entries: readonly { readonly plugin: string; readonly id: string }[]) => entries.map((e) => `${e.plugin}/${e.id}`).sort().join(', ')

const slots: Check = (run) => [
  ...run.slots.notices.flatMap((notice, i) =>
    notice.entries
      .filter((e) => ROLLED_BACK.has(notice.states.get(e.plugin) ?? ''))
      .map((e) => `slot notice ${String(i)}: ${e.plugin} is ${notice.states.get(e.plugin) ?? '?'} but a subscriber sees its slot entry`),
  ),
  ...run.steps.flatMap((step, i) => {
    const label = `after step ${String(i)} (${step.op.kind} ${step.name})`
    const expected = owners(step.after.filter((p) => p.state === 'active').map((p) => ({ plugin: p.name, id: 'entry' })))
    return [
      ...(owners(step.listed) === expected ? [] : [`${label}: the registry lists [${owners(step.listed)}], the active plugins are [${expected}]`]),
      ...(owners(step.seen) === owners(step.listed) ? [] : [`${label}: the registry lists [${owners(step.listed)}], the last slot notice showed [${owners(step.seen)}]`]),
    ]
  }),
]

const drain: Check = (run) => [
  ...(run.bootReturned ? [] : ['host.boot() did not return']),
  ...(run.steps.every((s) => s.returnedInTime) ? [] : ['an operation did not return']),
  ...(run.disposeReturned ? [] : ['host.dispose() did not return after the operations']),
]

const op = (kind: Op['kind'], plugin: number, cascade = false, confirmHung = false): Op => ({ kind, plugin, cascade, confirmHung })

const member = (overrides: Partial<OpSpec>): OpSpec => ({ essential: false, provides: [], inject: [], attempts: ['return'], follows: false, ...overrides })

const THREE_DEEP_CHAIN: OpsScenario = {
  safeMode: false,
  denied: [],
  plugins: [member({ provides: ['alpha'] }), member({ provides: ['beta'], inject: ['alpha'] }), member({ inject: ['beta'] })],
  ops: [op('disable', 0), op('disable', 0, true), op('enable', 0, true), op('cycle', 1)],
}

const LATE_CALL_AFTER_RETRY: OpsScenario = {
  safeMode: false,
  denied: [],
  plugins: [member({ provides: ['alpha'] }), member({ inject: ['alpha'], attempts: ['hang', 'return'] })],
  ops: [op('retry', 1, false, true)],
}

const ESSENTIAL_DISABLED: OpsScenario = {
  safeMode: false,
  denied: [],
  plugins: [member({ essential: true, provides: ['alpha'] })],
  ops: [op('disable', 0, true), op('remove', 0, true)],
}

const UNRELATED_PAIR: OpsScenario = {
  safeMode: false,
  denied: [],
  plugins: [member({ provides: ['alpha'] }), member({ provides: ['beta'] })],
  ops: [op('disable', 0, true)],
}

const SAFE_MODE_OVER_A_CHAIN: OpsScenario = {
  safeMode: false,
  denied: [],
  plugins: [member({ provides: ['alpha'] }), member({ provides: ['beta'], inject: ['alpha'] }), member({ inject: ['beta'] }), member({ essential: true, provides: ['gamma'] })],
  ops: [op('disable', 0, true), op('safeOn', 0), op('enable', 0), op('safeOff', 0), op('safeOn', 0), op('remove', 1)],
}

const HUNG_RETRY: OpsScenario = {
  safeMode: false,
  denied: [],
  plugins: [member({ provides: ['alpha'], attempts: ['hang', 'return'] })],
  ops: [op('retry', 0), op('retry', 0, false, true), op('cycle', 0)],
}

const SAFE_MODE_OVER_A_RUNNING_CHAIN: OpsScenario = {
  safeMode: false,
  denied: [],
  plugins: [member({ provides: ['alpha'] }), member({ provides: ['beta'], inject: ['alpha'] }), member({ inject: ['beta'] })],
  ops: [op('safeOn', 0), op('safeOff', 0)],
}

const CASCADE_PAST_A_HANG: OpsScenario = {
  safeMode: false,
  denied: [],
  plugins: [member({ provides: ['alpha'] }), member({ inject: ['alpha'], attempts: ['hang', 'return'] })],
  ops: [op('disable', 0), op('retry', 1, false, true), op('enable', 0, true)],
}

const SAFE_MODE_AFTER_A_HANG: OpsScenario = {
  safeMode: false,
  denied: [],
  plugins: [member({ provides: ['alpha'], attempts: ['hang', 'return'] })],
  ops: [op('safeOn', 0), op('safeOff', 0), op('retry', 0, false, true)],
}

describe('PluginHost operations over every generated plugin set and operation sequence', { timeout: 600_000 }, () => {
  it('dependency: no plugin is active while a service it needs has no active provider', holds(dependency, THREE_DEEP_CHAIN, UNRELATED_PAIR, SAFE_MODE_OVER_A_RUNNING_CHAIN))
  it('fibers: a plugin has at most one live fiber, and an attempt that was retired cannot call the host', holds(fibers, LATE_CALL_AFTER_RETRY, THREE_DEEP_CHAIN))
  it('outcome: an operation is accepted exactly when its state allows it, and a refusal changes nothing', holds(outcome, THREE_DEEP_CHAIN, ESSENTIAL_DISABLED, UNRELATED_PAIR, SAFE_MODE_OVER_A_CHAIN, HUNG_RETRY))
  it('settle: disable then enable ends running or failed, and no plugin is left starting or stopping', holds(settle, THREE_DEEP_CHAIN, LATE_CALL_AFTER_RETRY))
  it('quarantine: an operation changes only its plugin and the dependents it stops', holds(isolation, UNRELATED_PAIR, THREE_DEEP_CHAIN))
  it('hung: a plugin reports exactly the starts that began and never ended, and a retry or enable that would run a second copy is refused unless confirmed', holds(hung, HUNG_RETRY, SAFE_MODE_AFTER_A_HANG, CASCADE_PAST_A_HANG))
  it('safe: safe mode stops every non-core plugin and keeps each reason, leaving it starts only what it held', holds(safe, SAFE_MODE_OVER_A_CHAIN, SAFE_MODE_OVER_A_RUNNING_CHAIN))
  it('slots: after every operation the registry lists one entry per active plugin and its subscribers saw that list, and no notice shows a stopped plugin', holds(slots, THREE_DEEP_CHAIN, HUNG_RETRY, SAFE_MODE_OVER_A_CHAIN))
  it('drain: boot and every operation return, and the host shuts down after them', holds(drain, LATE_CALL_AFTER_RETRY))
})
