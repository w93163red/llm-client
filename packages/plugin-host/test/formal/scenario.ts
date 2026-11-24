import fc from 'fast-check'
import { defineService, PluginHost } from '@mishu/plugin-host'
import type { BuiltinPlugin, BuiltinRegistry, PluginContext, PluginStatus, ServiceKey, SlotView } from '@mishu/plugin-host'
import type { HostApiVersion, PluginState } from '@mishu/protocol'

export const SERVICES = ['alpha', 'beta', 'gamma'] as const
export type Service = (typeof SERVICES)[number]

export const APPLY_TIMEOUT_MS = 25
export const DISPOSE_DEADLINE_MS = 200

export interface Owned {
  readonly owner: string
}

export const isOwned = (value: unknown): value is Owned => typeof value === 'object' && value !== null && 'owner' in value && typeof value.owner === 'string'

const KEYS: Readonly<Record<Service, ServiceKey<Owned>>> = {
  alpha: defineService('alpha', isOwned),
  beta: defineService('beta', isOwned),
  gamma: defineService('gamma', isOwned),
}

export type Step =
  | { readonly kind: 'provide'; readonly service: Service }
  | { readonly kind: 'use'; readonly service: Service }
  | { readonly kind: 'contribute' }
  | { readonly kind: 'effect' }
  | { readonly kind: 'tick' }

export type Release = { readonly kind: 'never' } | { readonly kind: 'after-boot' } | { readonly kind: 'when-applied'; readonly plugin: number }

export type Ending =
  | { readonly kind: 'return' }
  | { readonly kind: 'throw' }
  | { readonly kind: 'hang'; readonly release: Release; readonly then: readonly Step[] }

export interface Spec {
  readonly essential: boolean
  readonly minHostApi: HostApiVersion | undefined
  readonly provides: readonly Service[]
  readonly inject: readonly Service[]
  readonly steps: readonly Step[]
  readonly ending: Ending
}

export interface Scenario {
  readonly safeMode: boolean
  readonly subscriberThrows: boolean
  readonly plugins: readonly Spec[]
}

export const pluginName = (index: number): string => `p${String(index)}`

const service = fc.constantFrom(...SERVICES)

const step: fc.Arbitrary<Step> = fc.oneof(
  { arbitrary: fc.record({ kind: fc.constant('provide' as const), service }), weight: 2 },
  { arbitrary: fc.record({ kind: fc.constant('use' as const), service }), weight: 2 },
  { arbitrary: fc.constant({ kind: 'contribute' as const }), weight: 2 },
  { arbitrary: fc.constant({ kind: 'effect' as const }), weight: 2 },
  { arbitrary: fc.constant({ kind: 'tick' as const }), weight: 1 },
)

const MAX_PLUGINS = 5

const release: fc.Arbitrary<Release> = fc.oneof(
  fc.constant({ kind: 'never' as const }),
  fc.constant({ kind: 'after-boot' as const }),
  fc.record({ kind: fc.constant('when-applied' as const), plugin: fc.nat({ max: MAX_PLUGINS - 1 }) }),
)

const ending: fc.Arbitrary<Ending> = fc.oneof(
  { arbitrary: fc.constant({ kind: 'return' as const }), weight: 5 },
  { arbitrary: fc.constant({ kind: 'throw' as const }), weight: 1 },
  { arbitrary: fc.record({ kind: fc.constant('hang' as const), release, then: fc.array(step, { maxLength: 3 }) }), weight: 2 },
)

const declaredFirst = (provides: readonly Service[], inject: readonly Service[], provideDeclared: boolean, useInjected: boolean): Step[] => [
  ...(provideDeclared ? provides.map((s) => ({ kind: 'provide' as const, service: s })) : []),
  ...(useInjected ? inject.map((s) => ({ kind: 'use' as const, service: s })) : []),
]

const spec: fc.Arbitrary<Spec> = fc
  .record({
    essential: fc.boolean(),
    minHostApi: fc.oneof(
      { arbitrary: fc.constant(undefined), weight: 8 },
      { arbitrary: fc.constantFrom<HostApiVersion>('1.0', '1.1', '2.0', '0.9'), weight: 2 },
    ),
    provides: fc.subarray([...SERVICES]),
    inject: fc.subarray([...SERVICES], { maxLength: 2 }),
    provideDeclared: fc.oneof({ arbitrary: fc.constant(true), weight: 5 }, { arbitrary: fc.constant(false), weight: 1 }),
    useInjected: fc.boolean(),
    extra: fc.array(step, { maxLength: 4 }),
    ending,
  })
  .map(({ provideDeclared, useInjected, extra, ending: end, ...rest }) => ({
    ...rest,
    steps: [...declaredFirst(rest.provides, rest.inject, provideDeclared, useInjected), ...extra],
    ending: end.kind === 'hang' ? { ...end, then: [...declaredFirst(rest.provides, rest.inject, provideDeclared, useInjected), ...end.then] } : end,
  }))

export const scenario: fc.Arbitrary<Scenario> = fc.record({
  safeMode: fc.oneof({ arbitrary: fc.constant(false), weight: 3 }, { arbitrary: fc.constant(true), weight: 1 }),
  subscriberThrows: fc.oneof({ arbitrary: fc.constant(false), weight: 3 }, { arbitrary: fc.constant(true), weight: 1 }),
  plugins: fc.array(spec, { minLength: 1, maxLength: MAX_PLUGINS }),
})

export type Outcome = 'accepted' | 'rejected'

export interface Call {
  readonly plugin: string
  readonly step: Step
  readonly outcome: Outcome
  readonly afterFailure: boolean
  readonly owner?: string
}

export type Reached = 'return' | 'throw' | 'hang'

export interface SlotOwner {
  readonly plugin: string
  readonly id: string
}

export type OwnerState = PluginState | 'removed'

export interface SlotNoticeEntry extends SlotOwner {
  readonly state: OwnerState
}

export interface SlotNotice {
  readonly revision: number
  readonly entries: readonly SlotNoticeEntry[]
}

export interface SlotWatch {
  readonly initialRevision: number
  readonly notices: readonly SlotNotice[]
  readonly lastSeen: () => readonly SlotOwner[]
}

export const ownersIn = (slots: SlotView): SlotOwner[] => slots.list('sidebar.tab').map(({ plugin, id }) => ({ plugin, id }))

export const describeOwners = (entries: readonly SlotOwner[]): string => entries.map((e) => `${e.plugin}/${e.id}`).sort().join(', ')

const ROLLED_BACK: ReadonlySet<OwnerState> = new Set<OwnerState>(['failed', 'disabled', 'removed'])

export const noticesShowingRolledBack = (watch: SlotWatch): string[] =>
  watch.notices.flatMap((notice, i) =>
    notice.entries
      .filter((e) => ROLLED_BACK.has(e.state))
      .map((e) => `slot notice ${String(i)}: ${e.plugin} is ${e.state} but a subscriber sees its slot entry ${e.id}`),
  )

export function watchSlots(slots: SlotView, stateOf: (name: string) => OwnerState, subscriberThrows = false): SlotWatch {
  const notices: SlotNotice[] = []
  const initialRevision = slots.revision
  slots.subscribe(() => {
    notices.push({ revision: slots.revision, entries: ownersIn(slots).map((e) => ({ ...e, state: stateOf(e.plugin) })) })
  })
  if (subscriberThrows) {
    slots.subscribe(() => {
      throw new Error('a slot subscriber throws on purpose')
    })
  }
  return { initialRevision, notices, lastSeen: () => notices.at(-1)?.entries ?? [] }
}

export interface Snapshot {
  readonly statuses: ReadonlyMap<string, PluginStatus>
  readonly slotOwners: readonly SlotOwner[]
  readonly slotsSeen: readonly SlotOwner[]
  readonly services: ReadonlyMap<Service, string | undefined>
  readonly live: ReadonlyMap<string, number>
}

export interface Run {
  readonly scenario: Scenario
  readonly applied: readonly string[]
  readonly calls: readonly Call[]
  readonly reached: ReadonlyMap<string, Reached>
  readonly booted: Snapshot
  readonly settled: Snapshot
  readonly disposed: Snapshot
  readonly disposeReturned: boolean
  readonly slots: SlotWatch
  readonly noticesAtDispose: number
  readonly afterWake: readonly SlotOwner[]
}

const turn = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve)
  })

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

export async function runScenario(input: Scenario): Promise<Run> {
  const applied: string[] = []
  const calls: Call[] = []
  const reached = new Map<string, Reached>()
  const live = new Map<string, number>()
  const hung: { readonly release: Release; readonly resume: () => void }[] = []
  const applies: Promise<void>[] = []
  let contributions = 0

  const resumeWhere = (match: (release: Release) => boolean) => {
    for (const waiting of hung.filter((h) => match(h.release))) waiting.resume()
  }

  const perform = async (name: string, ctx: PluginContext, current: Step): Promise<void> => {
    if (current.kind === 'tick') {
      await Promise.resolve()
      return
    }
    const afterFailure = host.status(name)?.state === 'failed'
    const record = (outcome: Outcome, owner?: string) => {
      calls.push({ plugin: name, step: current, outcome, afterFailure, ...(owner === undefined ? {} : { owner }) })
    }
    try {
      switch (current.kind) {
        case 'provide':
          ctx.provide(KEYS[current.service], { owner: name })
          record('accepted')
          return
        case 'use':
          record('accepted', ctx.use(KEYS[current.service]).owner)
          return
        case 'contribute':
          contributions += 1
          ctx.contribute('sidebar.tab', { id: `c${String(contributions)}`, payload: { label: name } })
          record('accepted')
          return
        case 'effect':
          ctx.effect(() => {
            live.set(name, (live.get(name) ?? 0) + 1)
            return () => {
              live.set(name, (live.get(name) ?? 0) - 1)
            }
          })
          record('accepted')
          return
      }
    } catch {
      record('rejected')
    }
  }

  const plugin = (index: number, input: Spec): BuiltinPlugin => {
    const name = pluginName(index)
    const body = async (ctx: PluginContext): Promise<void> => {
      applied.push(name)
      resumeWhere((r) => r.kind === 'when-applied' && r.plugin === index)
      for (const current of input.steps) await perform(name, ctx, current)
      reached.set(name, input.ending.kind)
      switch (input.ending.kind) {
        case 'return':
          return
        case 'throw':
          throw new Error(`${name} throws on purpose`)
        case 'hang': {
          const { release, then } = input.ending
          await new Promise<void>((resume) => {
            hung.push({ release, resume })
          })
          for (const current of then) await perform(name, ctx, current)
        }
      }
    }
    return {
      essential: input.essential,
      ...(input.minHostApi === undefined ? {} : { minHostApi: input.minHostApi }),
      provides: input.provides.map((s) => KEYS[s]),
      inject: input.inject.map((s) => KEYS[s]),
      apply: (ctx) => {
        const run = body(ctx)
        applies.push(run)
        return run
      },
    }
  }

  const builtins: BuiltinRegistry = Object.fromEntries(input.plugins.map((p, i) => [pluginName(i), plugin(i, p)]))
  const host = new PluginHost({ builtins, safeMode: input.safeMode, applyTimeoutMs: APPLY_TIMEOUT_MS })
  const slots = watchSlots(host.slots, (name) => host.status(name)?.state ?? 'removed', input.subscriberThrows)

  const snapshot = (): Snapshot => ({
    statuses: new Map(input.plugins.map((_, i) => [pluginName(i), host.status(pluginName(i)) ?? fail(`no status for ${pluginName(i)}`)])),
    slotOwners: ownersIn(host.slots),
    slotsSeen: slots.lastSeen(),
    services: new Map(SERVICES.map((s) => [s, host.service(KEYS[s])?.owner])),
    live: new Map(live),
  })

  await host.boot()
  const booted = snapshot()
  resumeWhere((r) => r.kind !== 'never')
  await pause(5)
  await turn()
  const settled = snapshot()
  const disposeReturned = await Promise.race([host.dispose().then(() => true), pause(DISPOSE_DEADLINE_MS).then(() => false)])
  const disposed = snapshot()
  const noticesAtDispose = slots.notices.length
  resumeWhere(() => true)
  await Promise.allSettled(applies)
  await turn()
  return { scenario: input, applied, calls, reached, booted, settled, disposed, disposeReturned, slots, noticesAtDispose, afterWake: ownersIn(host.slots) }
}

function fail(message: string): never {
  throw new Error(message)
}
