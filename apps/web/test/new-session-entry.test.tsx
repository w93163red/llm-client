import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'

afterEach(() => {
  cleanup()
  window.location.hash = ''
})

async function openChat() {
  window.location.hash = '#/sessions/s-vitest'
  render(<App api={createMockApi()} />)
  await screen.findAllByTestId('session-row')
}

describe('the New session entry with sessions present', () => {
  it('is a button in the sidebar that opens the New session screen', async () => {
    await openChat()
    const sidebar = within(screen.getByRole('complementary', { name: 'Sessions' }))
    fireEvent.click(sidebar.getByRole('button', { name: 'New session' }))
    expect(await screen.findByTestId('new-session')).toBeTruthy()
    expect(window.location.hash).toBe('#/new')
  })

  it('is marked as the current page while the New session screen is open', async () => {
    await openChat()
    const sidebar = within(screen.getByRole('complementary', { name: 'Sessions' }))
    expect(sidebar.getByRole('button', { name: 'New session' }).getAttribute('aria-current')).toBeNull()
    fireEvent.click(sidebar.getByRole('button', { name: 'New session' }))
    await screen.findByTestId('new-session')
    expect(sidebar.getByRole('button', { name: 'New session' }).getAttribute('aria-current')).toBe('page')
  })

  it('is a header button once the sidebar is hidden', async () => {
    await openChat()
    expect(screen.queryByRole('banner')?.querySelector('button[aria-label="New session"]')).toBeNull()
    fireEvent.click(screen.getByLabelText('Hide sidebar'))
    const header = within(screen.getByRole('banner'))
    fireEvent.click(header.getByRole('button', { name: 'New session' }))
    expect(await screen.findByTestId('new-session')).toBeTruthy()
    expect(window.location.hash).toBe('#/new')
  })
})
