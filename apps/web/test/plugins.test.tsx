import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { PluginView } from '@mishu/protocol'
import { ApiRequestError } from '../src/api/client.ts'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import type { PluginsApi } from '../src/api/plugins.ts'
import { PluginsPage } from '../src/components/PluginsPage.tsx'
import { Rail } from '../src/components/Rail.tsx'
import { ApiProvider } from '../src/state/api-context.tsx'
import { parseHash } from '../src/state/route.ts'

function open(api: Api) {
  return render(
    <ApiProvider api={api}>
      <PluginsPage />
    </ApiProvider>,
  )
}

const rowOf = (name: string) =>
  waitFor(() => {
    const row = screen.queryAllByTestId('plugin-row').find((candidate) => candidate.getAttribute('data-plugin') === name)
    if (!row) throw new Error(`no row for ${name}`)
    return row
  })

const plugin = (over: Partial<PluginView> & { name: string }): PluginView => ({
  source: 'builtin',
  essential: false,
  state: 'active',
  provides: [],
  injects: [],
  dependents: [],
  ...over,
})

function stubPlugins(initial: PluginView[], over: Partial<PluginsApi> = {}): Api {
  const unused = () => Promise.reject(new Error('not used by this test'))
  return {
    ...createMockApi(),
    plugins: {
      list: () => Promise.resolve({ plugins: initial, warnings: [] }),
      enable: unused,
      disable: unused,
      retry: unused,
      add: unused,
      remove: unused,
      ...over,
    },
  }
}

describe('the Plugins page', () => {
  it('lists each plugin with its state, what it provides and needs, and marks the core one', async () => {
    open(createMockApi())
    const core = await rowOf('acp-runtime')
    expect(within(core).getByTestId('plugin-state').textContent).toBe('Running')
    expect(within(core).getByTestId('plugin-core').textContent).toBe('Core')
    expect(core.textContent).toContain('Provides agentssessionsmcpServersattachments')
    const comms = await rowOf('agent-comms')
    expect(comms.textContent).toContain('Needs sessionsagentsmcpServers')
    expect(within(comms).queryByTestId('plugin-core')).toBeNull()
    expect(within(core).getByRole('switch', { name: 'acp-runtime enabled' })).toHaveProperty('disabled', true)
    expect(within(comms).getByRole('switch', { name: 'agent-comms enabled' })).toHaveProperty('disabled', false)
  })

  it('turns a plugin off and on again through its switch', async () => {
    open(createMockApi())
    const row = await rowOf('agent-comms')
    fireEvent.click(within(row).getByRole('switch', { name: 'agent-comms enabled' }))
    await waitFor(async () => { expect((await rowOf('agent-comms')).getAttribute('data-state')).toBe('disabled') })
    expect((await rowOf('agent-comms')).textContent).toContain('Turned off by you.')
    fireEvent.click(within(await rowOf('agent-comms')).getByRole('switch', { name: 'agent-comms enabled' }))
    await waitFor(async () => { expect((await rowOf('agent-comms')).getAttribute('data-state')).toBe('active') })
  })

  it('asks before disabling a provider, lists the plugins that stop, and cascades on confirm', async () => {
    const disable = vi.fn(() => Promise.resolve(plugin({ name: 'base', state: 'disabled', disabledReason: 'user' })))
    open(stubPlugins([plugin({ name: 'base', provides: ['baseThing'], dependents: ['leaf', 'tail'] }), plugin({ name: 'leaf', injects: ['baseThing'] })], { disable }))
    fireEvent.click(within(await rowOf('base')).getByRole('switch', { name: 'base enabled' }))
    const dialog = await screen.findByRole('dialog', { name: 'Disable base?' })
    expect(within(dialog).getAllByTestId('dependent').map((item) => item.textContent)).toEqual(['leaf', 'tail'])
    expect(disable).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByTestId('confirm-ok'))
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    expect(disable).toHaveBeenCalledWith('base', true)
  })

  it('cancelling the dialog changes nothing', async () => {
    const disable = vi.fn(() => Promise.reject(new Error('should not be called')))
    open(stubPlugins([plugin({ name: 'base', dependents: ['leaf'] })], { disable }))
    fireEvent.click(within(await rowOf('base')).getByRole('switch', { name: 'base enabled' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(disable).not.toHaveBeenCalled()
  })

  it('opens the same dialog when the server answers 409 with dependents the list did not know yet', async () => {
    const disable = vi.fn((_name: string, cascade?: boolean) =>
      cascade === true
        ? Promise.resolve(plugin({ name: 'base', state: 'disabled', disabledReason: 'user' }))
        : Promise.reject(new ApiRequestError('base is needed by leaf', 409, 'conflict', ['leaf'])),
    )
    open(stubPlugins([plugin({ name: 'base' })], { disable }))
    fireEvent.click(within(await rowOf('base')).getByRole('switch', { name: 'base enabled' }))
    const dialog = await screen.findByRole('dialog', { name: 'Disable base?' })
    expect(within(dialog).getAllByTestId('dependent').map((item) => item.textContent)).toEqual(['leaf'])
    fireEvent.click(within(dialog).getByTestId('confirm-ok'))
    await waitFor(() => { expect(disable).toHaveBeenLastCalledWith('base', true) })
  })

  it('shows the error of a failed plugin and a Retry button that runs the retry', async () => {
    const retry = vi.fn(() => Promise.resolve(plugin({ name: 'mine', source: 'local' })))
    open(stubPlugins([plugin({ name: 'mine', source: 'local', path: '/dev/mine', state: 'failed', error: { code: 'apply-failed', message: 'config missing' } })], { retry }))
    const row = await rowOf('mine')
    expect(within(row).getByTestId('plugin-error').textContent).toBe('apply-failed config missing')
    expect(within(row).getByTestId('plugin-path').textContent).toBe('/dev/mine')
    fireEvent.click(within(row).getByRole('button', { name: 'Retry' }))
    await waitFor(() => { expect(retry).toHaveBeenCalledWith('mine') })
  })

  it('adds a local folder from the form, and a plugin that fails at start shows its error', async () => {
    const api = createMockApi()
    open(api)
    fireEvent.click(await screen.findByRole('button', { name: /Add local folder/ }))
    expect(screen.getByTestId('add-plugin').textContent).toContain('Add only folders you trust')
    fireEvent.change(screen.getByLabelText('Plugin folder path'), { target: { value: '/work/broken-demo' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    const row = await rowOf('broken-demo')
    expect(row.getAttribute('data-state')).toBe('failed')
    expect(within(row).getByTestId('plugin-error').textContent).toBe('apply-failed config missing')
    expect(within(row).getByTestId('plugin-path').textContent).toBe('/work/broken-demo')
  })

  it('shows the server problem when an add is refused', async () => {
    open(stubPlugins([], { add: () => Promise.reject(new ApiRequestError('/x has no package.json with a "mishu" key', 400, 'bad-request')) }))
    fireEvent.click(await screen.findByRole('button', { name: /Add local folder/ }))
    fireEvent.change(screen.getByLabelText('Plugin folder path'), { target: { value: '/x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect((await screen.findByTestId('plugins-error')).textContent).toBe('/x has no package.json with a "mishu" key')
  })

  it('uninstall says the folder stays, and forgets the plugin', async () => {
    const api = createMockApi()
    await api.plugins.add('/work/mine')
    open(api)
    fireEvent.click(within(await rowOf('mine')).getByRole('button', { name: 'Uninstall' }))
    const dialog = await screen.findByRole('dialog', { name: 'Uninstall mine?' })
    expect(dialog.textContent).toContain('The folder itself is not deleted.')
    fireEvent.click(within(dialog).getByTestId('confirm-ok'))
    await waitFor(() => { expect(screen.queryByTestId('confirm-remove')).toBeNull() })
    await waitFor(() => { expect(screen.queryAllByTestId('plugin-row').map((row) => row.getAttribute('data-plugin'))).not.toContain('mine') })
  })

  it('says so when plugins.json cannot be read', async () => {
    const api = stubPlugins([plugin({ name: 'skill-review', state: 'disabled', disabledReason: 'config-unreadable' })])
    const list = () => Promise.resolve({ plugins: [plugin({ name: 'skill-review', state: 'disabled' as const, disabledReason: 'config-unreadable' as const })], configError: 'not valid JSON', warnings: [] })
    open({ ...api, plugins: { ...api.plugins, list } })
    expect((await screen.findByTestId('plugins-config-error')).textContent).toContain('plugins.json cannot be read (not valid JSON)')
    const row = await rowOf('skill-review')
    expect(within(row).getByRole('switch', { name: 'skill-review enabled' })).toHaveProperty('disabled', true)
  })
})

describe('the rail and the route', () => {
  it('the Plugins button opens the page and shows as current', () => {
    const onOpenPlugins = vi.fn()
    render(<Rail theme="light" onCycleTheme={() => undefined} settingsOpen={false} onOpenSettings={() => undefined} pluginsOpen onOpenPlugins={onOpenPlugins} terminalOpen={false} onToggleTerminal={() => undefined} />)
    const button = screen.getByRole('button', { name: 'Plugins' })
    expect(button.getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('button', { name: 'Chat' }).getAttribute('aria-current')).toBeNull()
    fireEvent.click(button)
    expect(onOpenPlugins).toHaveBeenCalledOnce()
  })

  it('reads #/plugins as the plugins route', () => {
    expect(parseHash('#/plugins')).toEqual({ kind: 'plugins' })
    expect(parseHash('#/sessions/a')).toEqual({ kind: 'session', id: 'a' })
  })
})
