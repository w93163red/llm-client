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
  readonly version?: string
  readonly description?: string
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

export type DisabledReason = 'safe-mode' | 'user' | 'config-unreadable'

export type PluginStatus =
  | { readonly name: PluginName; readonly state: 'installed' | 'starting' | 'active' | 'stopping' | 'removed' }
  | { readonly name: PluginName; readonly state: 'failed'; readonly error: PluginError }
  | { readonly name: PluginName; readonly state: 'disabled'; readonly reason: DisabledReason }

export interface PluginInfo {
  readonly name: PluginName
  readonly essential: boolean
  readonly version?: string
  readonly description?: string
  readonly provides: readonly string[]
  readonly injects: readonly string[]
  readonly dependents: readonly PluginName[]
  readonly status: PluginStatus
}

export type PluginOpErrorCode =
  | 'unknown-plugin'
  | 'illegal-transition'
  | 'essential'
  | 'has-dependents'
  | 'safe-mode'
  | 'config-unreadable'
  | 'duplicate-name'
  | 'invalid-folder'
  | 'not-removable'
  | 'disposed'

export class PluginOpError extends Error {
  readonly code: PluginOpErrorCode
  readonly dependents: readonly PluginName[]

  constructor(code: PluginOpErrorCode, message: string, dependents: readonly PluginName[] = []) {
    super(message)
    this.name = 'PluginOpError'
    this.code = code
    this.dependents = dependents
  }
}

export interface StartOptions {
  readonly cascade?: boolean
  readonly plugin?: BuiltinPlugin
}

export interface StopOptions {
  readonly cascade?: boolean
}

export interface BootReport {
  readonly safeMode: boolean
  readonly skipped: readonly PluginName[]
}

export interface PluginHostOptions {
  readonly builtins: BuiltinRegistry
  readonly safeMode?: boolean
  readonly applyTimeoutMs?: number
  readonly disabled?: readonly string[]
  readonly configUnreadable?: boolean
}

// One per start, so a hung apply that wakes late finds its own attempt retired and cannot touch the next one.
interface Attempt {
  fiber: Fiber | null
  retired: boolean
  readonly teardowns: Set<() => unknown>
  readonly provided: Set<string>
}

interface Entry {
  readonly name: PluginName
  plugin: BuiltinPlugin
  status: PluginStatus
  attempt: Attempt | null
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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class PluginHost {
  readonly hostApi: HostApiVersion = HOST_API
  readonly #root = new Context()
  readonly #slots = new SlotRegistry()
  readonly #entries: Entry[]
  readonly #started: Entry[] = []
  readonly #listeners = new Set<(status: PluginStatus) => void>()
  readonly #safeMode: boolean
  readonly #applyTimeoutMs: number
  readonly #denied: ReadonlySet<string>
  readonly #configUnreadable: boolean
  #boot: Promise<BootReport> | null = null
  #tail: Promise<unknown> = Promise.resolve()
  #disposed = false

  constructor(options: PluginHostOptions) {
    this.#safeMode = options.safeMode ?? false
    this.#applyTimeoutMs = options.applyTimeoutMs ?? 5000
    this.#denied = new Set(options.disabled ?? [])
    this.#configUnreadable = options.configUnreadable ?? false
    this.#entries = Object.entries(options.builtins).map(([raw, plugin]) => this.#newEntry(raw, plugin))
  }

  get slots(): SlotView {
    return this.#slots
  }

  service<T>(key: ServiceKey<T>): T | undefined {
    return checkedService(key, this.#root.get(key.name))
  }

  status(name: string): PluginStatus | undefined {
    return this.#find(name)?.status
  }

  statuses(): readonly PluginStatus[] {
    return this.#entries.map((entry) => entry.status)
  }

  describe(name: string): PluginInfo | undefined {
    const entry = this.#find(name)
    return entry && this.#info(entry)
  }

  list(): readonly PluginInfo[] {
    return this.#entries.map((entry) => this.#info(entry))
  }

  // Counts attempts still allowed to act. One plugin never has two: a retry retires the old attempt first.
  liveFibers(name: string): number {
    const entry = this.#find(name)
    return entry?.attempt && !entry.attempt.retired ? 1 : 0
  }

  subscribe(listener: (status: PluginStatus) => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  boot(): Promise<BootReport> {
    this.#boot ??= this.#enqueue(() => this.#run())
    return this.#boot
  }

  add(name: string, plugin: BuiltinPlugin): Promise<PluginStatus> {
    return this.#operate(async () => {
      if (this.#find(name)) throw new PluginOpError('duplicate-name', `a plugin named ${name} already exists`)
      const entry = this.#newEntry(name, plugin)
      this.#entries.push(entry)
      if (this.#admit(entry)) await this.#start(entry)
      return entry.status
    })
  }

  enable(name: string, options: StartOptions = {}): Promise<PluginStatus> {
    return this.#operate(async () => {
      const entry = this.#need(name)
      if (entry.status.state !== 'disabled') throw this.#illegal(entry, 'enable')
      if (entry.status.reason === 'safe-mode') throw new PluginOpError('safe-mode', `${name} stays disabled while Mishu runs in safe mode`)
      if (entry.status.reason === 'config-unreadable') throw new PluginOpError('config-unreadable', `${name} stays disabled while plugins.json is unreadable`)
      return this.#restart(entry, options)
    })
  }

  retry(name: string, options: StartOptions = {}): Promise<PluginStatus> {
    return this.#operate(async () => {
      const entry = this.#need(name)
      if (entry.status.state !== 'failed') throw this.#illegal(entry, 'retry')
      return this.#restart(entry, options)
    })
  }

  disable(name: string, options: StopOptions = {}): Promise<PluginStatus> {
    return this.#operate(async () => {
      const entry = this.#need(name)
      if (entry.status.state !== 'active' && entry.status.state !== 'failed') throw this.#illegal(entry, 'disable')
      await this.#takeDown(entry, options, { name: entry.name, state: 'disabled', reason: 'user' })
      return entry.status
    })
  }

  remove(name: string, options: StopOptions = {}): Promise<void> {
    return this.#operate(async () => {
      const entry = this.#need(name)
      await this.#takeDown(entry, options, { name: entry.name, state: 'removed' })
    })
  }

  async dispose(): Promise<void> {
    await this.#enqueue(async () => {
      this.#disposed = true
      for (const entry of this.#started.splice(0).reverse()) {
        const attempt = entry.attempt
        if (attempt) attempt.retired = true
        if (entry.status.state === 'active') await attempt?.fiber?.dispose()
      }
    })
  }

  #newEntry(raw: string, plugin: BuiltinPlugin): Entry {
    const parsed = PluginName.safeParse(raw)
    if (!parsed.success) throw new TypeError(`built-in plugin name "${raw}" is invalid: ${parsed.error.issues[0]?.message ?? ''}`)
    return { name: parsed.data, plugin, status: { name: parsed.data, state: 'installed' }, attempt: null }
  }

  #find(name: string): Entry | undefined {
    return this.#entries.find((entry) => entry.name === name)
  }

  #need(name: string): Entry {
    const entry = this.#find(name)
    if (!entry) throw new PluginOpError('unknown-plugin', `no plugin named ${name}`)
    return entry
  }

  #illegal(entry: Entry, verb: string): PluginOpError {
    return new PluginOpError('illegal-transition', `cannot ${verb} ${entry.name} while it is ${entry.status.state}`)
  }

  // One queue for every change: a transition touches only its own plugin and the dependents it names, and a hung apply times out, so the queue always drains.
  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#tail.then(task)
    this.#tail = run.catch(() => undefined)
    return run
  }

  #operate<T>(task: () => Promise<T>): Promise<T> {
    return this.#enqueue(() => {
      if (this.#disposed) return Promise.reject(new PluginOpError('disposed', 'the plugin host is shut down'))
      return task()
    })
  }

  #info(entry: Entry): PluginInfo {
    const { plugin } = entry
    return {
      name: entry.name,
      essential: plugin.essential === true,
      ...(plugin.version === undefined ? {} : { version: plugin.version }),
      ...(plugin.description === undefined ? {} : { description: plugin.description }),
      provides: (plugin.provides ?? []).map((key) => key.name),
      injects: (plugin.inject ?? []).map((key) => key.name),
      dependents: this.#dependentsOf(entry).map((dependent) => dependent.name),
      status: entry.status,
    }
  }

  async #run(): Promise<BootReport> {
    const skipped: PluginName[] = []
    const startable: Entry[] = []
    for (const entry of [...this.#entries]) {
      if (this.#safeMode && entry.plugin.essential !== true) skipped.push(entry.name)
      if (this.#admit(entry)) startable.push(entry)
    }
    while (startable.length > 0) {
      const next = this.#nextToStart(startable)
      startable.splice(startable.indexOf(next), 1)
      await this.#start(next)
    }
    return { safeMode: this.#safeMode, skipped }
  }

  // The user's choices come first, then what the host cannot run. Essential plugins ignore the first two.
  #admit(entry: Entry): boolean {
    const { plugin, name } = entry
    if (plugin.essential !== true) {
      if (this.#safeMode) return this.#park(entry, 'safe-mode')
      if (this.#configUnreadable) return this.#park(entry, 'config-unreadable')
      if (this.#denied.has(name)) return this.#park(entry, 'user')
    }
    const error = this.#hostApiError(entry)
    if (error) {
      this.#fail(entry, error)
      return false
    }
    return true
  }

  #park(entry: Entry, reason: DisabledReason): false {
    this.#set(entry, { name: entry.name, state: 'disabled', reason })
    return false
  }

  #hostApiError(entry: Entry): PluginError | null {
    const check = entry.plugin.minHostApi === undefined ? null : checkHostApi(entry.plugin.minHostApi, this.hostApi)
    return check && check.kind !== 'compatible' ? { code: check.kind, message: check.message } : null
  }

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

  async #restart(entry: Entry, options: StartOptions): Promise<PluginStatus> {
    if (options.plugin) entry.plugin = options.plugin
    await this.#start(entry)
    if (options.cascade === true && entry.status.state === 'active') await this.#restartDependents()
    return entry.status
  }

  // Cascade after a provider comes back: every plugin that failed for want of a service tries again, in registry order, until a pass starts nothing.
  async #restartDependents(): Promise<void> {
    for (let progressed = true; progressed; ) {
      progressed = false
      for (const entry of [...this.#entries]) {
        const { status, plugin } = entry
        const ready = status.state === 'failed' && status.error.code === 'missing-service' && (plugin.inject ?? []).every((key) => this.#root.get(key.name) !== undefined)
        if (!ready) continue
        await this.#start(entry)
        progressed = progressed || entry.status.state === 'active'
      }
    }
  }

  // The plugins that stop when `target` stops: every active plugin left with no active plugin that actually provided a service it injects, repeated until nothing more is left behind. Latest started first.
  #dependentsOf(target: Entry): Entry[] {
    if (target.status.state !== 'active') return []
    const gone = new Set<Entry>([target])
    const lost = (entry: Entry) =>
      (entry.plugin.inject ?? []).some((key) => {
        const providers = this.#entries.filter((other) => other.status.state === 'active' && other.attempt?.provided.has(key.name) === true)
        return providers.length > 0 && providers.every((provider) => gone.has(provider))
      })
    for (let grew = true; grew; ) {
      grew = false
      for (const entry of this.#started) {
        if (entry.status.state === 'active' && !gone.has(entry) && lost(entry)) {
          gone.add(entry)
          grew = true
        }
      }
    }
    gone.delete(target)
    return this.#started.filter((entry) => gone.has(entry)).reverse()
  }

  // Dependents stop first, then `entry`, so no plugin ever runs on a stopped service. They end as failed(missing-service) and `entry` ends in `final`.
  async #takeDown(entry: Entry, options: StopOptions, final: PluginStatus): Promise<void> {
    if (entry.plugin.essential === true) throw new PluginOpError('essential', `${entry.name} is essential and cannot be ${final.state === 'removed' ? 'removed' : 'disabled'}`)
    const dependents = this.#dependentsOf(entry)
    if (dependents.length > 0 && options.cascade !== true) {
      const names = dependents.map((dependent) => dependent.name)
      throw new PluginOpError('has-dependents', `${entry.name} is needed by ${names.join(', ')}`, names)
    }
    for (const dependent of dependents) await this.#stop(dependent)
    if (entry.status.state === 'active') await this.#stop(entry)
    this.#set(entry, final)
    if (final.state === 'removed') this.#entries.splice(this.#entries.indexOf(entry), 1)
    for (const dependent of [...dependents].reverse()) {
      const lacking = (dependent.plugin.inject ?? []).find((key) => this.#root.get(key.name) === undefined)
      this.#fail(dependent, { code: 'missing-service', message: this.#missingServiceMessage(lacking?.name ?? '') })
    }
  }

  async #stop(entry: Entry): Promise<void> {
    this.#set(entry, { name: entry.name, state: 'stopping' })
    const fiber = this.#retire(entry)
    // A teardown that never returns must not hold the queue.
    if (fiber) await settle(fiber.dispose(), this.#applyTimeoutMs)
  }

  async #start(entry: Entry): Promise<void> {
    const inject = entry.plugin.inject ?? []
    const apiError = this.#hostApiError(entry)
    if (apiError) {
      this.#failBefore(entry, apiError)
      return
    }
    const missing = inject.find((key) => this.#root.get(key.name) === undefined)
    if (missing) {
      this.#failBefore(entry, { code: 'missing-service', message: this.#missingServiceMessage(missing.name) })
      return
    }
    this.#set(entry, { name: entry.name, state: 'starting' })
    // No cordis `inject`: it makes a provider's unload wait for every dependent's apply, so one hung consumer would hang dispose().
    // A fresh fiber for every start, because cordis cannot restart a disposed one.
    const attempt: Attempt = { fiber: null, retired: false, teardowns: new Set(), provided: new Set() }
    entry.attempt = attempt
    const fiber = this.#root.plugin({
      name: entry.name,
      apply: (ctx: Context) => entry.plugin.apply(this.#contextFor(entry, attempt, ctx)),
    })
    attempt.fiber = fiber
    this.#started.push(entry)
    const outcome = await settle(fiber, this.#applyTimeoutMs)
    switch (outcome.kind) {
      case 'ok':
        this.#set(entry, { name: entry.name, state: 'active' })
        return
      case 'threw':
        this.#fail(entry, { code: 'apply-failed', message: messageOf(outcome.error) })
        return
      case 'timeout':
        this.#fail(entry, { code: 'apply-timeout', message: `apply did not finish within ${String(this.#applyTimeoutMs)} ms` })
        return
    }
  }

  #contextFor(entry: Entry, attempt: Attempt, ctx: Context): PluginContext {
    const { name, plugin } = entry
    const assertRunning = () => {
      if (attempt.retired) throw new Error(`plugin ${name} is no longer running`)
    }
    return {
      name,
      hostApi: this.hostApi,
      provide: (key, value) => {
        assertRunning()
        if (!declares(plugin.provides, key.name)) throw new Error(`plugin ${name} provides "${key.name}" without declaring it`)
        if (!key.accepts(value)) throw new Error(`plugin ${name} provides "${key.name}" with a value its key rejects`)
        attempt.teardowns.add(ctx.provide(key.name, value))
        attempt.provided.add(key.name)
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
        attempt.teardowns.add(dispose)
        return () => {
          attempt.teardowns.delete(dispose)
          return dispose()
        }
      },
      effect: (setup) => {
        assertRunning()
        attempt.teardowns.add(ctx.effect(setup))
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
        case 'stopping':
        case 'removed':
          return `${provider.name} is ${provider.status.state}`
      }
    })
    return `needs service "${service}"; its provider${providers.length === 1 ? '' : 's'} ${clauses.join('; ')}`
  }

  // A plugin that never started has no attempt to fail, and one whose state was never `starting` may not go through it.
  #failBefore(entry: Entry, error: PluginError): void {
    if (entry.status.state !== 'installed') this.#set(entry, { name: entry.name, state: 'starting' })
    this.#fail(entry, error)
  }

  #fail(entry: Entry, error: PluginError): void {
    const fiber = this.#retire(entry)
    // Cordis settles the dispose of a hung apply only when the apply itself ends.
    if (fiber) void fiber.dispose().catch((cause: unknown) => { this.#root.logger.error(cause) })
    this.#set(entry, { name: entry.name, state: 'failed', error })
  }

  // The attempt stops acting first, then its registrations go. Returns the fiber to dispose, and drops the plugin from the start order.
  #retire(entry: Entry): Fiber | null {
    const attempt = entry.attempt
    entry.attempt = null
    const at = this.#started.indexOf(entry)
    if (at >= 0) this.#started.splice(at, 1)
    if (!attempt) return null
    attempt.retired = true
    for (const teardown of [...attempt.teardowns].reverse()) {
      new Promise((resolve) => {
        resolve(teardown())
      }).catch((error: unknown) => {
        this.#root.logger.error(error)
      })
    }
    attempt.teardowns.clear()
    return attempt.fiber
  }

  #set(entry: Entry, next: PluginStatus): void {
    if (!canTransition(entry.status.state, next.state)) {
      throw new Error(`plugin ${entry.name}: illegal transition ${entry.status.state} -> ${next.state}`)
    }
    entry.status = next
    for (const listener of this.#listeners) {
      try {
        listener(next)
      } catch (error) {
        this.#root.logger.error(error)
      }
    }
  }
}
