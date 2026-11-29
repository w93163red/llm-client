import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SlotEntryView } from '@mishu/protocol'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import type { ClientLoaders } from '../src/plugins/clients.ts'
import { useSlotState } from '../src/state/useSlot.ts'
import { lifecycle } from './fixtures/plugin-ui/demo-client.tsx'
import { demoWorld } from './fixtures/plugin-ui/world.ts'
import { memoryStorage } from './fixtures.ts'

const NO_ENTRIES: readonly SlotEntryView[] = []
const LOADERS: ClientLoaders = { 'demo-ui': () => import('./fixtures/plugin-ui/demo-client.tsx') }

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  window.location.hash = '#/sessions/s-tracing'
  lifecycle.length = 0
})
afterEach(() => { vi.unstubAllGlobals() })

const railButton = (id: string) => screen.findByTestId(`rail-demo-ui-${id}`)

describe('a plugin that ships its own UI', () => {
  it('shows its rail entry with the badge the server sent, and mounts its page with the host the app gives it', async () => {
    render(<App api={demoWorld().api} clients={LOADERS} />)

    const entry = await railButton('runs')
    expect(entry.getAttribute('aria-label')).toBe('Demo runs, 2')
    expect(within(entry).getByTestId('rail-badge').textContent).toBe('2')
    fireEvent.click(entry)

    const page = await screen.findByTestId('plugin-page')
    expect(page.getAttribute('data-plugin')).toBe('demo-ui')
    await waitFor(() => { expect(within(page).getByTestId('demo-greeting').textContent).toBe('hello from the demo plugin') })
    fireEvent.click(within(page).getByRole('button', { name: 'Clicked 0' }))
    expect(within(page).getByRole('button', { name: 'Clicked 1' })).toBeTruthy()
    expect(window.location.hash).toBe('#/page/demo-ui/runs')
    expect(entry.getAttribute('aria-current')).toBe('page')
    expect(screen.queryByTestId('side-panel')).toBeNull()
  })

  it('mounts its panel tab inside the side panel with the session id, and its settings page in Settings', async () => {
    render(<App api={demoWorld().api} clients={LOADERS} />)

    fireEvent.click(await screen.findByTestId('panel-tab-run'))
    const tab = await screen.findByTestId('demo-tab')
    expect(tab.textContent).toBe('Demo tab for s-tracing')
    expect(tab.getAttribute('href')).toBe('#/sessions/s-tracing')

    fireEvent.click(await screen.findByTestId('rail-settings'))
    fireEvent.click(await screen.findByRole('link', { name: 'Demo settings' }))
    expect((await screen.findByTestId('demo-settings')).textContent).toBe('Demo settings')
  })

  it('shows a failing view as its own error and leaves the rest of the app working', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<App api={demoWorld().api} clients={LOADERS} />)

    fireEvent.click(await railButton('broken'))
    const error = await screen.findByTestId('plugin-view-error')
    expect(error.textContent).toBe('The demo-ui view failed to loadthe broken view blew upTry again')
    expect(screen.getByTestId('rail-search')).toBeTruthy()
    fireEvent.click(await railButton('runs'))
    expect(await screen.findByTestId('demo-page')).toBeTruthy()
    expect(screen.queryByTestId('plugin-view-error')).toBeNull()
    consoleError.mockRestore()
  })

  it('shows a client module with no such view, and one that exports the wrong shape, as an error', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const world = demoWorld()
    const wrong: ClientLoaders = { 'demo-ui': () => Promise.resolve({ default: { nothing: true } }) }
    render(<App api={world.api} clients={wrong} />)

    fireEvent.click(await railButton('runs'))
    expect((await screen.findByTestId('plugin-view-error')).textContent).toContain('the client module of demo-ui must export default { views }')
    consoleError.mockRestore()
  })

  it('retries a chunk that failed to load', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let attempts = 0
    const flaky: ClientLoaders = {
      'demo-ui': () => {
        attempts += 1
        return attempts === 1 ? Promise.reject(new Error('chunk 404')) : LOADERS['demo-ui']?.() ?? Promise.reject(new Error('missing'))
      },
    }
    render(<App api={demoWorld().api} clients={flaky} />)

    fireEvent.click(await railButton('runs'))
    expect((await screen.findByTestId('plugin-view-error')).textContent).toContain('chunk 404')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('demo-page')).toBeTruthy()
    expect(attempts).toBe(2)
    consoleError.mockRestore()
  })

  it('removes the entries and unmounts every view when the plugin is disabled, and brings them back when it is enabled again', async () => {
    const world = demoWorld()
    render(<App api={world.api} clients={LOADERS} />)
    fireEvent.click(await railButton('runs'))
    await screen.findByTestId('demo-page')
    expect(lifecycle).toEqual(['mount page'])

    act(() => { world.setEnabled(false) })
    await waitFor(() => { expect(screen.queryByTestId('rail-demo-ui-runs')).toBeNull() })
    expect(screen.queryByTestId('demo-page')).toBeNull()
    expect(screen.queryByTestId('plugin-page')).toBeNull()
    expect(lifecycle).toEqual(['mount page', 'unmount page'])
    expect(screen.getByTestId('rail-search')).toBeTruthy()
    expect(screen.getByTestId('side-panel')).toBeTruthy()
    expect(screen.queryByTestId('panel-tab-run')).toBeNull()

    act(() => { world.setEnabled(true) })
    expect(await screen.findByTestId('demo-page')).toBeTruthy()
    expect((await railButton('runs')).getAttribute('aria-current')).toBe('page')
    expect(lifecycle).toEqual(['mount page', 'unmount page', 'mount page'])
    window.location.hash = '#/sessions/s-tracing'
    expect(await screen.findByTestId('panel-tab-run')).toBeTruthy()
  })

  it('shows the new-session screen, not an error, when the open page belongs to a plugin that is disabled and there is no session', async () => {
    window.location.hash = '#/page/demo-ui/runs'
    const world = demoWorld({ noSessions: true })
    render(<App api={world.api} clients={LOADERS} />)
    await screen.findByTestId('demo-page')

    act(() => { world.setEnabled(false) })
    expect(await screen.findByTestId('new-session')).toBeTruthy()
    expect(screen.queryByText('Session not found')).toBeNull()

    act(() => { world.setEnabled(true) })
    expect(await screen.findByTestId('demo-page')).toBeTruthy()
  })

  it('falls back to the first tab when the open tab belongs to a plugin that is disabled', async () => {
    const world = demoWorld()
    render(<App api={world.api} clients={LOADERS} />)
    fireEvent.click(await screen.findByTestId('panel-tab-run'))
    await screen.findByTestId('demo-tab')

    act(() => { world.setEnabled(false) })
    await waitFor(() => { expect(screen.queryByTestId('demo-tab')).toBeNull() })
    expect(screen.getByTestId('agent-work-view')).toBeTruthy()
    expect(lifecycle).toEqual(['mount tab', 'unmount tab'])
  })

  it('shows no settings page and no tab view for a plugin that ships no client', async () => {
    render(<App api={demoWorld().api} clients={{}} />)
    fireEvent.click(await screen.findByTestId('panel-tab-run'))
    expect((await screen.findByText('This tab has no view yet.')).textContent).toBe('This tab has no view yet.')
    fireEvent.click(screen.getByTestId('rail-settings'))
    await screen.findByRole('link', { name: 'General' })
    expect(screen.queryByRole('link', { name: 'Demo settings' })).toBeNull()
  })

  it('shows a view the client module does not export as an error', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<App api={demoWorld().api} clients={LOADERS} />)
    fireEvent.click(await railButton('ghost'))
    expect((await screen.findByTestId('plugin-view-error')).textContent).toContain('demo-ui exports no view named ghost')
    consoleError.mockRestore()
  })
})

describe('reading slots while plugins change', () => {
  it('keeps the newest answer when an older read finishes last', async () => {
    const answers: ((entries: SlotEntryView[]) => void)[] = []
    const api: Api = {
      ...createMockApi(),
      slot: () => new Promise<SlotEntryView[]>((resolve) => { answers.push(resolve) }),
      plugins: { ...createMockApi().plugins, watch: (handlers) => { queueMicrotask(() => { handlers.onState({ plugins: [], safeMode: false, warnings: [], server: { id: 'x', restart: 'shell' } }) }); return () => undefined } },
    }
    const { result } = renderHook(() => useSlotState(api, 'panel.tab', NO_ENTRIES))
    await waitFor(() => { expect(answers).toHaveLength(2) })
    const entry = (id: string): SlotEntryView => ({ plugin: 'demo-ui', id, order: 0, payload: { label: id } })
    await act(() => { answers[1]?.([entry('newer')]); return Promise.resolve() })
    await act(() => { answers[0]?.([entry('older')]); return Promise.resolve() })
    expect(result.current.entries.map((tab) => tab.id)).toEqual(['newer'])
  })
})
