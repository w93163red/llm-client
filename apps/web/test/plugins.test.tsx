import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { PluginsFrame, PluginView, ServerInfo } from '@mishu/protocol'
import { ApiRequestError } from '../src/api/client.ts'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import type { TopicHandlers } from '../src/api/app-events.ts'
import type { PluginsApi } from '../src/api/plugins.ts'
import { PluginsPage } from '../src/components/PluginsPage.tsx'
import { Rail } from '../src/components/Rail.tsx'
import { railProps } from './fixtures.ts'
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
  hungAttempts: 0,
  ...over,
})

const server = (over: Partial<ServerInfo> = {}): ServerInfo => ({ id: 'boot-1', restart: 'shell', ...over })

const snapshot = (plugins: PluginView[], extra: Partial<PluginsFrame> = {}): PluginsFrame => ({ plugins, safeMode: false, warnings: [], server: server(), ...extra })

function stubPlugins(initial: PluginView[], over: Partial<PluginsApi> = {}, extra: Partial<PluginsFrame> = {}): Api {
  const unused = () => Promise.reject(new Error('not used by this test'))
  return {
    ...createMockApi(),
    plugins: {
      watch: (handlers) => {
        queueMicrotask(() => { handlers.onState(snapshot(initial, extra)) })
        return () => undefined
      },
      setSafeMode: unused,
      enable: unused,
      disable: unused,
      retry: unused,
      add: unused,
      remove: unused,
      restartServer: unused,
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
    const dialog = await screen.findByRole('alertdialog', { name: 'Disable base?' })
    expect(within(dialog).getAllByTestId('dependent').map((item) => item.textContent)).toEqual(['leaf', 'tail'])
    expect(disable).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByTestId('confirm-ok'))
    await waitFor(() => { expect(screen.queryByRole('alertdialog')).toBeNull() })
    expect(disable).toHaveBeenCalledWith('base', true)
  })

  it('cancelling the dialog changes nothing', async () => {
    const disable = vi.fn(() => Promise.reject(new Error('should not be called')))
    open(stubPlugins([plugin({ name: 'base', dependents: ['leaf'] })], { disable }))
    fireEvent.click(within(await rowOf('base')).getByRole('switch', { name: 'base enabled' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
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
    const dialog = await screen.findByRole('alertdialog', { name: 'Disable base?' })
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
    await waitFor(() => { expect(retry).toHaveBeenCalledWith('mine', false) })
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
    const dialog = await screen.findByRole('alertdialog', { name: 'Uninstall mine?' })
    expect(dialog.textContent).toContain('The folder itself is not deleted.')
    fireEvent.click(within(dialog).getByTestId('confirm-ok'))
    await waitFor(() => { expect(screen.queryByTestId('confirm-remove')).toBeNull() })
    await waitFor(() => { expect(screen.queryAllByTestId('plugin-row').map((row) => row.getAttribute('data-plugin'))).not.toContain('mine') })
  })

  it('says so when plugins.json cannot be read', async () => {
    open(stubPlugins([plugin({ name: 'skill-review', state: 'disabled', disabledReason: 'config-unreadable' })], {}, { configError: 'not valid JSON' }))
    expect((await screen.findByTestId('plugins-config-error')).textContent).toContain('plugins.json cannot be read (not valid JSON)')
    const row = await rowOf('skill-review')
    expect(within(row).getByRole('switch', { name: 'skill-review enabled' })).toHaveProperty('disabled', true)
  })
})

describe('live state', () => {
  function pushed() {
    let handlers: TopicHandlers<PluginsFrame> | null = null
    let closed = 0
    const api: Api = {
      ...stubPlugins([]),
      plugins: {
        ...stubPlugins([]).plugins,
        watch: (given) => {
          handlers = given
          return () => { closed += 1 }
        },
      },
    }
    return { api, send: (state: PluginsFrame) => { handlers?.onState(state) }, fail: (message: string) => { handlers?.onProblem(message) }, closed: () => closed }
  }

  it('shows each state the server pushes, with no request of its own', async () => {
    const live = pushed()
    open(live.api)
    expect(await screen.findByText('Loading plugins')).toBeTruthy()
    live.send(snapshot([plugin({ name: 'agent-comms' })]))
    expect((await rowOf('agent-comms')).getAttribute('data-state')).toBe('active')
    live.send(snapshot([plugin({ name: 'agent-comms', state: 'failed', error: { code: 'apply-failed', message: 'boom' } })]))
    await waitFor(async () => { expect((await rowOf('agent-comms')).getAttribute('data-state')).toBe('failed') })
  })

  it('keeps the last list with a notice while the stream is down, and clears it with the next state', async () => {
    const live = pushed()
    open(live.api)
    live.send(snapshot([plugin({ name: 'agent-comms' })]))
    await rowOf('agent-comms')
    live.fail('Mishu could not reach the server. Showing the last list.')
    expect((await screen.findByTestId('plugins-stream-problem')).textContent).toContain('Showing the last list')
    expect(await rowOf('agent-comms')).toBeTruthy()
    live.send(snapshot([plugin({ name: 'agent-comms', state: 'disabled', disabledReason: 'user' })]))
    await waitFor(() => { expect(screen.queryByTestId('plugins-stream-problem')).toBeNull() })
    expect((await rowOf('agent-comms')).getAttribute('data-state')).toBe('disabled')
  })

  it('closes the stream when the page goes away', () => {
    const live = pushed()
    const view = open(live.api)
    view.unmount()
    expect(live.closed()).toBe(1)
  })
})

describe('safe mode', () => {
  it('says so, locks every switch, and Restart normally asks the server to leave it', async () => {
    const setSafeMode = vi.fn(() => Promise.resolve())
    open(stubPlugins([plugin({ name: 'agent-comms', state: 'disabled', disabledReason: 'safe-mode' }), plugin({ name: 'terminal', state: 'disabled', disabledReason: 'user' })], { setSafeMode }, { safeMode: true }))
    expect((await screen.findByTestId('safe-mode-banner')).textContent).toContain('Safe mode. Only core plugins are running and your saved choices are unchanged.')
    expect(within(await rowOf('terminal')).getByRole('switch', { name: 'terminal enabled' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: 'Restart normally' }))
    await waitFor(() => { expect(setSafeMode).toHaveBeenCalledWith(false) })
  })

  it('offers safe mode after a crash loop, and not while already in it', async () => {
    const setSafeMode = vi.fn(() => Promise.resolve())
    open(stubPlugins([plugin({ name: 'agent-comms' })], { setSafeMode }, { crashLoop: { count: 3, windowSeconds: 300 } }))
    expect((await screen.findByTestId('crash-loop-banner')).textContent).toContain('Mishu stopped without closing 3 times in the last 5 minutes.')
    fireEvent.click(screen.getByRole('button', { name: 'Start in safe mode' }))
    await waitFor(() => { expect(setSafeMode).toHaveBeenCalledWith(true) })
  })

  it('the mock server enters and leaves safe mode and keeps the user choices', async () => {
    const api = createMockApi(undefined, { crashLoop: { count: 3, windowSeconds: 300 } })
    open(api)
    await api.plugins.disable('terminal')
    fireEvent.click(await screen.findByRole('button', { name: 'Start in safe mode' }))
    await waitFor(async () => { expect((await rowOf('agent-comms')).getAttribute('data-state')).toBe('disabled') })
    expect((await rowOf('agent-comms')).textContent).toContain('Mishu is in safe mode')
    expect((await rowOf('acp-runtime')).getAttribute('data-state')).toBe('active')
    fireEvent.click(await screen.findByRole('button', { name: 'Restart normally' }))
    await waitFor(async () => { expect((await rowOf('agent-comms')).getAttribute('data-state')).toBe('active') })
    expect((await rowOf('terminal')).getAttribute('data-state')).toBe('disabled')
    expect((await rowOf('terminal')).textContent).toContain('Turned off by you.')
  })
})

describe('a retry while the earlier start still hangs', () => {
  const hung = plugin({ name: 'mine', source: 'local', path: '/dev/mine', state: 'failed', hungAttempts: 1, error: { code: 'apply-timeout', message: 'apply did not finish within 5000 ms' } })

  it('warns on the row, asks before Retry, and sends the confirmation only after it', async () => {
    const retry = vi.fn(() => Promise.resolve(hung))
    open(stubPlugins([hung], { retry }))
    const row = await rowOf('mine')
    expect(within(row).getByTestId('plugin-hung').textContent).toContain('never finished')
    fireEvent.click(within(row).getByRole('button', { name: 'Retry' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Start mine again?' })
    expect(within(dialog).getByTestId('hung-warning').textContent).toContain('runs a second copy next to it')
    expect(retry).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByTestId('confirm-ok'))
    await waitFor(() => { expect(retry).toHaveBeenCalledWith('mine', true) })
  })

  it('cancelling starts nothing', async () => {
    const retry = vi.fn(() => Promise.resolve(hung))
    open(stubPlugins([hung], { retry }))
    fireEvent.click(within(await rowOf('mine')).getByRole('button', { name: 'Retry' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
    expect(retry).not.toHaveBeenCalled()
  })

  it('opens the same dialog when only the server knows about the hung start', async () => {
    const stale = plugin({ name: 'mine', source: 'local', path: '/dev/mine', state: 'failed', error: { code: 'apply-timeout', message: 'x' } })
    const retry = vi.fn((_name: string, confirm?: boolean) =>
      confirm === true ? Promise.resolve(stale) : Promise.reject(new ApiRequestError('an earlier start of mine never finished', 409, 'hung-attempt')),
    )
    open(stubPlugins([stale], { retry }))
    fireEvent.click(within(await rowOf('mine')).getByRole('button', { name: 'Retry' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Start mine again?' })
    expect(screen.queryByTestId('plugins-error')).toBeNull()
    fireEvent.click(within(dialog).getByTestId('confirm-ok'))
    await waitFor(() => { expect(retry).toHaveBeenLastCalledWith('mine', true) })
  })

  it('the mock refuses an unconfirmed retry of a plugin whose start hangs and runs it again when confirmed', async () => {
    const api = createMockApi(undefined, { hangs: ['hangs-demo'] })
    await api.plugins.add('/work/hangs-demo')
    open(api)
    fireEvent.click(within(await rowOf('hangs-demo')).getByRole('button', { name: 'Retry' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByTestId('confirm-ok'))
    await waitFor(() => { expect(screen.queryByRole('alertdialog')).toBeNull() })
    await waitFor(async () => { expect(within(await rowOf('hangs-demo')).getByTestId('plugin-hung')).toBeTruthy() })
    await expect(api.plugins.retry('hangs-demo')).rejects.toMatchObject({ code: 'hung-attempt', status: 409 })
  })
})

describe('Restart server', () => {
  const hung = plugin({ name: 'mine', source: 'local', path: '/dev/mine', state: 'failed', hungAttempts: 1, error: { code: 'apply-timeout', message: 'apply did not finish within 5000 ms' } })

  it('is offered next to a hung plugin, asks first, and sends the current mode', async () => {
    const restartServer = vi.fn(() => Promise.resolve())
    open(stubPlugins([hung], { restartServer }))
    const row = await rowOf('mine')
    fireEvent.click(within(row).getByTestId('restart-server'))
    const dialog = await screen.findByRole('alertdialog', { name: 'Restart the server?' })
    expect(dialog.textContent).toContain('lets go of it')
    expect(restartServer).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByTestId('confirm-ok'))
    await waitFor(() => { expect(restartServer).toHaveBeenCalledWith(false) })
  })

  it('is offered in the safe-mode banner, says it restarts in safe mode, and keeps safe mode', async () => {
    const restartServer = vi.fn(() => Promise.resolve())
    open(stubPlugins([plugin({ name: 'agent-comms', state: 'disabled', disabledReason: 'safe-mode' })], { restartServer }, { safeMode: true }))
    fireEvent.click(within(await screen.findByTestId('safe-mode-banner')).getByTestId('restart-server'))
    expect((await screen.findByTestId('confirm-restart')).textContent).toContain('restarts in safe mode')
    fireEvent.click(screen.getByTestId('confirm-ok'))
    await waitFor(() => { expect(restartServer).toHaveBeenCalledWith(true) })
  })

  it('cancelling restarts nothing, and a plugin with no hung start has no button on its row', async () => {
    const restartServer = vi.fn(() => Promise.resolve())
    open(stubPlugins([hung, plugin({ name: 'fine' })], { restartServer }))
    fireEvent.click(within(await rowOf('mine')).getByTestId('restart-server'))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
    expect(restartServer).not.toHaveBeenCalled()
    expect(within(await rowOf('fine')).queryByTestId('restart-server')).toBeNull()
  })

  it('shows Restarting until a frame from a different server arrives, then shows the new state', async () => {
    let handlers: TopicHandlers<PluginsFrame> | null = null
    const restartServer = vi.fn(() => Promise.resolve())
    const base = stubPlugins([hung], { restartServer })
    open({ ...base, plugins: { ...base.plugins, watch: (given) => { handlers = given; given.onState(snapshot([hung])); return () => undefined } } })
    fireEvent.click(within(await rowOf('mine')).getByTestId('restart-server'))
    fireEvent.click(await screen.findByTestId('confirm-ok'))
    expect(await screen.findByTestId('restarting')).toBeTruthy()
    act(() => { handlers?.onState(snapshot([hung])) })
    expect(screen.getByTestId('restarting')).toBeTruthy()
    act(() => { handlers?.onProblem('Mishu could not reach the server. Showing the last data.') })
    expect(screen.queryByTestId('plugins-stream-problem')).toBeNull()
    expect(within(await rowOf('mine')).getByTestId('restart-server')).toHaveProperty('disabled', true)
    act(() => { handlers?.onState(snapshot([plugin({ name: 'mine', source: 'local', path: '/dev/mine' })], { server: server({ id: 'boot-2' }) })) })
    await waitFor(() => { expect(screen.queryByTestId('restarting')).toBeNull() })
    expect((await rowOf('mine')).getAttribute('data-state')).toBe('active')
  })

  it('a server that answers the same id after the restart was ordered does not clear it early, and gives up after a minute', async () => {
    vi.useFakeTimers()
    try {
      let handlers: TopicHandlers<PluginsFrame> | null = null
      const base = stubPlugins([hung], { restartServer: () => Promise.resolve() })
      open({ ...base, plugins: { ...base.plugins, watch: (given) => { handlers = given; given.onState(snapshot([hung])); return () => undefined } } })
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      fireEvent.click(within(screen.getAllByTestId('plugin-row')[0] as HTMLElement).getByTestId('restart-server'))
      fireEvent.click(screen.getByTestId('confirm-ok'))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      expect(screen.getByTestId('restarting')).toBeTruthy()
      act(() => { handlers?.onState(snapshot([hung])) })
      await act(async () => { await vi.advanceTimersByTimeAsync(59_000) })
      expect(screen.getByTestId('restarting')).toBeTruthy()
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(screen.queryByTestId('restarting')).toBeNull()
      expect(screen.getByTestId('restart-gave-up').textContent).toContain('has not come back')
    } finally {
      vi.useRealTimers()
    }
  })

  it('in a plain browser session explains the manual restart instead of offering a button', async () => {
    open(stubPlugins([hung], {}, { server: server({ restart: 'manual' }) }))
    const row = await rowOf('mine')
    expect(within(row).queryByTestId('restart-server')).toBeNull()
    expect(within(row).getByTestId('restart-manual').textContent).toContain('Stop the server where it runs (Ctrl+C in its terminal) and start it again')
    expect(within(row).getByTestId('restart-manual').textContent).toContain('MISHU_SAFE_MODE=1')
  })

  it('tells why the desktop app started in safe mode after start crashes', async () => {
    open(stubPlugins([plugin({ name: 'agent-comms', state: 'disabled', disabledReason: 'safe-mode' })], {}, { safeMode: true, server: server({ startCrashes: 3 }) }))
    expect((await screen.findByTestId('start-crashes')).textContent).toContain('stopped 3 times while it was starting')
  })

  it('the mock restarts into a new server with the plugin started afresh, in the mode asked for', async () => {
    const api = createMockApi(undefined, { hangs: ['hangs-demo'] })
    await api.plugins.add('/work/hangs-demo')
    open(api)
    fireEvent.click(within(await rowOf('hangs-demo')).getByTestId('restart-server'))
    fireEvent.click(await screen.findByTestId('confirm-ok'))
    await waitFor(() => { expect(screen.queryByTestId('restarting')).toBeNull() })
    await waitFor(async () => { expect((await rowOf('hangs-demo')).textContent).toContain('never finished') })
    await api.plugins.restartServer(true)
    await waitFor(async () => { expect((await rowOf('agent-comms')).getAttribute('data-state')).toBe('disabled') })
  })
})

describe('the rail and the route', () => {
  it('the Plugins button opens the page and shows as current', () => {
    const onOpenPlugins = vi.fn()
    render(<Rail {...railProps({ pluginsOpen: true, onOpenPlugins })} />)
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
