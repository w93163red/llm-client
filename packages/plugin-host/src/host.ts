import { Context } from '@deepseek-ai/cordis'
import type { Fiber } from '@deepseek-ai/cordis'
import { PluginName } from '@mishu/protocol'
import type { HostApiVersion, SlotName, SlotPayload } from '@mishu/protocol'
import { checkHostApi, HOST_API } from './host-api.ts'
import { canTransition } from './lifecycle.ts'
import { checkedService } from './services.ts'
import type { ServiceKey, ServiceRef } from './services.ts'
import { SlotRegistry } from './slots.ts'
import type { SlotView } from './slots.ts'

export interface SlotEntry<S extends SlotName> {
  readonly id: string
  readonly order?: number
  readonly payload: SlotPayload<S>
}

export interface PluginContext {
  readonly name: PluginName
  readonly hostApi: HostApiVersion
  provide<T>(key: ServiceKey<T>, value: T): void
  use<T>(key: ServiceKey<T>): T
  contribute<S extends SlotName>(slot: S, entry: SlotEntry<S>): () => Promise<void>
  effect(setup: () => () => void): void
}

export interface BuiltinPlugin {
  readonly essential?: boolean
  readonly minHostApi?: HostApiVersion
  readonly provides?: readonly ServiceRef[]
  readonly inject?: readonly ServiceRef[]
  apply(ctx: PluginContext): void | Promise<void>
}

export type BuiltinRegistry = Readonly<Record<string, BuiltinPlugin>>

export type PluginErrorCode = 'host-too-old' | 'host-api-unsupported' | 'apply-failed' | 'apply-timeout' | 'missing-service'

export interface PluginError {
  readonly code: PluginErrorCode
  readonly message: string
}

export type PluginStatus =
  | { readonly name: PluginName; readonly state: 'installed' | 'starting' | 'active' }
  | { readonly name: PluginName; readonly state: 'failed'; readonly error: PluginError }
  | { readonly name: PluginName; readonly state: 'disabled'; readonly reason: 'safe-mode' }

export interface BootReport {
  readonly safeMode: boolean
  readonly skipped: readonly PluginName[]
}

export interface PluginHostOptions {
  readonly builtins: BuiltinRegistry
  readonly safeMode?: boolean
  readonly applyTimeoutMs?: number
}

interface Entry {
  readonly name: PluginName
  readonly plugin: BuiltinPlugin
  status: PluginStatus
  fiber: Fiber | null
  retired: boolean
  readonly teardowns: Set<() => unknown>
}

type Settled = { readonly kind: 'ok' } | { readonly kind: 'threw'; readonly error: unknown } | { readonly kind: 'timeout' }

function settle(fiber: PromiseLike<unknown>, ms: number): Promise<Settled> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<Settled>((resolve) => {
    timer = setTimeout(() => {
      resolve({ kind: 'timeout' })
    }, ms)
  })
  const done = Promise.resolve(fiber).then<Settled, Settled>(
    () => ({ kind: 'ok' }),
    (error: unknown) => ({ kind: 'threw', error }),
  )
  return Promise.race([done, timeout]).finally(() => {
    clearTimeout(timer)
  })
}

function declares(keys: readonly ServiceRef[] | undefined, name: string): boolean {
  return (keys ?? []).some((key) => key.name === name)
}

export class PluginHost {
  readonly hostApi: HostApiVersion = HOST_API
  readonly #root = new Context()
  readonly #slots = new SlotRegistry()
  readonly #entries: readonly Entry[]
  readonly #started: Entry[] = []
  readonly #safeMode: boolean
  readonly #applyTimeoutMs: number
  #boot: Promise<BootReport> | null = null

  constructor(options: PluginHostOptions) {
    this.#safeMode = options.safeMode ?? false
    this.#applyTimeoutMs = options.applyTimeoutMs ?? 5000
    this.#entries = Object.entries(options.builtins).map(([raw, plugin]) => {
      const parsed = PluginName.safeParse(raw)
      if (!parsed.success) throw new TypeError(`built-in plugin name "${raw}" is invalid: ${parsed.error.issues[0]?.message ?? ''}`)
      return { name: parsed.data, plugin, status: { name: parsed.data, state: 'installed' }, fiber: null, retired: false, teardowns: new Set() }
    })
  }

  get slots(): SlotView {
    return this.#slots
  }

  service<T>(key: ServiceKey<T>): T | undefined {
    return checkedService(key, this.#root.get(key.name))
  }

  status(name: string): PluginStatus | undefined {
    return this.#entries.find((entry) => entry.name === name)?.status
  }

  statuses(): readonly PluginStatus[] {
    return this.#entries.map((entry) => entry.status)
  }

  boot(): Promise<BootReport> {
    this.#boot ??= this.#run()
    return this.#boot
  }

  async dispose(): Promise<void> {
    await this.#boot
    for (const entry of this.#started.splice(0).reverse()) {
      const wasActive = entry.status.state === 'active'
      entry.retired = true
      if (wasActive) await entry.fiber?.dispose()
    }
  }

  async #run(): Promise<BootReport> {
    const skipped: PluginName[] = []
    const startable: Entry[] = []
    for (const entry of this.#entries) {
      if (this.#safeMode && entry.plugin.essential !== true) {
        this.#set(entry, { name: entry.name, state: 'disabled', reason: 'safe-mode' })
        skipped.push(entry.name)
        continue
      }
      const check = entry.plugin.minHostApi === undefined ? null : checkHostApi(entry.plugin.minHostApi, this.hostApi)
      if (check && check.kind !== 'compatible') {
        this.#fail(entry, { code: check.kind, message: check.message })
        continue
      }
      startable.push(entry)
    }
    while (startable.length > 0) {
      const next = this.#nextToStart(startable)
      startable.splice(startable.indexOf(next), 1)
      await this.#start(next)
    }
    return { safeMode: this.#safeMode, skipped }
  }

  // A plugin waits for every other plugin that declares a service it injects to finish starting, whether or not that one provides it.
  // Chosen one at a time, so a cycle can fall back on what is actually provided now: a failed declarer provides nothing.
  #nextToStart(waiting: readonly Entry[]): Entry {
    const injects = (entry: Entry) => entry.plugin.inject ?? []
    const waitsFor = (entry: Entry, key: ServiceRef) => waiting.some((other) => other !== entry && declares(other.plugin.provides, key.name))
    const next =
      waiting.find((entry) => injects(entry).every((key) => !waitsFor(entry, key))) ??
      waiting.find((entry) => injects(entry).every((key) => this.#root.get(key.name) !== undefined)) ??
      waiting[0]
    if (next === undefined) throw new Error('no plugin is waiting to start')
    return next
  }

  async #start(entry: Entry): Promise<void> {
    const inject = entry.plugin.inject ?? []
    const missing = inject.find((key) => this.#root.get(key.name) === undefined)
    if (missing) {
      this.#fail(entry, { code: 'missing-service', message: this.#missingServiceMessage(missing.name) })
      return
    }
    this.#set(entry, { name: entry.name, state: 'starting' })
    // No cordis `inject`: it makes a provider's unload wait for every dependent's apply, so one hung consumer would hang dispose().
    const fiber = this.#root.plugin({
      name: entry.name,
      apply: (ctx: Context) => entry.plugin.apply(this.#contextFor(entry, ctx)),
    })
    entry.fiber = fiber
    this.#started.push(entry)
    const outcome = await settle(fiber, this.#applyTimeoutMs)
    switch (outcome.kind) {
      case 'ok':
        this.#set(entry, { name: entry.name, state: 'active' })
        return
      case 'threw': {
        const message = outcome.error instanceof Error ? outcome.error.message : String(outcome.error)
        this.#fail(entry, { code: 'apply-failed', message })
        return
      }
      case 'timeout':
        this.#fail(entry, { code: 'apply-timeout', message: `apply did not finish within ${String(this.#applyTimeoutMs)} ms` })
        // cordis settles this only when the hung apply does, so nothing awaits it; #fail already tore the effects down.
        void fiber.dispose()
        return
    }
  }

  #contextFor(entry: Entry, ctx: Context): PluginContext {
    const { name, plugin } = entry
    const assertRunning = () => {
      if (entry.retired) throw new Error(`plugin ${name} is no longer running`)
    }
    return {
      name,
      hostApi: this.hostApi,
      provide: (key, value) => {
        assertRunning()
        if (!declares(plugin.provides, key.name)) throw new Error(`plugin ${name} provides "${key.name}" without declaring it`)
        if (!key.accepts(value)) throw new Error(`plugin ${name} provides "${key.name}" with a value its key rejects`)
        entry.teardowns.add(ctx.provide(key.name, value))
      },
      use: <T>(key: ServiceKey<T>): T => {
        assertRunning()
        if (!declares(plugin.inject, key.name)) throw new Error(`plugin ${name} uses "${key.name}" without injecting it`)
        const value = checkedService(key, ctx.get(key.name))
        if (value === undefined) throw new Error(`service "${key.name}" is not available`)
        return value
      },
      contribute: (slot, { id, order = 0, payload }) => {
        assertRunning()
        const dispose = ctx.effect(() => this.#slots.add({ slot, plugin: name, id, order, payload }), `slot ${slot}#${id}`)
        entry.teardowns.add(dispose)
        return () => {
          entry.teardowns.delete(dispose)
          return dispose()
        }
      },
      effect: (setup) => {
        assertRunning()
        entry.teardowns.add(ctx.effect(setup))
      },
    }
  }

  #missingServiceMessage(service: string): string {
    const providers = this.#entries.filter((entry) => declares(entry.plugin.provides, service))
    if (providers.length === 0) return `needs service "${service}", which no plugin provides`
    const clauses = providers.map((provider) => {
      switch (provider.status.state) {
        case 'failed':
          return `${provider.name} failed: ${provider.status.error.message}`
        case 'disabled':
          return `${provider.name} is disabled (${provider.status.reason})`
        case 'active':
          return `${provider.name} declares it but never provided it`
        case 'installed':
        case 'starting':
          return `${provider.name} has not started (dependency cycle)`
      }
    })
    return `needs service "${service}"; its provider${providers.length === 1 ? '' : 's'} ${clauses.join('; ')}`
  }

  #fail(entry: Entry, error: PluginError): void {
    entry.retired = true
    this.#tearDown(entry)
    this.#set(entry, { name: entry.name, state: 'failed', error })
  }

  #tearDown(entry: Entry): void {
    for (const teardown of [...entry.teardowns].reverse()) {
      new Promise((resolve) => {
        resolve(teardown())
      }).catch((error: unknown) => {
        this.#root.logger.error(error)
      })
    }
    entry.teardowns.clear()
  }

  #set(entry: Entry, next: PluginStatus): void {
    if (!canTransition(entry.status.state, next.state)) {
      throw new Error(`plugin ${entry.name}: illegal transition ${entry.status.state} -> ${next.state}`)
    }
    entry.status = next
  }
}
