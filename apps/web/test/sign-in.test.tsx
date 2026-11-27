import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHttpApi } from '../src/api/client.ts'
import type { Api } from '../src/api/client.ts'
import { createMockApi, realClock } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import { loginUrl } from '../src/components/SessionEnded.tsx'
import { resetSessionGuard, sessionHasEnded } from '../src/state/session-guard.ts'
import { memoryStorage } from './fixtures.ts'

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  window.location.hash = ''
  resetSessionGuard()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  resetSessionGuard()
})

const unauthorized = () => new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'Sign in to Mishu first.' } }), { status: 401 })

describe('the HTTP client and an ended session', () => {
  it('marks the session ended when the server answers 401 unauthorized', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(() => Promise.resolve(unauthorized())))
    await expect(createHttpApi().listSessions()).rejects.toMatchObject({ status: 401, code: 'unauthorized' })
    expect(sessionHasEnded()).toBe(true)
  })

  it('does not mark it ended for a 403 or for any other failure', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify({ error: { code: 'forbidden', message: 'no' } }), { status: 403 }))))
    await expect(createHttpApi().listSessions()).rejects.toMatchObject({ status: 403 })
    expect(sessionHasEnded()).toBe(false)
  })

  it('asks the server for the sign-in state and signs out through POST /api/auth/logout', async () => {
    const fetchStub = vi.fn<typeof fetch>((input) => Promise.resolve(new Response(typeof input === 'string' && input.endsWith('status') ? '{"required":true,"authenticated":true}' : '{"ok":true}', { status: 200 })))
    vi.stubGlobal('fetch', fetchStub)
    const api = createHttpApi()
    expect(await api.auth.status()).toEqual({ required: true, authenticated: true })
    await api.auth.logout()
    expect(fetchStub.mock.calls[1]).toEqual(['/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }])
  })
})

describe('a session event stream that closes', () => {
  class ClosedSource {
    static readonly CLOSED = 2
    static readonly opened: ClosedSource[] = []
    readonly readyState = 2
    private readonly listeners = new Map<string, () => void>()
    constructor() { ClosedSource.opened.push(this) }
    addEventListener(name: string, listener: () => void): void { this.listeners.set(name, listener) }
    close(): void { return }
    fail(): void { this.listeners.get('error')?.() }
  }

  const status = (body: unknown) => vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status: 200 })))

  it('marks the session ended when the server says the session is gone', async () => {
    vi.stubGlobal('fetch', status({ required: true, authenticated: false }))
    ClosedSource.opened.length = 0
    vi.stubGlobal('EventSource', ClosedSource)
    createHttpApi().openEvents('s1', { onEvent: () => undefined, onReset: () => undefined, onSynced: () => undefined, onCursor: () => undefined, onProblem: () => undefined })
    ClosedSource.opened[0]?.fail()
    await vi.waitFor(() => { expect(sessionHasEnded()).toBe(true) })
  })

  it('leaves a server that wants no sign-in, or a still valid session, alone', async () => {
    for (const body of [{ required: false, authenticated: true }, { required: true, authenticated: true }]) {
      vi.stubGlobal('fetch', status(body))
      ClosedSource.opened.length = 0
      vi.stubGlobal('EventSource', ClosedSource)
      createHttpApi().openEvents('s1', { onEvent: () => undefined, onReset: () => undefined, onSynced: () => undefined, onCursor: () => undefined, onProblem: () => undefined })
      ClosedSource.opened[0]?.fail()
      await vi.waitFor(() => { expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/auth/status', { method: 'GET' }) })
      expect(sessionHasEnded()).toBe(false)
    }
  })
})

describe('the app when sign-in is required', () => {
  it('shows a sign out button only when the server wants a sign-in', async () => {
    const { unmount } = render(<App api={createMockApi()} />)
    await screen.findAllByTestId('session-row')
    expect(screen.queryByTestId('rail-sign-out')).toBeNull()
    unmount()
    render(<App api={createMockApi(realClock, {}, { required: true })} />)
    expect(await screen.findByTestId('rail-sign-out')).toBeTruthy()
  })

  it('logs out and goes to the login page when the button is pressed', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { pathname: '/', search: '', hash: '', assign })
    const logout = vi.fn<Api['auth']['logout']>(() => Promise.resolve())
    render(<App api={{ ...createMockApi(realClock, {}, { required: true }), auth: { status: () => Promise.resolve({ required: true, authenticated: true }), logout } }} />)
    fireEvent.click(await screen.findByTestId('rail-sign-out'))
    await vi.waitFor(() => { expect(assign).toHaveBeenCalledExactlyOnceWith('/login') })
    expect(logout).toHaveBeenCalledOnce()
  })

  it('covers the app with a sign-in notice when the session ends, naming where to come back to', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    window.history.replaceState(null, '', '/sessions/s-1?tab=review')
    render(<App api={createMockApi(realClock, {}, { required: true, expireAfterMs: 2000 })} />)
    await screen.findAllByTestId('session-row')
    expect(screen.queryByTestId('session-ended')).toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(2100) })
    const dialog = screen.getByTestId('session-ended')
    expect(dialog.getAttribute('role')).toBe('alertdialog')
    expect(dialog.textContent).toContain('Your session ended')
    expect(screen.getByTestId('session-ended-signin').getAttribute('href')).toBe('/login?expired=1&to=%2Fsessions%2Fs-1%3Ftab%3Dreview')
    window.history.replaceState(null, '', '/')
  })
})

describe('the sign-in link', () => {
  it('sends the path and query along, encoded', () => {
    expect(loginUrl({ pathname: '/a b', search: '?x=1&y=2' })).toBe('/login?expired=1&to=%2Fa+b%3Fx%3D1%26y%3D2')
  })
})
