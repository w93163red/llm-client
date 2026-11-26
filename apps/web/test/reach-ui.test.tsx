import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FolderListing } from '@mishu/protocol'
import { createHttpApi } from '../src/api/client.ts'
import { GAVE_UP_MESSAGE, RETRYING_MESSAGE, ServerUnreachableError, getConnection, markFailed, markRetrying, resetConnection } from '../src/api/reach.ts'
import type { ReachClock } from '../src/api/reach.ts'
import { createMockApi } from '../src/api/mock.ts'
import { ConnectionBanner } from '../src/components/ConnectionBanner.tsx'
import { FolderBrowser } from '../src/components/FolderBrowser.tsx'

beforeEach(() => {
  resetConnection()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const instantClock: ReachClock = { now: (() => { let now = 0; return () => (now += 1000) })(), wait: () => Promise.resolve() }

describe('the folder browser while the server cannot be reached', () => {
  it('shows the clear message and not the browser text when the API rejects as unreachable', async () => {
    const listFolders = vi.fn(() => Promise.reject(new ServerUnreachableError(GAVE_UP_MESSAGE)))
    render(<FolderBrowser api={{ ...createMockApi(), listFolders }} onChoose={vi.fn()} onCancel={vi.fn()} />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(GAVE_UP_MESSAGE)
    expect(document.body.textContent).not.toContain('Failed to fetch')
  })

  it('shows the clear message through the real client when fetch throws', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))))
    render(<FolderBrowser api={{ ...createMockApi(), listFolders: (path, hidden) => createHttpApi(instantClock).listFolders(path, hidden) }} onChoose={vi.fn()} onCancel={vi.fn()} />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(GAVE_UP_MESSAGE)
    expect(document.body.textContent).not.toContain('Failed to fetch')
  })

  it('lists the folders again once the server answers', async () => {
    const listing: FolderListing = { path: '/Users/demo', parent: '/Users', home: '/Users/demo', folders: ['code'], truncated: false }
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch'))).mockImplementation(() => Promise.resolve(new Response(JSON.stringify(listing), { status: 200 }))))
    render(<FolderBrowser api={{ ...createMockApi(), listFolders: (path, hidden) => createHttpApi(instantClock).listFolders(path, hidden) }} onChoose={vi.fn()} onCancel={vi.fn()} />)
    await waitFor(() => { expect(screen.getByTestId('folder-path').textContent).toBe('/Users/demo') })
  })
})

describe('the connection banner', () => {
  it('shows nothing while the server is reachable', () => {
    render(<ConnectionBanner />)
    expect(screen.queryByTestId('connection-banner')).toBeNull()
  })

  it('says it is retrying, with no Retry button', () => {
    render(<ConnectionBanner />)
    act(() => { markRetrying() })
    const banner = screen.getByRole('status')
    expect(banner.textContent).toContain(RETRYING_MESSAGE)
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('shows the give-up message as an alert with a Retry button that probes the public route and clears on an answer', async () => {
    const fetchStub = vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify({ required: false, authenticated: true }), { status: 200 })))
    vi.stubGlobal('fetch', fetchStub)
    render(<ConnectionBanner />)
    act(() => { markFailed(GAVE_UP_MESSAGE) })
    expect(screen.getByRole('alert').textContent).toContain(GAVE_UP_MESSAGE)

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() => { expect(screen.queryByTestId('connection-banner')).toBeNull() })
    expect(fetchStub.mock.calls[0]?.[0]).toBe('/api/auth/status')
    expect(getConnection()).toEqual({ state: 'online' })
  })

  it('stays failed when the probe cannot reach the server either', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))))
    render(<ConnectionBanner />)
    act(() => { markFailed(GAVE_UP_MESSAGE) })
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Retry' })).toBeDefined() })
    expect(screen.getByRole('alert').textContent).toContain(GAVE_UP_MESSAGE)
  })
})
