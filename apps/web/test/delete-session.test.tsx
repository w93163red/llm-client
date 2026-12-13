import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../src/api/client.ts'
import { ApiRequestError } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import { DELETE_TIMEOUT_MS } from '../src/components/DeleteSessionDialog.tsx'
import { readOpenTerminals } from '../src/state/terminalOpen.ts'
import { memoryStorage } from './fixtures.ts'

const rowOf = (id: string) => {
  const row = document.querySelector<HTMLElement>(`[data-testid="session-row"][data-session-id="${id}"]`)
  if (row === null) throw new Error(`no row for ${id}`)
  return row
}
const deleteIn = (scope: HTMLElement) => within(scope).getByTestId<HTMLButtonElement>('delete-session')

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  window.location.hash = ''
})
afterEach(() => { vi.unstubAllGlobals() })

describe('deleting a session', () => {
  it('disables the control with a reason while the session runs or waits for approval', async () => {
    render(<App api={createMockApi()} />)
    await screen.findAllByTestId('session-row')
    for (const id of ['s-fix-flaky', 's-tracing']) {
      const button = deleteIn(rowOf(id))
      expect(button.disabled).toBe(true)
      expect(button.getAttribute('data-reason')).toBe('Stop the session before deleting it')
    }
    expect(deleteIn(rowOf('s-jitter')).disabled).toBe(false)
  })

  it('says the reason in a tooltip when a disabled control takes the keyboard focus', async () => {
    render(<App api={createMockApi()} />)
    await screen.findAllByTestId('session-row')
    const wrap = deleteIn(rowOf('s-fix-flaky')).parentElement as HTMLElement
    act(() => { wrap.focus() })
    expect((await screen.findByText('Stop the session before deleting it', { selector: '[data-slot="tooltip-content"]' }, { timeout: 3000 })).textContent).toBe('Stop the session before deleting it')
  })

  it('asks first, naming the session, and deletes nothing when cancelled', async () => {
    const deleteSession = vi.fn<Api['deleteSession']>(() => Promise.resolve())
    render(<App api={{ ...createMockApi(), deleteSession }} />)
    await screen.findAllByTestId('session-row')

    fireEvent.click(deleteIn(rowOf('s-jitter')))
    expect(screen.getByTestId('delete-dialog').textContent).toContain('Delete "Add backoff jitter option"?')
    expect(deleteSession).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('delete-cancel'))
    expect(screen.queryByTestId('delete-dialog')).toBeNull()
    expect(deleteSession).not.toHaveBeenCalled()
    expect(rowOf('s-jitter')).toBeTruthy()
  })

  it('removes a session that is not the open one without changing the open session', async () => {
    window.location.hash = '#/sessions/s-vitest'
    render(<App api={createMockApi()} />)
    await screen.findAllByTestId('session-row')

    fireEvent.click(deleteIn(rowOf('s-jitter')))
    fireEvent.click(screen.getByTestId('delete-confirm'))
    await waitFor(() => { expect(document.querySelector('[data-session-id="s-jitter"]')).toBeNull() })
    expect(window.location.hash).toBe('#/sessions/s-vitest')
  })

  it('moves to another session when the open one is deleted', async () => {
    window.location.hash = '#/sessions/s-jitter'
    render(<App api={createMockApi()} />)
    await screen.findAllByTestId('session-row')

    fireEvent.click(deleteIn(screen.getByRole('banner')))
    expect(screen.getByTestId('delete-dialog').textContent).toContain('Add backoff jitter option')
    fireEvent.click(screen.getByTestId('delete-confirm'))
    await waitFor(() => { expect(document.querySelector('[data-session-id="s-jitter"]')).toBeNull() })
    expect(window.location.hash).toBe('#/sessions/s-fix-flaky')
  })

  it('moves to the next session, never to the one just deleted', async () => {
    window.location.hash = '#/sessions/s-fix-flaky'
    const base = createMockApi()
    const gone = new Set<string>()
    const api: Api = {
      ...base,
      listSessions: async () => (await base.listSessions()).filter((session) => !gone.has(session.id)).map((session) => ({ ...session, status: 'idle' as const })),
      deleteSession: (id) => { gone.add(id); return Promise.resolve() },
    }
    render(<App api={api} />)
    await screen.findAllByTestId('session-row')

    fireEvent.click(deleteIn(screen.getByRole('banner')))
    fireEvent.click(screen.getByTestId('delete-confirm'))
    await waitFor(() => { expect(document.querySelector('[data-session-id="s-fix-flaky"]')).toBeNull() })
    expect(window.location.hash).toBe('#/sessions/s-tracing')
  })

  it('forgets that its terminal panel was open', async () => {
    window.location.hash = '#/sessions/s-jitter'
    render(<App api={createMockApi()} />)
    await screen.findAllByTestId('session-row')
    fireEvent.click(screen.getByTestId('rail-terminal'))
    expect([...readOpenTerminals()]).toEqual(['s-jitter'])

    fireEvent.click(deleteIn(rowOf('s-jitter')))
    fireEvent.click(screen.getByTestId('delete-confirm'))
    await waitFor(() => { expect(document.querySelector('[data-session-id="s-jitter"]')).toBeNull() })
    expect(readOpenTerminals().size).toBe(0)
  })

  it('shows the server refusal and keeps the session in the list', async () => {
    const deleteSession = vi.fn<Api['deleteSession']>(() => Promise.reject(new ApiRequestError('stop the session before deleting it', 409, 'conflict')))
    render(<App api={{ ...createMockApi(), deleteSession }} />)
    await screen.findAllByTestId('session-row')

    fireEvent.click(deleteIn(rowOf('s-jitter')))
    fireEvent.click(screen.getByTestId('delete-confirm'))
    expect((await screen.findByTestId('delete-error')).textContent).toBe('stop the session before deleting it')
    expect(screen.getByTestId('delete-dialog')).toBeTruthy()
    expect(rowOf('s-jitter')).toBeTruthy()
  })

  it('gives up on a server that never answers, so the buttons come back', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const deleteSession = vi.fn<Api['deleteSession']>(() => new Promise(() => undefined))
      render(<App api={{ ...createMockApi(), deleteSession }} />)
      await vi.waitFor(() => { expect(screen.getAllByTestId('session-row').length).toBeGreaterThan(0) })

      fireEvent.click(deleteIn(rowOf('s-jitter')))
      fireEvent.click(screen.getByTestId('delete-confirm'))
      expect(screen.getByTestId<HTMLButtonElement>('delete-confirm').disabled).toBe(true)
      await act(() => vi.advanceTimersByTimeAsync(DELETE_TIMEOUT_MS))
      expect(screen.getByTestId('delete-error').textContent).toContain('did not answer')
      expect(screen.getByTestId<HTMLButtonElement>('delete-confirm').disabled).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})
