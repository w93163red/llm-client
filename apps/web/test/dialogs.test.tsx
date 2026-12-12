import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import { Dialog } from '../src/components/Dialog.tsx'
import { memoryStorage } from './fixtures.ts'

function Harness({ busy = false, alert = false, onClose }: { busy?: boolean; alert?: boolean; onClose: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" data-testid="opener" onClick={() => { setOpen(true) }}>Open</button>
      {open && (
        <Dialog alert={alert} title="Example" titleId="example-title" testId="example" busy={busy} onClose={() => { onClose(); setOpen(false) }}>
          <input data-testid="first" />
          <input data-testid="second" data-autofocus />
        </Dialog>
      )}
    </>
  )
}

const openFrom = async () => {
  const opener = screen.getByTestId('opener')
  opener.focus()
  fireEvent.click(opener)
  await screen.findByTestId('example')
  return opener
}
const overlay = (alert: boolean) => document.querySelector<HTMLElement>(alert ? '[data-slot="alert-dialog-overlay"]' : '[data-slot="dialog-overlay"]') as HTMLElement
const outsideClick = (alert: boolean) => {
  const backdrop = overlay(alert)
  fireEvent.pointerDown(backdrop)
  fireEvent.mouseDown(backdrop)
  if (backdrop.isConnected) fireEvent.click(backdrop)
}

describe.each([false, true])('Dialog with alert=%s', (alert) => {
  it('is named by its title, has the role of its kind and focuses the element marked data-autofocus', async () => {
    render(<Harness alert={alert} onClose={() => undefined} />)
    await openFrom()

    expect(screen.getByRole(alert ? 'alertdialog' : 'dialog', { name: 'Example' }).getAttribute('data-testid')).toBe('example')
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByTestId('second')) })
  })

  it('closes on Escape and on a click outside, and gives focus back to the opener', async () => {
    const onClose = vi.fn()
    render(<Harness alert={alert} onClose={onClose} />)
    const opener = await openFrom()

    fireEvent.keyDown(screen.getByTestId('second'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => { expect(screen.queryByTestId('example')).toBeNull() })
    await waitFor(() => { expect(document.activeElement).toBe(opener) })

    fireEvent.click(opener)
    await screen.findByTestId('example')
    outsideClick(alert)
    expect(onClose).toHaveBeenCalledTimes(2)
    await waitFor(() => { expect(document.activeElement).toBe(opener) })
  })

  it('stays open on Escape and on a click outside while it is busy', async () => {
    const onClose = vi.fn()
    render(<Harness alert={alert} busy onClose={onClose} />)
    await openFrom()

    fireEvent.keyDown(screen.getByTestId('second'), { key: 'Escape' })
    outsideClick(alert)
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))

    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId('example')).toBeTruthy()
  })
})

describe('the delete dialog', () => {
  const row = (id: string) => document.querySelector(`[data-testid="session-row"][data-session-id="${id}"]`) as HTMLElement
  const openDelete = async (api: Api) => {
    window.location.hash = ''
    render(<App api={api} />)
    await screen.findAllByTestId('session-row')
    const trigger = row('s-jitter').querySelector<HTMLElement>('[data-testid="delete-session"]') as HTMLElement
    trigger.focus()
    fireEvent.click(trigger)
    await screen.findByTestId('delete-dialog')
    return trigger
  }

  it('is an alert dialog titled with the session name, described by what is removed, with focus on Cancel', async () => {
    vi.stubGlobal('localStorage', memoryStorage())
    await openDelete(createMockApi())

    const dialog = screen.getByRole('alertdialog', { name: 'Delete "Add backoff jitter option"?' })
    expect(dialog.getAttribute('data-testid')).toBe('delete-dialog')
    expect(dialog.getAttribute('aria-describedby')).toBe('delete-session-body')
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByTestId('delete-cancel')) })
    vi.unstubAllGlobals()
  })

  it('is cancelled by Escape and by a click outside, deleting nothing, and focus goes back to the trash button', async () => {
    vi.stubGlobal('localStorage', memoryStorage())
    const deleteSession = vi.fn<Api['deleteSession']>(() => Promise.resolve())
    const trigger = await openDelete({ ...createMockApi(), deleteSession })

    fireEvent.keyDown(screen.getByTestId('delete-cancel'), { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByTestId('delete-dialog')).toBeNull() })
    await waitFor(() => { expect(document.activeElement).toBe(trigger) })

    fireEvent.click(trigger)
    await screen.findByTestId('delete-dialog')
    outsideClick(true)
    await waitFor(() => { expect(screen.queryByTestId('delete-dialog')).toBeNull() })
    await waitFor(() => { expect(document.activeElement).toBe(trigger) })
    expect(deleteSession).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('keeps the dialog open with the error while the server is busy or refuses, and ignores Escape and outside clicks while busy', async () => {
    vi.stubGlobal('localStorage', memoryStorage())
    let refuse: (error: Error) => void = () => undefined
    const deleteSession = vi.fn<Api['deleteSession']>(() => new Promise<void>((_resolve, reject) => { refuse = reject }))
    await openDelete({ ...createMockApi(), deleteSession })

    fireEvent.click(screen.getByTestId('delete-confirm'))
    fireEvent.keyDown(screen.getByTestId('delete-cancel'), { key: 'Escape' })
    outsideClick(true)
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(screen.getByTestId('delete-dialog')).toBeTruthy()

    await act(async () => { refuse(new Error('stop the session first')) })
    expect((await screen.findByTestId('delete-error')).textContent).toBe('stop the session first')
    expect(screen.getByTestId('delete-dialog')).toBeTruthy()
    vi.unstubAllGlobals()
  })
})
