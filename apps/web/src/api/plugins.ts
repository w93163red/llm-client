import { PluginsResponse, PluginView } from '@mishu/protocol'

export interface PluginsApi {
  list(): Promise<PluginsResponse>
  enable(name: string): Promise<PluginView>
  disable(name: string, cascade?: boolean): Promise<PluginView>
  retry(name: string): Promise<PluginView>
  add(path: string): Promise<PluginView>
  remove(name: string, cascade?: boolean): Promise<void>
}

export type PluginsTransport = (path: string, method: 'GET' | 'POST' | 'DELETE', body?: unknown) => Promise<unknown>

const BASE = '/api/plugins'
const at = (name: string, tail = '') => `${BASE}/${encodeURIComponent(name)}${tail}`

// Turning a provider back on also restarts what stopped for want of it, so the page never leaves a plugin failed for a reason the user just fixed.
export function createHttpPluginsApi(send: PluginsTransport): PluginsApi {
  return {
    list: async () => PluginsResponse.parse(await send(BASE, 'GET')),
    enable: async (name) => PluginView.parse(await send(at(name, '/enable'), 'POST', { cascade: true })),
    disable: async (name, cascade = false) => PluginView.parse(await send(at(name, '/disable'), 'POST', { cascade })),
    retry: async (name) => PluginView.parse(await send(at(name, '/retry'), 'POST', { cascade: true })),
    add: async (path) => PluginView.parse(await send(BASE, 'POST', { path })),
    remove: async (name, cascade = false) => {
      await send(`${at(name)}${cascade ? '?cascade=1' : ''}`, 'DELETE')
    },
  }
}
