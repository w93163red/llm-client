import fc from 'fast-check'
import { defineService, PluginHost, PluginOpError } from '@mishu/plugin-host'
import type { BuiltinPlugin, BuiltinRegistry, PluginContext, PluginOpErrorCode, ServiceKey } from '@mishu/plugin-host'
import { counted } from '../helpers.ts'
import { APPLY_TIMEOUT_MS, isOwned, pluginName, SERVICES, watchSlots } from './scenario.ts'
import type { Owned, Service, SlotOwner, SlotWatch } from './scenario.ts'

export type Behavior = 'return' | 'throw' | 'hang'

export interface OpSpec {
  readonly essential: boolean
  readonly provides: readonly Service[]
  readonly inject: readonly Service[]
  readonly attempts: readonly Behavior[]
  readonly follows: boolean
}

export type OpKind = 'enable' | 'disable' | 'retry' | 'remove' | 'cycle' | 'safeOn' | 'safeOff'

export interface Op {
  readonly kind: OpKind
  readonly plugin: number
  readonly cascade: boolean
  readonly confirmHung: boolean
}

export interface OpsScenario {
  readonly safeMode: boolean
  readonly denied: readonly number[]
  readonly plugins: readonly OpSpec[]
  readonly ops: readonly Op[]
}

const MAX_PLUGINS = 5

const spec: fc.Arbitrary<OpSpec> = fc.record({
  essential: fc.oneof({ arbitrary: fc.constant(false), weight: 5 }, { arbitrary: fc.constant(true), weight: 1 }),
  provides: fc.subarray([...SERVICES], { minLength: 1 }),
  inject: fc.subarray([...SERVICES], { maxLength: 2 }),
  attempts: fc.array(
    fc.oneof(
      { arbitrary: fc.constant('return' as const), weight: 6 },
      { arbitrary: fc.constant('throw' as const), weight: 2 },
      { arbitrary: fc.constant('hang' as const), weight: 2 },
    ),
    { minLength: 1, maxLength: 3 },
  ),
  follows: fc.oneof({ arbitrary: fc.constant(true), weight: 3 }, { arbitrary: fc.constant(false), weight: 1 }),
})

const op: fc.Arbitrary<Op> = fc.record({
  kind: fc.oneof(
    { arbitrary: fc.constant<OpKind>('enable'), weight: 3 },
    { arbitrary: fc.constant<OpKind>('disable'), weight: 4 },
    { arbitrary: fc.constant<OpKind>('retry'), weight: 2 },
    { arbitrary: fc.constant<OpKind>('remove'), weight: 1 },
    { arbitrary: fc.constant<OpKind>('cycle'), weight: 3 },
    { arbitrary: fc.constant<OpKind>('safeOn'), weight: 1 },
    { arbitrary: fc.constant<OpKind>('safeOff'), weight: 1 },
  ),
  plugin: fc.nat({ max: MAX_PLUGINS - 1 }),
  cascade: fc.boolean(),
  confirmHung: fc.boolean(),
})

function chainedByFirstService(plugins: OpSpec[]): OpSpec[] {
  return plugins.map((plugin, i) => {
    if (plugin.essential) return { ...plugin, inject: [], follows: false }
    const need = plugin.follows ? plugins[i - 1]?.provides[0] : undefined
    return need === undefined || plugin.inject.includes(need) || plugin.provides.includes(need) ? plugin : { ...plugin, inject: [...plugin.inject, need] }
  })
}

export const opsScenario: fc.Arbitrary<OpsScenario> = fc.record({
  safeMode: fc.oneof({ arbitrary: fc.constant(false), weight: 5 }, { arbitrary: fc.constant(true), weight: 1 }),
  denied: fc.array(fc.nat({ max: MAX_PLUGINS - 1 }), { maxLength: 2 }),
  plugins: fc.array(spec, { minLength: 1, maxLength: MAX_PLUGINS }).map(chainedByFirstService),
  ops: fc.array(op, { minLength: 1, maxLength: 8 }),
})

const KEYS: Readonly<Record<Service, ServiceKey<Owned>>> = {
  alpha: defineService('alpha', isOwned),
  beta: defineService('beta', isOwned),
  gamma: defineService('gamma', isOwned),
}

export interface PluginSnapshot {
  readonly name: string
  readonly state: string
  readonly reason: string | undefined
  readonly errorCode: string | undefined
  readonly liveFibers: number
  readonly hung: number
  readonly hangsStarted: number
  readonly starts: number
  readonly essential: boolean
  readonly provides: readonly string[]
  readonly injects: readonly string[]
}

export type Snapshot = readonly PluginSnapshot[]

export type Outcome = { readonly accepted: true } | { readonly accepted: false; readonly code: PluginOpErrorCode | 'other'; readonly dependents: readonly string[] }

export interface Step {
  readonly op: Op
  readonly name: string
  readonly safe: boolean
  readonly outcome: Outcome
  readonly second: Outcome | null
  readonly returnedInTime: boolean
  readonly before: Snapshot
  readonly middle: Snapshot
  readonly after: Snapshot
  readonly listed: readonly SlotOwner[]
  readonly seen: readonly SlotOwner[]
}

export interface LateCall {
  readonly plugin: string
  readonly attempt: number
  readonly latestAttempt: number
  readonly state: string
  readonly accepted: boolean
}

export interface OpsRun {
  readonly scenario: OpsScenario
  readonly steps: readonly Step[]
  readonly events: readonly Snapshot[]
  readonly calls: readonly LateCall[]
  readonly bootReturned: boolean
  readonly disposeReturned: boolean
  readonly slots: SlotWatch
}

const OP_DEADLINE_MS = 500

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

export async function runOps(input: OpsScenario): Promise<OpsRun> {
  const attemptsStarted = new Map<string, number>()
  const calls: LateCall[] = []
  const events: Snapshot[] = []
  const releases: (() => void)[] = []
  const live = new Map<string, () => number>()
  const hangs = new Map<string, number>()

  const record = (name: string, attempt: number, accepted: boolean) => {
    calls.push({ plugin: name, attempt, latestAttempt: attemptsStarted.get(name) ?? 0, state: host.status(name)?.state ?? 'removed', accepted })
  }

  const lateCall = (name: string, attempt: number, ctx: PluginContext, inject: readonly Service[]) => {
    try {
      const first = inject[0]
      if (first === undefined) ctx.effect(() => () => {})
      else ctx.use(KEYS[first])
      record(name, attempt, true)
    } catch {
      record(name, attempt, false)
    }
  }

  const plugin = (index: number, given: OpSpec): BuiltinPlugin => {
    const name = pluginName(index)
    const raw: BuiltinPlugin = {
      essential: given.essential,
      provides: given.provides.map((s) => KEYS[s]),
      inject: given.inject.map((s) => KEYS[s]),
      apply: async (ctx) => {
        const attempt = (attemptsStarted.get(name) ?? 0) + 1
        attemptsStarted.set(name, attempt)
        const behavior = given.attempts[Math.min(attempt, given.attempts.length) - 1] ?? 'return'
        for (const service of given.provides) ctx.provide(KEYS[service], { owner: name })
        for (const service of given.inject) ctx.use(KEYS[service])
        ctx.contribute('sidebar.tab', { id: 'entry', payload: { label: name } })
        if (behavior === 'throw') throw new Error(`${name} throws on purpose`)
        if (behavior === 'hang') {
          hangs.set(name, (hangs.get(name) ?? 0) + 1)
          await new Promise<void>((resume) => {
            releases.push(resume)
          })
          lateCall(name, attempt, ctx, given.inject)
        }
      },
    }
    const wrapped = counted(raw)
    live.set(name, () => wrapped.live())
    return wrapped.plugin
  }

  const builtins: BuiltinRegistry = Object.fromEntries(input.plugins.map((p, i) => [pluginName(i), plugin(i, p)]))
  const host = new PluginHost({
    builtins,
    safeMode: input.safeMode,
    applyTimeoutMs: APPLY_TIMEOUT_MS,
    disabled: input.denied.filter((i) => i < input.plugins.length).map(pluginName),
  })

  const snapshot = (): Snapshot =>
    host.list().map((info) => ({
      name: info.name,
      state: info.status.state,
      reason: info.status.state === 'disabled' ? info.status.reason : undefined,
      errorCode: info.status.state === 'failed' ? info.status.error.code : undefined,
      liveFibers: live.get(info.name)?.() ?? 0,
      hung: info.hungAttempts,
      hangsStarted: hangs.get(info.name) ?? 0,
      starts: attemptsStarted.get(info.name) ?? 0,
      essential: info.essential,
      provides: info.provides,
      injects: info.injects,
    }))

  host.subscribe(() => {
    events.push(snapshot())
  })
  const slots = watchSlots(host.slots, (name) => host.status(name)?.state ?? 'removed')
  const bootReturned = await Promise.race([host.boot().then(() => true), pause(OP_DEADLINE_MS).then(() => false)])

  const invoke = (kind: Exclude<OpKind, 'cycle'>, name: string, cascade: boolean, confirmHung: boolean): Promise<unknown> => {
    switch (kind) {
      case 'remove':
        return host.remove(name, { cascade })
      case 'disable':
        return host.disable(name, { cascade })
      case 'enable':
      case 'retry':
        return host[kind](name, { cascade, confirmHung })
      case 'safeOn':
        return host.enterSafeMode()
      case 'safeOff':
        return host.leaveSafeMode()
    }
  }

  const attempt = async (kind: Exclude<OpKind, 'cycle'>, name: string, cascade: boolean, confirmHung: boolean): Promise<{ outcome: Outcome; returnedInTime: boolean }> => {
    const done: Promise<Outcome> = invoke(kind, name, cascade, confirmHung).then<Outcome, Outcome>(
      () => ({ accepted: true }),
      (error: unknown) =>
        error instanceof PluginOpError ? { accepted: false, code: error.code, dependents: error.dependents } : { accepted: false, code: 'other', dependents: [] },
    )
    const outcome = await Promise.race([done, pause(OP_DEADLINE_MS).then(() => null)])
    return { outcome: outcome ?? { accepted: false, code: 'other', dependents: [] }, returnedInTime: outcome !== null }
  }

  const steps: Step[] = []
  for (const current of input.ops) {
    const name = pluginName(current.plugin % input.plugins.length)
    const before = snapshot()
    const safe = host.safeMode
    const first = await attempt(current.kind === 'cycle' ? 'disable' : current.kind, name, current.kind === 'cycle' || current.cascade, current.confirmHung)
    const middle = snapshot()
    const second = current.kind === 'cycle' && first.outcome.accepted ? await attempt('enable', name, true, current.confirmHung) : null
    steps.push({
      op: current,
      name,
      safe,
      outcome: first.outcome,
      second: second?.outcome ?? null,
      returnedInTime: first.returnedInTime && (second?.returnedInTime ?? true),
      before,
      middle,
      after: snapshot(),
      listed: host.slots.list('sidebar.tab').map(({ plugin: owner, id }) => ({ plugin: owner, id })),
      seen: slots.lastSeen(),
    })
  }

  for (const release of releases) release()
  await pause(5)
  const disposeReturned = await Promise.race([host.dispose().then(() => true), pause(OP_DEADLINE_MS).then(() => false)])
  return { scenario: input, steps, events, calls, bootReturned, disposeReturned, slots }
}
