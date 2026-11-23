import { createContext, lazy, useContext, useMemo } from 'react'
import type { ComponentType, LazyExoticComponent, ReactNode } from 'react'
import { ClientHostContext } from '@mishu/plugin-client'
import type { PluginClient, ViewProps } from '@mishu/plugin-client'
import { useApi } from '../state/api-context.tsx'
import { clientHost } from './host.ts'
import type { ClientLoaders } from './clients.ts'

type ViewComponent = LazyExoticComponent<ComponentType<ViewProps>>

export interface PluginClients {
  readonly has: (plugin: string) => boolean
  readonly view: (plugin: string, view: string) => ViewComponent
  readonly forget: (plugin: string, view: string) => void
}

function isPluginClient(value: unknown): value is PluginClient {
  return typeof value === 'object' && value !== null && 'views' in value && typeof value.views === 'object' && value.views !== null
}

export function pluginClients(loaders: ClientLoaders): PluginClients {
  const modules = new Map<string, Promise<PluginClient>>()
  const views = new Map<string, ViewComponent>()
  const moduleOf = (plugin: string): Promise<PluginClient> => {
    const loader = loaders[plugin]
    if (loader === undefined) return Promise.reject(new Error(`${plugin} ships no client module`))
    let loaded = modules.get(plugin)
    if (loaded === undefined) {
      loaded = loader().then((module) => {
        const client = typeof module === 'object' && module !== null && 'default' in module ? module.default : null
        if (!isPluginClient(client)) throw new Error(`the client module of ${plugin} must export default { views }`)
        return client
      })
      modules.set(plugin, loaded)
    }
    return loaded
  }
  return {
    has: (plugin) => Object.hasOwn(loaders, plugin),
    view(plugin, view) {
      const key = `${plugin}/${view}`
      let component = views.get(key)
      if (component === undefined) {
        component = lazy(async () => {
          const found = (await moduleOf(plugin)).views[view]
          if (found === undefined) throw new Error(`${plugin} exports no view named ${view}`)
          return { default: found }
        })
        views.set(key, component)
      }
      return component
    },
    forget(plugin, view) {
      views.delete(`${plugin}/${view}`)
      modules.delete(plugin)
    },
  }
}

const NONE = pluginClients({})

const PluginClientsContext = createContext<PluginClients>(NONE)

export function PluginClientsProvider({ loaders, children }: { loaders: ClientLoaders; children: ReactNode }) {
  const api = useApi()
  const clients = useMemo(() => pluginClients(loaders), [loaders])
  const host = useMemo(() => clientHost(api), [api])
  return (
    <PluginClientsContext value={clients}>
      <ClientHostContext value={host}>{children}</ClientHostContext>
    </PluginClientsContext>
  )
}

export function usePluginClients(): PluginClients {
  return useContext(PluginClientsContext)
}
