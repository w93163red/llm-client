import type { CrashLoop, PluginsFrame, PluginView, RestartSupport } from '@mishu/protocol'
import { ApiRequestError } from './client.ts'
import type { TopicHandlers } from './app-events.ts'
import type { PluginsApi } from './plugins.ts'

const SEED: readonly PluginView[] = [
  { name: 'acp-runtime', source: 'builtin', essential: true, state: 'active', description: 'Runs coding agents over ACP and keeps the sessions. Mishu cannot work without it.', provides: ['agents', 'sessions', 'mcpServers', 'attachments'], injects: [], dependents: [], hungAttempts: 0 },
  { name: 'agent-comms', source: 'builtin', essential: false, state: 'active', description: 'Lets agents hand work to each other and send messages, and adds the Tasks and Messages tabs.', provides: ['agentComms'], injects: ['sessions', 'agents', 'mcpServers'], dependents: [], hungAttempts: 0 },
  { name: 'skill-review', source: 'builtin', essential: false, state: 'active', description: 'Reviews finished sessions and saves what the agent learned as skills.', provides: ['skillReview'], injects: ['agents', 'sessions'], dependents: [], hungAttempts: 0 },
  { name: 'terminal', source: 'builtin', essential: false, state: 'active', description: 'Gives each session a terminal panel with its own shell.', provides: ['terminals'], injects: ['sessions'], dependents: [], hungAttempts: 0 },
]

function cleared(plugin: PluginView, ...drop: ('error' | 'disabledReason')[]): PluginView {
  const copy = { ...plugin }
  if (drop.includes('error')) delete copy.error
  if (drop.includes('disabledReason')) delete copy.disabledReason
  return copy
}

const settled = <A extends unknown[], R>(task: (...args: A) => R) => (...args: A): Promise<R> => new Promise((resolve) => { resolve(task(...args)) })

const conflict = (message: string, dependents: readonly string[] = []) => new ApiRequestError(message, 409, 'conflict', dependents)
const HUNG_WARNING = 'an earlier start of that plugin never finished and may still hold ports or files; starting it again runs a second copy next to it'

export interface MockPluginsOptions {
  readonly safeMode?: boolean
  readonly crashLoop?: CrashLoop
  readonly hangs?: readonly string[]
  readonly restart?: RestartSupport
  readonly startCrashes?: number
}

export function createMockPlugins(options: MockPluginsOptions = {}): PluginsApi {
  let plugins: PluginView[] = SEED.map((plugin) => ({ ...plugin }))
  let safeMode = false
  let boot = 1
  const watchers = new Set<TopicHandlers<PluginsFrame>>()
  const state = (): PluginsFrame => ({
    plugins: plugins.map((plugin) => ({ ...plugin })),
    safeMode,
    ...(options.crashLoop === undefined || safeMode ? {} : { crashLoop: options.crashLoop }),
    warnings: [],
    server: {
      id: `mock-${String(boot)}`,
      restart: options.restart ?? 'shell',
      ...(safeMode && options.startCrashes !== undefined ? { startCrashes: options.startCrashes } : {}),
    },
  })
  const announce = () => {
    for (const watcher of watchers) watcher.onState(state())
  }

  const find = (name: string): PluginView => {
    const found = plugins.find((plugin) => plugin.name === name)
    if (!found) throw new ApiRequestError(`no plugin named ${name}`, 404, 'not-found')
    return found
  }
  const replace = (next: PluginView): PluginView => {
    plugins = plugins.map((plugin) => (plugin.name === next.name ? next : plugin))
    return next
  }
  const provided = (service: string) => plugins.some((plugin) => plugin.state === 'active' && plugin.provides.includes(service))
  const dependentsOf = (name: string): string[] => {
    const target = plugins.find((plugin) => plugin.name === name)
    if (target?.state !== 'active') return []
    return plugins
      .filter((plugin) => plugin.name !== name && plugin.state === 'active' && plugin.injects.some((service) => target.provides.includes(service) && !plugins.some((other) => other.name !== name && other.state === 'active' && other.provides.includes(service))))
      .map((plugin) => plugin.name)
  }
  const refresh = () => {
    plugins = plugins.map((plugin) => ({ ...plugin, dependents: dependentsOf(plugin.name) }))
  }
  const start = (plugin: PluginView): PluginView => {
    const lacking = plugin.injects.find((service) => !provided(service))
    const rest = cleared(plugin, 'error', 'disabledReason')
    if (lacking !== undefined) return { ...rest, state: 'failed', error: { code: 'missing-service', message: `needs service "${lacking}"` } }
    if (options.hangs?.includes(plugin.name) === true) return { ...rest, state: 'failed', hungAttempts: plugin.hungAttempts + 1, error: { code: 'apply-timeout', message: 'apply did not finish within 5000 ms' } }
    if (plugin.path?.includes('broken') === true) return { ...rest, state: 'failed', error: { code: 'apply-failed', message: 'config missing' } }
    return { ...rest, state: 'active' }
  }
  const stopWithDependents = (name: string, cascade: boolean, final: (plugin: PluginView) => PluginView | null): void => {
    const target = find(name)
    if (target.essential) throw conflict(`${name} is essential and cannot be disabled`)
    const dependents = dependentsOf(name)
    if (dependents.length > 0 && !cascade) throw conflict(`${name} is needed by ${dependents.join(', ')}`, dependents)
    for (const dependent of dependents) {
      replace({ ...find(dependent), state: 'failed', error: { code: 'missing-service', message: `needs a service that ${name} provided` } })
    }
    const next = final(target)
    plugins = next === null ? plugins.filter((plugin) => plugin.name !== name) : plugins.map((plugin) => (plugin.name === name ? next : plugin))
  }

  const entering = (): void => {
    for (const plugin of plugins.filter((p) => !p.essential && (p.state === 'active' || p.state === 'failed'))) {
      replace({ ...cleared(plugin, 'error'), state: 'disabled', disabledReason: 'safe-mode' })
    }
  }
  const leaving = (): void => {
    for (const plugin of plugins.filter((p) => p.disabledReason === 'safe-mode')) replace(start(plugin))
  }
  const needConfirmation = (plugin: PluginView, confirmHung: boolean): void => {
    if (plugin.hungAttempts > 0 && !confirmHung) throw new ApiRequestError(HUNG_WARNING, 409, 'hung-attempt')
  }

  if (options.safeMode === true) {
    safeMode = true
    entering()
  }
  refresh()
  return {
    watch(handlers) {
      watchers.add(handlers)
      queueMicrotask(() => { if (watchers.has(handlers)) handlers.onState(state()) })
      return () => { watchers.delete(handlers) }
    },
    enable: settled((name, confirmHung = false) => {
      const plugin = find(name)
      if (plugin.state !== 'disabled') throw conflict(`cannot enable ${name} while it is ${plugin.state}`)
      if (safeMode) throw conflict(`${name} stays disabled while Mishu runs in safe mode`)
      needConfirmation(plugin, confirmHung)
      replace(start(plugin))
      for (const other of plugins.filter((p) => p.state === 'failed' && p.error?.code === 'missing-service' && p.hungAttempts === 0)) replace(start(other))
      refresh()
      announce()
      return find(name)
    }),
    retry: settled((name, confirmHung = false) => {
      const plugin = find(name)
      if (plugin.state !== 'failed') throw conflict(`cannot retry ${name} while it is ${plugin.state}`)
      needConfirmation(plugin, confirmHung)
      replace(start(plugin))
      refresh()
      announce()
      return find(name)
    }),
    disable: settled((name, cascade = false) => {
      const state = find(name).state
      if (state !== 'active' && state !== 'failed') throw conflict(`cannot disable ${name} while it is ${state}`)
      stopWithDependents(name, cascade, (plugin) => ({ ...cleared(plugin, 'error'), state: 'disabled', disabledReason: 'user' }))
      refresh()
      announce()
      return find(name)
    }),
    add: settled((path) => {
      const name = path.split('/').filter((part) => part !== '').at(-1) ?? ''
      if (path === '' || name === '') throw new ApiRequestError('path is required', 400, 'bad-request')
      if (plugins.some((plugin) => plugin.name === name)) throw conflict(`${name} is already added`)
      const draft: PluginView = { name, source: 'local', path, version: '0.1.0', essential: false, state: 'installed', provides: [], injects: [], dependents: [], hungAttempts: 0 }
      const added = safeMode ? { ...draft, state: 'disabled' as const, disabledReason: 'safe-mode' as const } : start(draft)
      plugins = [...plugins, added]
      refresh()
      announce()
      return added
    }),
    remove: settled((name, cascade = false) => {
      const plugin = find(name)
      if (plugin.source !== 'local') throw conflict(`${name} is built in and cannot be removed; disable it instead`)
      stopWithDependents(name, cascade, () => null)
      refresh()
      announce()
    }),
    restartServer: settled((on) => {
      boot += 1
      safeMode = on
      plugins = plugins.map((plugin) => (plugin.disabledReason === 'user' ? plugin : { ...cleared(plugin, 'error', 'disabledReason'), hungAttempts: 0, state: 'installed' }))
      for (const plugin of plugins.filter((p) => p.state === 'installed')) replace(start(plugin))
      if (on) entering()
      refresh()
      announce()
    }),
    setSafeMode: settled((on) => {
      if (on === safeMode) return
      safeMode = on
      if (on) entering()
      else leaving()
      refresh()
      announce()
    }),
  }
}
