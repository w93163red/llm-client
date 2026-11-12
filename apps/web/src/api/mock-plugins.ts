import type { PluginView } from '@mishu/protocol'
import { ApiRequestError } from './client.ts'
import type { PluginsApi } from './plugins.ts'

const SEED: readonly PluginView[] = [
  { name: 'acp-runtime', source: 'builtin', essential: true, state: 'active', description: 'Runs coding agents over ACP and keeps the sessions. Mishu cannot work without it.', provides: ['agents', 'sessions', 'mcpServers', 'attachments'], injects: [], dependents: [] },
  { name: 'agent-comms', source: 'builtin', essential: false, state: 'active', description: 'Lets agents hand work to each other and send messages, and adds the Tasks and Messages tabs.', provides: ['agentComms'], injects: ['sessions', 'agents', 'mcpServers'], dependents: [] },
  { name: 'skill-review', source: 'builtin', essential: false, state: 'active', description: 'Reviews finished sessions and saves what the agent learned as skills.', provides: ['skillReview'], injects: ['agents', 'sessions'], dependents: [] },
  { name: 'terminal', source: 'builtin', essential: false, state: 'active', description: 'Gives each session a terminal panel with its own shell.', provides: ['terminals'], injects: ['sessions'], dependents: [] },
]

function cleared(plugin: PluginView, ...drop: ('error' | 'disabledReason')[]): PluginView {
  const copy = { ...plugin }
  if (drop.includes('error')) delete copy.error
  if (drop.includes('disabledReason')) delete copy.disabledReason
  return copy
}

const conflict = (message: string, dependents: readonly string[] = []) => new ApiRequestError(message, 409, 'conflict', dependents)

export function createMockPlugins(): PluginsApi {
  let plugins: PluginView[] = SEED.map((plugin) => ({ ...plugin }))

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

  refresh()
  return {
    list: () => Promise.resolve({ plugins: plugins.map((plugin) => ({ ...plugin })), warnings: [] }),
    enable(name) {
      const plugin = find(name)
      if (plugin.state !== 'disabled') return Promise.reject(conflict(`cannot enable ${name} while it is ${plugin.state}`))
      replace(start(plugin))
      for (const other of plugins.filter((p) => p.state === 'failed' && p.error?.code === 'missing-service')) replace(start(other))
      refresh()
      return Promise.resolve(find(name))
    },
    retry(name) {
      const plugin = find(name)
      if (plugin.state !== 'failed') return Promise.reject(conflict(`cannot retry ${name} while it is ${plugin.state}`))
      replace(start(plugin))
      refresh()
      return Promise.resolve(find(name))
    },
    disable(name, cascade = false) {
      try {
        const state = find(name).state
        if (state !== 'active' && state !== 'failed') throw conflict(`cannot disable ${name} while it is ${state}`)
        stopWithDependents(name, cascade, (plugin) => ({ ...cleared(plugin, 'error'), state: 'disabled', disabledReason: 'user' }))
        refresh()
        return Promise.resolve(find(name))
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)))
      }
    },
    add(path) {
      const name = path.split('/').filter((part) => part !== '').at(-1) ?? ''
      if (path === '' || name === '') return Promise.reject(new ApiRequestError('path is required', 400, 'bad-request'))
      if (plugins.some((plugin) => plugin.name === name)) return Promise.reject(conflict(`${name} is already added`))
      const added = start({ name, source: 'local', path, version: '0.1.0', essential: false, state: 'installed', provides: [], injects: [], dependents: [] })
      plugins = [...plugins, added]
      refresh()
      return Promise.resolve(added)
    },
    remove(name, cascade = false) {
      try {
        const plugin = find(name)
        if (plugin.source !== 'local') throw conflict(`${name} is built in and cannot be removed; disable it instead`)
        stopWithDependents(name, cascade, () => null)
        refresh()
        return Promise.resolve()
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)))
      }
    },
  }
}
