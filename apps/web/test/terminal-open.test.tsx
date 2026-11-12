import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import { readOpenTerminals } from '../src/state/terminalOpen.ts'
import { memoryStorage } from './fixtures.ts'

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  window.location.hash = '#/sessions/s-jitter'
})
afterEach(() => { vi.unstubAllGlobals() })

const panel = () => screen.queryByTestId('terminal-panel')

describe('the terminal panel remembers it was open', () => {
  it('opens again after a reload, for the session it was opened in and no other', async () => {
    const first = render(<App api={createMockApi()} />)
    await screen.findAllByTestId('session-row')
    expect(panel()).toBeNull()
    fireEvent.click(screen.getByTestId('rail-terminal'))
    expect(panel()).not.toBeNull()
    first.unmount()

    render(<App api={createMockApi()} />)
    await screen.findAllByTestId('session-row')
    expect(panel()).not.toBeNull()

    window.location.hash = '#/sessions/s-vitest'
    await waitFor(() => { expect(panel()).toBeNull() })
    window.location.hash = '#/sessions/s-jitter'
    await waitFor(() => { expect(panel()).not.toBeNull() })
  })

  it('stays closed after it is hidden', async () => {
    const first = render(<App api={createMockApi()} />)
    await screen.findAllByTestId('session-row')
    fireEvent.click(screen.getByTestId('rail-terminal'))
    fireEvent.click(screen.getByLabelText('Hide terminal'))
    expect(readOpenTerminals().has('s-jitter')).toBe(false)
    first.unmount()
    render(<App api={createMockApi()} />)
    await screen.findAllByTestId('session-row')
    expect(panel()).toBeNull()
  })

  it('reads a damaged or foreign stored value as nothing open', () => {
    window.localStorage.setItem('mishu.terminal.open', '{"s-jitter":true}')
    expect(readOpenTerminals().size).toBe(0)
    window.localStorage.setItem('mishu.terminal.open', 'not json')
    expect(readOpenTerminals().size).toBe(0)
    window.localStorage.setItem('mishu.terminal.open', '["a", 3, "b"]')
    expect([...readOpenTerminals()]).toEqual(['a', 'b'])
  })
})
