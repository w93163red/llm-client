import { PluginsFrame, PluginView } from '@mishu/protocol'
import type { AppEvents } from './app-events.ts'

export interface PluginsWatch {
  onState(state: PluginsFrame): void
  onProblem(message: string): void
}

export interface PluginsApi {
  watch(handlers: PluginsWatch): () => void
  enable(name: string, confirmHung?: boolean): Promise<PluginView>
  disable(name: string, cascade?: boolean): Promise<PluginView>
  retry(name: string, confirmHung?: boolean): Promise<PluginView>
  add(path: string): Promise<PluginView>
  remove(name: string, cascade?: boolean): Promise<void>
  setSafeMode(on: boolean): Promise<void>
  restartServer(safeMode: boolean): Promise<void>
}

export type PluginsTransport = (path: string, method: 'GET' | 'POST' | 'DELETE', body?: unknown) => Promise<unknown>

const BASE = '/api/plugins'
export const RESTART_PATH = '/__mishu/restart'
const at = (name: string, tail = '') => `${BASE}/${encodeURIComponent(name)}${tail}`
const restartDependents = (confirmHung: boolean) => ({ cascade: true, confirmHung })

export function createHttpPluginsApi(send: PluginsTransport, events: AppEvents): PluginsApi {
  return {
    watch: (handlers) => events.watch('plugins', PluginsFrame, handlers),
    enable: async (name, confirmHung = false) => PluginView.parse(await send(at(name, '/enable'), 'POST', restartDependents(confirmHung))),
    disable: async (name, cascade = false) => PluginView.parse(await send(at(name, '/disable'), 'POST', { cascade })),
    retry: async (name, confirmHung = false) => PluginView.parse(await send(at(name, '/retry'), 'POST', restartDependents(confirmHung))),
    add: async (path) => PluginView.parse(await send(BASE, 'POST', { path })),
    remove: async (name, cascade = false) => {
      await send(`${at(name)}${cascade ? '?cascade=1' : ''}`, 'DELETE')
    },
    setSafeMode: async (on) => {
      await send(`${BASE}/safe-mode`, 'POST', { on })
    },
    restartServer: async (safeMode) => {
      await send(RESTART_PATH, 'POST', { safeMode })
    },
  }
}
