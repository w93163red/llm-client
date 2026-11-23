import type { PluginsFrame, SlotEntryView, SlotName } from '@mishu/protocol'
import { ApiRequestError } from '../../../src/api/client.ts'
import type { Api } from '../../../src/api/client.ts'
import type { TopicHandlers } from '../../../src/api/app-events.ts'
import { createMockApi } from '../../../src/api/mock.ts'

const DEMO_ENTRIES: Partial<Record<SlotName, SlotEntryView[]>> = {
  'rail.entry': [
    { plugin: 'demo-ui', id: 'runs', order: 1, payload: { label: 'Demo runs', icon: 'file-text', badge: { kind: 'count', value: 2 } } },
    { plugin: 'demo-ui', id: 'broken', order: 2, payload: { label: 'Broken page', icon: 'bot' } },
    { plugin: 'demo-ui', id: 'ghost', order: 3, payload: { label: 'Ghost page', icon: 'sigma' } },
  ],
  'panel.tab': [{ plugin: 'demo-ui', id: 'run', order: 20, payload: { label: 'Demo' } }],
  'settings.section': [{ plugin: 'demo-ui', id: 'settings', order: 30, payload: { page: { id: 'demo', label: 'Demo settings', icon: 'flask-conical' } } }],
}

export interface DemoWorld {
  readonly api: Api
  setEnabled(on: boolean): void
}

export function demoWorld({ noSessions = false }: { noSessions?: boolean } = {}): DemoWorld {
  let enabled = true
  const watchers = new Set<TopicHandlers<PluginsFrame>>()
  const base = createMockApi()
  const frame = (): PluginsFrame => ({ plugins: [], safeMode: false, warnings: [], server: { id: 'test', restart: 'shell' } })
  const api: Api = {
    ...base,
    ...(noSessions ? { listSessions: () => Promise.resolve([]) } : {}),
    slot: async (name) => [...(await base.slot(name)), ...(enabled ? (DEMO_ENTRIES[name] ?? []) : [])],
    request: (path) => (enabled && path === '/api/demo/hello' ? Promise.resolve({ greeting: 'hello from the demo plugin' }) : Promise.reject(new ApiRequestError('the demo-ui plugin is not running', 404, 'not-found'))),
    plugins: {
      ...base.plugins,
      watch: (handlers) => {
        watchers.add(handlers)
        queueMicrotask(() => { handlers.onState(frame()) })
        return () => { watchers.delete(handlers) }
      },
    },
  }
  return {
    api,
    setEnabled(on) {
      enabled = on
      for (const watcher of watchers) watcher.onState(frame())
    },
  }
}
