import { Context } from '@deepseek-ai/cordis'
import type { Fiber } from '@deepseek-ai/cordis'
import { messageOf, PluginName } from '@mishu/protocol'
import type { HostApiVersion, PluginDisabledReason, SlotName, SlotPayload } from '@mishu/protocol'
import { checkHostApi, HOST_API } from './host-api.ts'
import { canTransition } from './lifecycle.ts'
import type { LifecycleState } from './lifecycle.ts'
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

export type LivePluginStatus =
  | { readonly name: PluginName; readonly state: 'installed' | 'starting' | 'active' | 'stopping' }
  | { readonly name: PluginName; readonly state: 'failed'; readonly error: PluginError }
  | { readonly name: PluginName; readonly state: 'disabled'; readonly reason: PluginDisabledReason }

export type PluginStatus = LivePluginStatus | { readonly name: PluginName; readonly state: 'removed' }

export interface PluginInfo {
  readonly name: PluginName
  readonly essential: boolean
  readonly version?: string
  readonly description?: string
  readonly provides: readonly string[]
  readonly injects: readonly string[]
  readonly dependents: readonly PluginName[]
  readonly hungAttempts: number
  readonly status: LivePluginStatus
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
  | 'hung-attempt'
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
  readonly confirmHung?: boolean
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

interface StartAttempt {
  fiber: Fiber | null
  superseded: boolean
  applying: boolean
  readonly teardowns: Set<() => unknown>
  readonly provided: Set<string>
}

interface Entry {
  readonly name: PluginName
  plugin: BuiltinPlugin
  status: LivePluginStatus
  attempt: StartAttempt | null
  abandoned: readonly StartAttempt[]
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

function providesNow(entry: Entry, service: string): boolean {
  return entry.status.state === 'active' && entry.attempt?.provided.has(service) === true
}

function closureOfLostProviders(entries: readonly Entry[], startOrder: readonly Entry[], target: Entry): Set<Entry> {
  const gone = new Set<Entry>([target])
  const lost = (entry: Entry) =>
    (entry.plugin.inject ?? []).some((key) => {
      const providers = entries.filter((other) => providesNow(other, key.name))
      return providers.length > 0 && providers.every((provider) => gone.has(provider))
    })
  for (let grew = true; grew; ) {
    grew = false
    for (const entry of startOrder) {
      if (entry.status.state === 'active' && !gone.has(entry) && lost(entry)) {
        gone.add(entry)
        grew = true
      }
    }
  }
  gone.delete(target)
  return gone
}

function hungCount(entry: Entry): number {
  return entry.abandoned.filter((attempt) => attempt.applying).length
}

export class PluginHost {
  readonly hostApi: HostApiVersion = HOST_API
  readonly #root = new Context()
  readonly #slots = new SlotRegistry()
  readonly #entries: Entry[]
  readonly #started: Entry[] = []
  readonly #listeners = new Set<(status: PluginStatus) => void>()
  readonly #applyTimeoutMs: number
  readonly #denied: ReadonlySet<string>
  readonly #configUnreadable: boolean
  #safeMode: boolean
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

  get safeMode(): boolean {
    return this.#safeMode
  }

  status(name: string): LivePluginStatus | undefined {
    return this.#find(name)?.status
  }

  statuses(): readonly LivePluginStatus[] {
    return this.#entries.map((entry) => entry.status)
  }

  list(): readonly PluginInfo[] {
    return this.#entries.map((entry) => this.#info(entry))
  }

  subscribe(listener: (status: PluginStatus) => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  boot(): Promise<BootReport> {
    this.#boot ??= this.#serialize(() => this.#run())
    return this.#boot
  }

  add(name: string, plugin: BuiltinPlugin): Promise<LivePluginStatus> {
    return this.#operate(async () => {
      if (this.#find(name)) throw new PluginOpError('duplicate-name', `a plugin named ${name} already exists`)
      const entry = this.#newEntry(name, plugin)
      this.#entries.push(entry)
      if (this.#admit(entry)) await this.#start(entry)
      return entry.status
    })
  }

  enable(name: string, options: StartOptions = {}): Promise<LivePluginStatus> {
    return this.#operate(async () => {
      const entry = this.#need(name)
      if (entry.status.state !== 'disabled') throw this.#illegal(entry, 'enable')
      if (this.#safeMode && entry.plugin.essential !== true) throw new PluginOpError('safe-mode', `${name} stays disabled while Mishu runs in safe mode`)
      if (entry.status.reason === 'config-unreadable') throw new PluginOpError('config-unreadable', `${name} stays disabled while plugins.json is unreadable`)
      return this.#restart(entry, options)
    })
  }

  retry(name: string, options: StartOptions = {}): Promise<LivePluginStatus> {
    return this.#operate(async () => {
      const entry = this.#need(name)
      if (entry.status.state !== 'failed') throw this.#illegal(entry, 'retry')
      return this.#restart(entry, options)
    })
  }

  disable(name: string, options: StopOptions = {}): Promise<LivePluginStatus> {
    return this.#operate(async () => {
      const entry = this.#need(name)
      if (entry.status.state !== 'active' && entry.status.state !== 'failed') throw this.#illegal(entry, 'disable')
      await this.#takeDown(entry, options, 'disable')
      return entry.status
    })
  }

  remove(name: string, options: StopOptions = {}): Promise<void> {
    return this.#operate(async () => {
      const entry = this.#need(name)
      await this.#takeDown(entry, options, 'remove')
    })
  }

  enterSafeMode(): Promise<void> {
    return this.#operate(async () => {
      if (this.#safeMode) return
      this.#safeMode = true
      for (const entry of [...this.#started].reverse()) {
        if (entry.plugin.essential === true || entry.status.state !== 'active') continue
        await this.#stop(entry)
        this.#holdForSafeMode(entry)
      }
      for (const entry of this.#entries) {
        if (entry.plugin.essential !== true && entry.status.state === 'failed') this.#holdForSafeMode(entry)
      }
    })
  }

  #holdForSafeMode(entry: Entry): void {
    this.#set(entry, { name: entry.name, state: 'disabled', reason: 'safe-mode' })
  }

  leaveSafeMode(): Promise<void> {
    return this.#operate(async () => {
      if (!this.#safeMode) return
      this.#safeMode = false
      const held = this.#entries.filter((entry) => entry.status.state === 'disabled' && entry.status.reason === 'safe-mode')
      const hung: Entry[] = []
      const idle: Entry[] = []
      for (const entry of held) (hungCount(entry) > 0 ? hung : idle).push(entry)
      for (const entry of hung) {
        this.#fail(entry, { code: 'apply-timeout', message: 'an earlier start never finished, so leaving safe mode did not start it again; retry to confirm' })
      }
      await this.#startInOrder(idle)
    })
  }

  async dispose(): Promise<void> {
    await this.#serialize(async () => {
      this.#disposed = true
      for (const entry of this.#started.splice(0).reverse()) {
        const attempt = entry.attempt
        if (attempt) attempt.superseded = true
        if (entry.status.state === 'active') await attempt?.fiber?.dispose()
      }
    })
  }

  #newEntry(raw: string, plugin: BuiltinPlugin): Entry {
    const parsed = PluginName.safeParse(raw)
    if (!parsed.success) throw new TypeError(`built-in plugin name "${raw}" is invalid: ${parsed.error.issues[0]?.message ?? ''}`)
    return { name: parsed.data, plugin, status: { name: parsed.data, state: 'installed' }, attempt: null, abandoned: [] }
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

  #serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#tail.then(task)
    this.#tail = run.catch(() => undefined)
    return run
  }

  #operate<T>(task: () => Promise<T>): Promise<T> {
    return this.#serialize(() => {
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
      hungAttempts: hungCount(entry),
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
    await this.#startInOrder(startable)
    return { safeMode: this.#safeMode, skipped }
  }

  async #startInOrder(waiting: Entry[]): Promise<void> {
    const rest = [...waiting]
    while (rest.length > 0) {
      const next = this.#nextToStart(rest)
      rest.splice(rest.indexOf(next), 1)
      await this.#start(next)
    }
  }

  #admit(entry: Entry): boolean {
    const reason = this.#userHold(entry)
    if (reason === null) return true
    this.#set(entry, { name: entry.name, state: 'disabled', reason })
    return false
  }

  #userHold(entry: Entry): PluginDisabledReason | null {
    if (entry.plugin.essential === true) return null
    if (this.#configUnreadable) return 'config-unreadable'
    if (this.#denied.has(entry.name)) return 'user'
    return this.#safeMode ? 'safe-mode' : null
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

  async #restart(entry: Entry, options: StartOptions): Promise<LivePluginStatus> {
    if (hungCount(entry) > 0 && options.confirmHung !== true) {
      throw new PluginOpError('hung-attempt', `an earlier start of ${entry.name} never finished and may still hold ports or files; starting it again runs a second copy next to it`)
    }
    if (options.plugin) entry.plugin = options.plugin
    await this.#start(entry)
    if (options.cascade === true && entry.status.state === 'active') await this.#retryMissingServiceFailures()
    return entry.status
  }

  async #retryMissingServiceFailures(): Promise<void> {
    for (let progressed = true; progressed; ) {
      progressed = false
      for (const entry of [...this.#entries]) {
        const { status, plugin } = entry
        const ready = status.state === 'failed' && status.error.code === 'missing-service' && hungCount(entry) === 0 && (plugin.inject ?? []).every((key) => this.#root.get(key.name) !== undefined)
        if (!ready) continue
        await this.#start(entry)
        progressed = progressed || entry.status.state === 'active'
      }
    }
  }

  #dependentsOf(target: Entry): Entry[] {
    if (target.status.state !== 'active') return []
    const gone = closureOfLostProviders(this.#entries, this.#started, target)
    return this.#started.filter((entry) => gone.has(entry)).reverse()
  }

  async #takeDown(entry: Entry, options: StopOptions, verb: 'disable' | 'remove'): Promise<void> {
    if (entry.plugin.essential === true) throw new PluginOpError('essential', `${entry.name} is essential and cannot be ${verb === 'remove' ? 'removed' : 'disabled'}`)
    const dependents = this.#dependentsOf(entry)
    if (dependents.length > 0 && options.cascade !== true) {
      const names = dependents.map((dependent) => dependent.name)
      throw new PluginOpError('has-dependents', `${entry.name} is needed by ${names.join(', ')}`, names)
    }
    for (const dependent of dependents) await this.#stop(dependent)
    await this.#settleTarget(entry, verb)
    this.#failDependents(dependents)
  }

  async #settleTarget(entry: Entry, verb: 'disable' | 'remove'): Promise<void> {
    if (entry.status.state === 'active') await this.#stop(entry)
    if (verb === 'disable') {
      this.#set(entry, { name: entry.name, state: 'disabled', reason: 'user' })
      return
    }
    this.#requireTransition(entry, 'removed')
    this.#entries.splice(this.#entries.indexOf(entry), 1)
    this.#announce({ name: entry.name, state: 'removed' })
  }

  #failDependents(dependents: readonly Entry[]): void {
    for (const dependent of [...dependents].reverse()) {
      const lacking = (dependent.plugin.inject ?? []).find((key) => this.#root.get(key.name) === undefined)
      this.#fail(dependent, { code: 'missing-service', message: this.#missingServiceMessage(lacking?.name ?? '') })
    }
  }

  #bounded(pending: PromiseLike<unknown>): Promise<Settled> {
    return settle(pending, this.#applyTimeoutMs)
  }

  async #stop(entry: Entry): Promise<void> {
    this.#set(entry, { name: entry.name, state: 'stopping' })
    const fiber = this.#retire(entry)
    if (fiber) await this.#bounded(fiber.dispose())
  }

  async #start(entry: Entry): Promise<void> {
    const inject = entry.plugin.inject ?? []
    const apiError = this.#hostApiError(entry)
    if (apiError) {
      this.#fail(entry, apiError)
      return
    }
    const missing = inject.find((key) => this.#root.get(key.name) === undefined)
    if (missing) {
      this.#fail(entry, { code: 'missing-service', message: this.#missingServiceMessage(missing.name) })
      return
    }
    this.#set(entry, { name: entry.name, state: 'starting' })
    // No cordis `inject`: it makes a provider's unload wait for every dependent's apply, so one hung consumer would hang dispose().
    // A fresh fiber for every start, because cordis cannot restart a disposed one.
    const attempt: StartAttempt = { fiber: null, superseded: false, applying: true, teardowns: new Set(), provided: new Set() }
    entry.attempt = attempt
    const fiber = this.#root.plugin({
      name: entry.name,
      apply: async (ctx: Context) => {
        try {
          await entry.plugin.apply(this.#contextFor(entry, attempt, ctx))
        } finally {
          attempt.applying = false
        }
      },
    })
    attempt.fiber = fiber
    this.#started.push(entry)
    const outcome = await this.#bounded(fiber)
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

  #contextFor(entry: Entry, attempt: StartAttempt, ctx: Context): PluginContext {
    const { name, plugin } = entry
    const assertRunning = () => {
      if (attempt.superseded) throw new Error(`plugin ${name} is no longer running`)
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
          return `${provider.name} is stopping`
      }
    })
    return `needs service "${service}"; its provider${providers.length === 1 ? '' : 's'} ${clauses.join('; ')}`
  }

  #fail(entry: Entry, error: PluginError): void {
    const fiber = this.#retire(entry)
    // Cordis settles the dispose of a hung apply only when the apply itself ends.
    if (fiber) void fiber.dispose().catch((cause: unknown) => { this.#root.logger.error(cause) })
    this.#set(entry, { name: entry.name, state: 'failed', error })
  }

  #retire(entry: Entry): Fiber | null {
    const attempt = entry.attempt
    entry.attempt = null
    this.#leaveStartOrder(entry)
    if (attempt?.applying === true) entry.abandoned = [...entry.abandoned.filter((earlier) => earlier.applying), attempt]
    return attempt ? this.#supersede(attempt) : null
  }

  #leaveStartOrder(entry: Entry): void {
    const at = this.#started.indexOf(entry)
    if (at >= 0) this.#started.splice(at, 1)
  }

  #supersede(attempt: StartAttempt): Fiber | null {
    attempt.superseded = true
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

  #requireTransition(entry: Entry, to: LifecycleState): void {
    if (!canTransition(entry.status.state, to)) {
      throw new Error(`plugin ${entry.name}: illegal transition ${entry.status.state} -> ${to}`)
    }
  }

  #set(entry: Entry, next: LivePluginStatus): void {
    this.#requireTransition(entry, next.state)
    entry.status = next
    this.#announce(next)
  }

  #announce(next: PluginStatus): void {
    for (const listener of this.#listeners) {
      try {
        listener(next)
      } catch (error) {
        this.#root.logger.error(error)
      }
    }
  }
}
