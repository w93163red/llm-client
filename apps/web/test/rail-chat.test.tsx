import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../src/components/App.tsx'
import type { ClientLoaders } from '../src/plugins/clients.ts'
import { demoWorld } from './fixtures/plugin-ui/world.ts'
import { memoryStorage } from './fixtures.ts'

const LOADERS: ClientLoaders = { 'demo-ui': () => import('./fixtures/plugin-ui/demo-client.tsx') }
const TRACING_TITLE = 'Add request tracing hooks'

beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()) })
afterEach(() => { vi.unstubAllGlobals() })

const title = async () => (await screen.findByTestId('session-title')).textContent

describe('the Chat button in the rail', () => {
  it('returns from a plugin page to the session that was open before it', async () => {
    window.location.hash = '#/sessions/s-tracing'
    render(<App api={demoWorld().api} clients={LOADERS} />)
    await waitFor(async () => { expect(await title()).toBe(TRACING_TITLE) })

    fireEvent.click(await screen.findByTestId('rail-demo-ui-runs'))
    await screen.findByTestId('plugin-page')
    expect(screen.queryByTestId('session-title')).toBeNull()

    fireEvent.click(screen.getByTestId('rail-chat'))
    await waitFor(async () => { expect(await title()).toBe(TRACING_TITLE) })
    expect(window.location.hash).toBe('#/sessions/s-tracing')
    expect(screen.queryByTestId('plugin-page')).toBeNull()
    expect(screen.getByTestId('rail-chat').getAttribute('aria-current')).toBe('page')
  })

  it('returns from the Plugins page to the new-session draft', async () => {
    window.location.hash = '#/new'
    render(<App api={demoWorld().api} clients={LOADERS} />)
    await screen.findByTestId('new-session')

    fireEvent.click(await screen.findByTestId('rail-plugins'))
    await waitFor(() => { expect(screen.queryByTestId('new-session')).toBeNull() })

    fireEvent.click(screen.getByTestId('rail-chat'))
    expect(await screen.findByTestId('new-session')).toBeTruthy()
    expect(window.location.hash).toBe('#/new')
  })

  it('shows the default session when no chat was open before the plugin page', async () => {
    window.location.hash = '#/page/demo-ui/runs'
    render(<App api={demoWorld().api} clients={LOADERS} />)
    await screen.findByTestId('plugin-page')

    fireEvent.click(screen.getByTestId('rail-chat'))
    await waitFor(() => { expect(screen.queryByTestId('plugin-page')).toBeNull() })
    expect(await screen.findByTestId('session-title')).toBeTruthy()
    expect(window.location.hash).toBe('')
  })

  it('does not take Settings as the chat to return to', async () => {
    window.location.hash = '#/sessions/s-tracing'
    render(<App api={demoWorld().api} clients={LOADERS} />)
    await waitFor(async () => { expect(await title()).toBe(TRACING_TITLE) })

    fireEvent.click(screen.getByTestId('rail-settings'))
    await screen.findByTestId('settings')
    fireEvent.click(screen.getByTestId('rail-chat'))
    await waitFor(async () => { expect(await title()).toBe(TRACING_TITLE) })
    expect(window.location.hash).toBe('#/sessions/s-tracing')
  })
})
