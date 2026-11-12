import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineService, PluginManager, PluginOpError } from '@mishu/plugin-host'
import type { BuiltinRegistry } from '@mishu/plugin-host'

const isBox = (value: unknown): value is { readonly n: number } => typeof value === 'object' && value !== null && 'n' in value
const Alpha = defineService('alpha', isBox)

const BUILTINS: BuiltinRegistry = {
  core: { essential: true, version: '1.0.0', provides: [Alpha], apply: (ctx) => { ctx.provide(Alpha, { n: 1 }) } },
  extra: { version: '1.0.0', inject: [Alpha], apply: (ctx) => { ctx.use(Alpha) } },
}

let root = ''
let dataDir = ''
const managers: PluginManager[] = []

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mishu-manager-'))
  dataDir = join(root, 'data')
  await mkdir(dataDir)
})

afterEach(async () => {
  await Promise.all(managers.splice(0).map((manager) => manager.dispose()))
  await rm(root, { recursive: true, force: true })
})

async function open(builtins: BuiltinRegistry = BUILTINS): Promise<PluginManager> {
  const manager = await PluginManager.open({ dataDir, builtins, applyTimeoutMs: 5000 })
  managers.push(manager)
  await manager.boot()
  return manager
}

async function folder(name: string, entry: string, mishu: object = {}): Promise<string> {
  const dir = join(root, name)
  await mkdir(dir)
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      name,
      version: '2.3.4',
      description: `${name} fixture`,
      type: 'module',
      exports: { '.': './host.js' },
      mishu: { manifestVersion: 1, bundle: { patch: './mishu.patch.yml' }, builtin: { provides: [], inject: [] }, ...mishu },
    }),
  )
  await writeFile(join(dir, 'host.js'), entry)
  return dir
}

const stored = async () => JSON.parse(await readFile(join(dataDir, 'plugins.json'), 'utf8')) as unknown

const rejection = async (promise: Promise<unknown>): Promise<PluginOpError> => {
  const error = await promise.then(() => null, (cause: unknown) => cause)
  if (!(error instanceof PluginOpError)) throw new Error(`expected a PluginOpError, got ${String(error)}`)
  return error
}

const viewOf = (manager: PluginManager, name: string) => manager.list().plugins.find((plugin) => plugin.name === name)

describe('the saved choices', () => {
  it('keeps a disabled plugin disabled after a restart, and enable forgets the choice', async () => {
    const first = await open()
    await first.disable('extra')
    expect(await stored()).toEqual({ version: 1, disabled: ['extra'], local: [] })
    await first.dispose()

    const second = await open()
    expect(viewOf(second, 'extra')).toMatchObject({ state: 'disabled', disabledReason: 'user' })
    await second.enable('extra')
    expect(viewOf(second, 'extra')?.state).toBe('active')
    expect(await stored()).toEqual({ version: 1, disabled: [], local: [] })
  })

  it('does not save a failure, so a plugin that failed starts again after a restart', async () => {
    const dir = await folder('flaky', 'export default { apply() { throw new Error("nope") } }')
    const first = await open()
    await first.add(dir)
    expect(viewOf(first, 'flaky')).toMatchObject({ state: 'failed', error: { code: 'apply-failed', message: 'nope' } })
    expect(await stored()).toMatchObject({ disabled: [] })
    await first.dispose()
    const second = await open()
    expect(viewOf(second, 'flaky')?.state).toBe('failed')
  })

  it('an unreadable plugins.json disables every non-essential plugin, shows why, and refuses changes', async () => {
    await writeFile(join(dataDir, 'plugins.json'), '{ not json')
    const manager = await open()
    const { plugins, configError } = manager.list()
    expect(configError).toBe('not valid JSON')
    expect(plugins.map((p) => `${p.name}:${p.state}:${p.disabledReason ?? ''}`)).toEqual(['core:active:', 'extra:disabled:config-unreadable'])
    const error = await rejection(manager.enable('extra'))
    expect(error.code).toBe('config-unreadable')
    expect(await readFile(join(dataDir, 'plugins.json'), 'utf8')).toBe('{ not json')
  })

  it('treats a file of the wrong shape as unreadable and names the field', async () => {
    await writeFile(join(dataDir, 'plugins.json'), JSON.stringify({ version: 1, disabled: 'extra', local: [] }))
    const manager = await open()
    expect(manager.list().configError).toBe('disabled: Invalid input: expected array, received string')
  })
})

describe('local plugins', () => {
  const greeter = `
    export default { apply(ctx) { ctx.contribute('panel.tab', { id: 'hello', payload: { label: 'Hello' } }) } }
  `

  it('adds a folder by path, runs it, keeps it across a restart and removes it without touching the folder', async () => {
    const dir = await folder('hello', greeter)
    const first = await open()
    const added = await first.add(dir)
    expect(added).toMatchObject({ name: 'hello', source: 'local', path: dir, version: '2.3.4', state: 'active', essential: false })
    expect(first.host.slots.list('panel.tab').map((tab) => tab.id)).toEqual(['hello'])
    expect(await stored()).toMatchObject({ local: [{ name: 'hello', path: dir }] })
    await first.dispose()

    const second = await open()
    expect(viewOf(second, 'hello')).toMatchObject({ state: 'active', path: dir })
    await second.remove('hello')
    expect(viewOf(second, 'hello')).toBeUndefined()
    expect(await stored()).toEqual({ version: 1, disabled: [], local: [] })
    expect((await stat(join(dir, 'host.js'))).isFile()).toBe(true)
    expect(second.host.slots.list('panel.tab')).toEqual([])
  })

  it('refuses a folder that is not a plugin, and a name that is taken', async () => {
    const manager = await open()
    const empty = join(root, 'empty')
    await mkdir(empty)
    expect((await rejection(manager.add(empty))).message).toBe(`${empty} has no package.json with a "mishu" key`)

    const clash = await folder('extra', greeter)
    const clashError = await rejection(manager.add(clash))
    expect([clashError.code, clashError.message]).toEqual(['duplicate-name', 'extra is the name of a built-in plugin'])

    const dir = await folder('hello', greeter)
    await manager.add(dir)
    expect((await rejection(manager.add(dir))).message).toBe(`hello is already added from ${dir}`)
  })

  it('refuses a folder with no host entry and one that asks for more than the caps allow', async () => {
    const manager = await open()
    const clientOnly = await folder('clientish', '', { client: { platform: 'web' }, build: { client: './client.js' } })
    await writeFile(join(clientOnly, 'package.json'), JSON.stringify({ name: 'clientish', version: '1.0.0', exports: { './client': './client.js' }, mishu: { manifestVersion: 1, bundle: { patch: './p.yml' }, client: { platform: 'web' } } }))
    expect((await rejection(manager.add(clientOnly))).message).toBe('clientish has no host entry (no "." export), so there is nothing to run on the server')
    const greedy = await folder('greedy', greeter, { grants: { human: true } })
    expect((await rejection(manager.add(greedy))).message).toBe('invalid manifest at mishu.grants.human: exceeds the profile\'s grant caps')
  })

  it('shows the start error of a broken entry, and retry runs the fixed file', async () => {
    const dir = await folder('fixme', 'export default { apply() { throw new Error("config missing") } }')
    const manager = await open()
    await manager.add(dir)
    expect(viewOf(manager, 'fixme')).toMatchObject({ state: 'failed', error: { code: 'apply-failed', message: 'config missing' } })
    await writeFile(join(dir, 'host.js'), greeter)
    const retried = await manager.retry('fixme')
    expect(retried.state).toBe('active')
    expect(manager.host.slots.list('panel.tab').map((tab) => tab.id)).toEqual(['hello'])
  })

  it('a stored folder that has gone missing shows as failed with the reason, and retry works once it is back', async () => {
    const dir = await folder('wanderer', greeter)
    const first = await open()
    await first.add(dir)
    await first.dispose()
    await rm(dir, { recursive: true })

    const second = await open()
    expect(viewOf(second, 'wanderer')).toMatchObject({ state: 'failed', error: { code: 'apply-failed', message: `${dir} has no package.json with a "mishu" key` } })
    await folder('wanderer', greeter)
    expect((await second.retry('wanderer')).state).toBe('active')
  })

  it('built-in plugins can be disabled but not removed', async () => {
    const manager = await open()
    const error = await rejection(manager.remove('extra'))
    expect([error.code, error.message]).toEqual(['not-removable', 'extra is built in and cannot be removed; disable it instead'])
    expect((await rejection(manager.remove('ghost'))).code).toBe('unknown-plugin')
  })
})

describe('dependents through the manager', () => {
  it('lists dependents, refuses a plain disable, and a cascade disables and saves the provider only', async () => {
    const manager = await open({ ...BUILTINS, core: { provides: [Alpha], apply: (ctx) => { ctx.provide(Alpha, { n: 1 }) } } })
    expect(viewOf(manager, 'core')?.dependents).toEqual(['extra'])
    const error = await rejection(manager.disable('core'))
    expect([error.code, error.dependents]).toEqual(['has-dependents', ['extra']])
    await manager.disable('core', { cascade: true })
    expect(viewOf(manager, 'extra')).toMatchObject({ state: 'failed', error: { code: 'missing-service' } })
    expect(await stored()).toEqual({ version: 1, disabled: ['core'], local: [] })
  })
})
