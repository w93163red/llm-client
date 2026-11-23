import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break } from '../../../../scripts/verify/breaks.ts'

const SLOT = 'apps/web/src/state/useSlot.ts'
const RAIL = 'apps/web/src/components/Rail.tsx'
const PANEL = 'apps/web/src/components/SidePanel.tsx'
const APP = 'apps/web/src/components/App.tsx'
const VIEW = 'apps/web/src/plugins/PluginView.tsx'
const CLIENTS = 'apps/web/src/plugins/PluginClients.tsx'
const LOADERS = 'apps/web/src/plugins/clients.ts'
const HOST = 'apps/web/src/plugins/host.ts'
const SECTIONS = 'apps/web/src/components/settings/sections.ts'
const ROUTE = 'apps/web/src/state/route.ts'
const TOKENS = 'packages/plugin-client/src/tokens.ts'

const TESTS = [
  'apps/web/test/plugin-ui.test.tsx',
  'apps/web/test/plugin-host-api.test.tsx',
  'apps/web/test/plugin-clients.test.ts',
  'packages/plugin-client/test/tokens.test.ts',
]

const BREAKS: readonly Break[] = [
  { name: 'slots are not re-read when plugins change', file: SLOT, from: 'onState: read,', to: 'onState: () => undefined,' },
  { name: 'an old slot answer overwrites a newer one', file: SLOT, from: 'if (current && turn === latest) setState({ entries: [', to: 'if (current) setState({ entries: [' },
  { name: 'the rail shows no plugin entry', file: RAIL, from: '{pluginEntries.map(', to: '{pluginEntries.slice(0, 0).map(' },
  { name: 'the rail drops the badge', file: RAIL, from: 'badge={badgeOf(entry)}', to: 'badge={null}' },
  { name: 'the rail entry does not open its page', file: RAIL, from: 'onClick={() => { onOpenPage(entry) }}', to: 'onClick={() => undefined}' },
  { name: 'the page area does not mount the view', file: APP, from: '<PluginView plugin={page.plugin} view={page.id} />', to: 'null' },
  { name: 'a page of a disabled plugin stays open', file: APP, from: 'railEntries.entries.find((entry) => entry.plugin === addressed.plugin && entry.id === addressed.id) ?? null', to: "({ plugin: addressed.plugin, id: addressed.id, order: 0, payload: {} })" },
  { name: 'the address of a disabled page leaves the app on an error', file: APP, from: "addressed.kind === 'page' && page === null && !pagePending ? { kind: 'none' } : addressed", to: 'addressed' },
  { name: 'the side panel shows no plugin tab view', file: PANEL, from: 'clients.has(activeEntry.plugin) && <PluginView', to: 'false && <PluginView' },
  { name: 'the side panel does not pass the session id', file: PANEL, from: 'view={activeEntry.id} sessionId={sessionId} />', to: 'view={activeEntry.id} />' },
  { name: 'a plugin settings page is not shown', file: SECTIONS, from: '(hasClient(entry.plugin) ? PluginSection : undefined)', to: 'undefined' },
  { name: 'a failing view takes the app down', file: VIEW, from: 'return { error: error ?? new Error', to: 'return { error: null ?? new Error' },
  { name: 'the error hides the cause', file: VIEW, from: '<code>{messageOf(this.state.error)}</code>', to: '' },
  { name: 'Try again keeps the failed chunk', file: VIEW, from: '    clients.forget(plugin, view)\n', to: '' },
  { name: 'a client module of the wrong shape is accepted', file: CLIENTS, from: "'views' in value && typeof value.views === 'object' && value.views !== null", to: 'true' },
  { name: 'a missing view is not an error', file: CLIENTS, from: 'if (found === undefined) throw new Error(`${plugin} exports no view named ${view}`)', to: '' },
  { name: 'a plugin without a client counts as having one', file: CLIENTS, from: 'has: (plugin) => Object.hasOwn(loaders, plugin)', to: 'has: () => true' },
  { name: 'a loader is keyed by something other than its folder', file: LOADERS, from: 'FOLDER.exec(path)?.[1]', to: 'path' },
  { name: 'a path outside /api is let through', file: HOST, from: 'if (!API_PATH.test(path) || path.includes(\'..\'))', to: 'if (false)' },
  { name: 'a path that climbs out of /api is let through', file: HOST, from: " || path.includes('..')", to: '' },
  { name: 'the plugin gets the app error type', file: HOST, from: 'if (error instanceof ApiRequestError) throw', to: 'if (error instanceof ApiRequestError) return await Promise.reject(error); throw' },
  { name: 'the session link is not escaped', file: HOST, from: 'encodeURIComponent(id)', to: 'id' },
  { name: 'the page route is not parsed', file: ROUTE, from: "if (hash.startsWith(PAGE_PREFIX)) {", to: 'if (false) {' },
  { name: 'a token name is missing', file: TOKENS, from: "  '--rail-w',\n", to: '' },
]

const root = resolve(import.meta.dirname, '../../../..')

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: () => 'plugin-ui',
  test: () => {
    const run = spawnSync('npx', ['vitest', 'run', ...TESTS], { cwd: root, encoding: 'utf8' })
    const line = /^\s*(?:×|✗|FAIL).*$/m.exec(run.stdout)?.[0]?.trim() ?? ''
    return { red: run.status === 1 && line !== '', line: line.slice(0, 200) }
  },
})
