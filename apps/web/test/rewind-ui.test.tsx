import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../src/api/client.ts'
import { ApiRequestError } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import { FILES_LIMITS, NO_SNAPSHOT, STOP_FIRST, SUB_SESSION } from '../src/sessions/branches.ts'
import { setDraft } from '../src/state/draft.ts'
import { memoryStorage } from './fixtures.ts'

const writes: string[] = []

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => { writes.push(text); return Promise.resolve() } } })
  writes.length = 0
  window.location.hash = ''
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: () => undefined })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const SECOND_TURN = 'Add a `random` option so tests can fix the jitter, and write it up in the docs.'

async function openApp(hash: string, api: Api = createMockApi()): Promise<Api> {
  window.location.hash = hash
  render(<App api={api} />)
  await screen.findAllByTestId('session-row')
  return api
}

const turnOf = (text: string): HTMLElement => {
  const bubble = screen.getAllByTestId('user-bubble').find((candidate) => candidate.textContent === text)
  const turn = bubble?.closest<HTMLElement>('[data-anchor^="user:"]')
  if (turn === undefined || turn === null) throw new Error(`no user message "${text}"`)
  return turn
}
const inTurn = (text: string, testId: string) => within(turnOf(text)).getByTestId(testId)
const menu = () => screen.getByRole('menu')
const waitForTranscript = async (text: string) => { await waitFor(() => { expect(screen.getAllByTestId('user-bubble').some((b) => b.textContent === text)).toBe(true) }) }

describe('the bar under a message', () => {
  it('puts Copy, Edit and Rewind under each user message and Retry and Copy under the last reply only', async () => {
    await openApp('#/sessions/s-rewind')
    await waitForTranscript(SECOND_TURN)
    expect(screen.getAllByTestId('user-bar')).toHaveLength(2)
    expect(within(turnOf(SECOND_TURN)).getByTestId('user-bar').querySelectorAll('button')).toHaveLength(3)
    expect(screen.getAllByTestId('reply-bar')).toHaveLength(1)
    const bar = screen.getByTestId('reply-bar')
    expect(within(bar).getByTestId('msg-retry').getAttribute('aria-label')).toBe('Retry')
    expect(within(bar).getByTestId('msg-copy').getAttribute('aria-label')).toBe('Copy message')
    expect(bar.closest('[data-bar-host]')?.textContent).toContain('documented it in')
  })

  it('copies the message text', async () => {
    await openApp('#/sessions/s-rewind')
    await waitForTranscript(SECOND_TURN)
    fireEvent.click(inTurn(SECOND_TURN, 'msg-copy'))
    await waitFor(() => { expect(writes).toEqual([SECOND_TURN]) })
    expect(inTurn(SECOND_TURN, 'msg-copy').getAttribute('aria-label')).toBe('Copied')
  })

  it('disables Edit, Rewind and Retry with the reason while the session runs', async () => {
    await openApp('#/sessions/s-fix-flaky')
    await waitFor(() => { expect(screen.getAllByTestId('msg-edit').length).toBeGreaterThan(0) })
    for (const button of [...screen.getAllByTestId('msg-edit'), ...screen.getAllByTestId('msg-rewind')]) {
      expect(button.getAttribute('aria-disabled')).toBe('true')
      expect(button.getAttribute('title')).toBe(STOP_FIRST)
    }
  })

  it('disables them with the sub-session reason in a session another agent started', async () => {
    await openApp('#/sessions/s-timers')
    await waitFor(() => { expect(screen.getAllByTestId('msg-edit').length).toBeGreaterThan(0) })
    expect(screen.getByTestId('msg-edit').getAttribute('title')).toBe(SUB_SESSION)
    expect(screen.getByTestId('msg-rewind').getAttribute('title')).toBe(SUB_SESSION)
    expect(screen.getByTestId('msg-retry').getAttribute('title')).toBe(SUB_SESSION)
  })

  it('does nothing when a disabled button is clicked', async () => {
    const api = createMockApi()
    const branch = vi.spyOn(api, 'branch')
    await openApp('#/sessions/s-timers', api)
    await waitFor(() => { expect(screen.getAllByTestId('msg-retry')).toHaveLength(1) })
    fireEvent.click(screen.getByTestId('msg-retry'))
    fireEvent.click(screen.getByTestId('msg-edit'))
    expect(branch).not.toHaveBeenCalled()
    expect(screen.queryByTestId('user-editor')).toBeNull()
  })
})

describe('the message context menu', () => {
  it('offers Edit and Rewind on a user message and Retry on the last reply', async () => {
    await openApp('#/sessions/s-rewind')
    await waitForTranscript(SECOND_TURN)
    fireEvent.contextMenu(turnOf(SECOND_TURN))
    expect(within(menu()).getAllByRole('menuitem').map((entry) => entry.textContent).slice(0, 4)).toEqual(['Copy message', 'Quote in the composer', 'Edit message', 'Rewind to before this message'])
    fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Edit message' }))
    expect(await screen.findByTestId('user-editor')).toBeTruthy()
    cleanup()

    await openApp('#/sessions/s-rewind')
    await screen.findByTestId('reply-bar')
    const lastReply = screen.getAllByTestId('assistant-text').at(-1)
    if (lastReply === undefined) throw new Error('no reply')
    fireEvent.contextMenu(lastReply)
    expect(within(menu()).getByRole('menuitem', { name: 'Retry' }).getAttribute('aria-disabled')).toBeNull()
  })

  it('shows the reason in the menu when the session is a sub-session', async () => {
    await openApp('#/sessions/s-timers')
    const bubble = await screen.findByTestId('user-bubble')
    fireEvent.contextMenu(bubble)
    const edit = within(menu()).getByRole('menuitem', { name: 'Edit message' })
    expect(edit.getAttribute('aria-disabled')).toBe('true')
    expect(edit.getAttribute('title')).toBe(SUB_SESSION)
  })
})

describe('editing a message', () => {
  it('turns the bubble into an editor with the text, and Cancel and Escape put the bubble back', async () => {
    await openApp('#/sessions/s-rewind')
    await waitForTranscript(SECOND_TURN)
    fireEvent.click(inTurn(SECOND_TURN, 'msg-edit'))
    const input = await screen.findByTestId<HTMLTextAreaElement>('edit-input')
    expect(input.value).toBe(SECOND_TURN)
    expect(document.activeElement).toBe(input)
    expect(screen.queryByTestId('user-bar')?.closest('[data-testid="user-editor"]')).toBeNull()

    fireEvent.change(input, { target: { value: 'something else' } })
    fireEvent.click(screen.getByTestId('edit-cancel'))
    expect(screen.queryByTestId('user-editor')).toBeNull()
    await waitForTranscript(SECOND_TURN)

    fireEvent.click(inTurn(SECOND_TURN, 'msg-edit'))
    fireEvent.keyDown(await screen.findByTestId('edit-input'), { key: 'Escape' })
    expect(screen.queryByTestId('user-editor')).toBeNull()
  })

  it('sends the new text with Ctrl+Enter, branches with action edit and opens the new session', async () => {
    const api = createMockApi()
    const branch = vi.spyOn(api, 'branch')
    await openApp('#/sessions/s-rewind', api)
    await waitForTranscript(SECOND_TURN)
    fireEvent.click(inTurn(SECOND_TURN, 'msg-edit'))
    const input = await screen.findByTestId('edit-input')
    expect(screen.getByTestId<HTMLButtonElement>('edit-send').disabled).toBe(false)
    fireEvent.change(input, { target: { value: '  Only write the docs.  ' } })
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true })

    await waitFor(() => { expect(branch).toHaveBeenCalledExactlyOnceWith('s-rewind', { userId: 'u2', action: 'edit', text: 'Only write the docs.', files: 'keep' }) })
    await waitFor(() => { expect(window.location.hash).toMatch(/^#\/sessions\/s-new-/) })
    await waitForTranscript('Only write the docs.')
    expect(screen.getByTestId('branch-marker').textContent).toContain('Branched from Document the retry options')
    expect(screen.queryByTestId('user-editor')).toBeNull()
  })

  it('keeps Send off for empty text', async () => {
    await openApp('#/sessions/s-rewind')
    await waitForTranscript(SECOND_TURN)
    fireEvent.click(inTurn(SECOND_TURN, 'msg-edit'))
    fireEvent.change(await screen.findByTestId('edit-input'), { target: { value: '   ' } })
    expect(screen.getByTestId<HTMLButtonElement>('edit-send').disabled).toBe(true)
  })

  it('shows the message the server sent, inline, and keeps the editor open', async () => {
    const api = { ...createMockApi(), branch: () => Promise.reject(new ApiRequestError('stop the turn first, it began a moment ago', 409, 'conflict')) }
    await openApp('#/sessions/s-rewind', api)
    await waitForTranscript(SECOND_TURN)
    fireEvent.click(inTurn(SECOND_TURN, 'msg-edit'))
    fireEvent.click(await screen.findByTestId('edit-send'))
    expect((await screen.findByTestId('edit-error')).textContent).toBe('stop the turn first, it began a moment ago')
    expect(screen.getByTestId<HTMLTextAreaElement>('edit-input').value).toBe(SECOND_TURN)
    expect(window.location.hash).toBe('#/sessions/s-rewind')
  })

  it('offers the files checkbox only on a message with a snapshot, unchecked, and loads the count when it is ticked', async () => {
    const api = createMockApi()
    const preview = vi.spyOn(api, 'branchPreview')
    const branch = vi.spyOn(api, 'branch')
    await openApp('#/sessions/s-rewind', api)
    await waitForTranscript(SECOND_TURN)
    fireEvent.click(inTurn('List the options that `retry()` accepts.', 'msg-edit'))
    await screen.findByTestId('edit-input')
    expect(screen.queryByTestId('edit-restore')).toBeNull()
    fireEvent.click(screen.getByTestId('edit-cancel'))

    fireEvent.click(inTurn(SECOND_TURN, 'msg-edit'))
    const box = await screen.findByTestId<HTMLInputElement>('edit-restore')
    expect(box.checked).toBe(false)
    expect(box.closest('label')?.textContent).toBe('Also restore the files to before this message')
    expect(preview).not.toHaveBeenCalled()
    fireEvent.click(box)
    await waitFor(() => { expect(screen.getByTestId('edit-files-note').textContent).toContain('3 files change') })
    expect(preview).toHaveBeenCalledExactlyOnceWith('s-rewind', 'u2')
    expect(screen.queryByTestId('file-changes')).toBeNull()
    fireEvent.click(screen.getByTestId('edit-files-toggle'))
    expect(screen.getByTestId('file-changes-added').textContent).toContain('docs/retry.md')
    expect(screen.getByTestId('file-changes-modified').textContent).toContain('packages/client/src/retry.ts')

    fireEvent.click(screen.getByTestId('edit-send'))
    await waitFor(() => { expect(branch).toHaveBeenCalledWith('s-rewind', { userId: 'u2', action: 'edit', text: SECOND_TURN, files: 'restore' }) })
  })
})

describe('rewinding', () => {
  it('opens a dialog with the conversation-only choice selected, and the memory sentence for a native fork', async () => {
    await openApp('#/sessions/s-rewind')
    await waitForTranscript(SECOND_TURN)
    fireEvent.click(inTurn(SECOND_TURN, 'msg-rewind'))
    const dialog = await screen.findByTestId('rewind-dialog')
    expect(within(dialog).getByRole('heading').textContent).toBe('Rewind to before this message')
    expect(screen.getByTestId('rewind-keep').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('rewind-restore').getAttribute('aria-checked')).toBe('false')
    await waitFor(() => { expect(screen.getByTestId('rewind-context').textContent).toBe("The agent's memory is cut at this point.") })
    expect(screen.queryByTestId('rewind-limits')).toBeNull()
    expect(screen.getByTestId('dialog-confirm').textContent).toBe('Rewind')
  })

  it('lists the files and the limits once Conversation and files is chosen, and rewinds with files restore', async () => {
    const api = createMockApi()
    const branch = vi.spyOn(api, 'branch')
    await openApp('#/sessions/s-rewind', api)
    await waitForTranscript(SECOND_TURN)
    fireEvent.click(inTurn(SECOND_TURN, 'msg-rewind'))
    await screen.findByTestId('rewind-dialog')
    await waitFor(() => { expect(screen.getByTestId('rewind-restore').hasAttribute('data-disabled')).toBe(false) })
    fireEvent.click(screen.getByTestId('rewind-restore'))
    expect(screen.getByTestId('rewind-count').textContent).toBe('3 files will change')
    expect(screen.getByTestId('file-changes-added').textContent).toContain('Will be deleted')
    expect(screen.getByTestId('file-changes-modified').textContent).toContain('Will be reverted')
    expect(screen.getByTestId('rewind-limits').textContent).toBe(FILES_LIMITS)
    fireEvent.click(screen.getByTestId('dialog-confirm'))

    await waitFor(() => { expect(branch).toHaveBeenCalledExactlyOnceWith('s-rewind', { userId: 'u2', action: 'rewind', files: 'restore' }) })
    await waitFor(() => { expect(window.location.hash).toMatch(/^#\/sessions\/s-new-/) })
    await waitFor(() => { expect(screen.getByTestId<HTMLTextAreaElement>('composer').querySelector('textarea')?.value).toBe(SECOND_TURN) })
    const field = screen.getByTestId('composer').querySelector('textarea')
    expect(document.activeElement).toBe(field)
    expect(field?.selectionStart).toBe(SECOND_TURN.length)
    expect(screen.queryByTestId('rewind-dialog')).toBeNull()
    const marker = screen.getByTestId('branch-marker')
    expect(within(marker).getByTestId('branch-files').textContent).toContain('Files were restored to before this message')
    expect(within(marker).getByTestId('branch-context').textContent).toBe("The agent's memory was cut here")
  })

  it('disables the files choice with the reason when no snapshot was taken, and rewinds the conversation only', async () => {
    const api = createMockApi()
    const branch = vi.spyOn(api, 'branch')
    await openApp('#/sessions/s-rewind', api)
    await waitForTranscript(SECOND_TURN)
    fireEvent.click(inTurn('List the options that `retry()` accepts.', 'msg-rewind'))
    await screen.findByTestId('rewind-dialog')
    const files = screen.getByTestId('rewind-restore')
    expect(files.hasAttribute('data-disabled')).toBe(true)
    expect(screen.getByTestId('rewind-restore-reason').textContent).toBe(NO_SNAPSHOT)
    await waitFor(() => { expect(screen.getByTestId('rewind-context').textContent).toBe('') })
    fireEvent.click(screen.getByTestId('dialog-confirm'))
    await waitFor(() => { expect(branch).toHaveBeenCalledExactlyOnceWith('s-rewind', { userId: 'u1', action: 'rewind', files: 'keep' }) })
  })

  it('leaves the original session untouched and closes with Escape', async () => {
    const api = createMockApi()
    const branch = vi.spyOn(api, 'branch')
    await openApp('#/sessions/s-rewind', api)
    await waitForTranscript(SECOND_TURN)
    fireEvent.click(inTurn(SECOND_TURN, 'msg-rewind'))
    fireEvent.keyDown(await screen.findByTestId('rewind-dialog'), { key: 'Escape' })
    expect(screen.queryByTestId('rewind-dialog')).toBeNull()
    expect(branch).not.toHaveBeenCalled()
  })

  it('shows the server message inside the dialog when the rewind fails', async () => {
    const api = { ...createMockApi(), branch: () => Promise.reject(new ApiRequestError('the folder changed under us', 409, 'conflict')) }
    await openApp('#/sessions/s-rewind', api)
    await waitForTranscript(SECOND_TURN)
    fireEvent.click(inTurn(SECOND_TURN, 'msg-rewind'))
    await screen.findByTestId('rewind-dialog')
    fireEvent.click(screen.getByTestId('dialog-confirm'))
    expect((await screen.findByTestId('dialog-error')).textContent).toBe('the folder changed under us')
    expect(screen.getByTestId('rewind-dialog')).toBeTruthy()
  })
})

describe('retrying', () => {
  it('retries at once when the last turn has no snapshot', async () => {
    const api = createMockApi()
    const branch = vi.spyOn(api, 'branch')
    await openApp('#/sessions/s-vitest', api)
    fireEvent.click(await screen.findByTestId('msg-retry'))
    await waitFor(() => { expect(branch).toHaveBeenCalledExactlyOnceWith('s-vitest', { userId: expect.stringMatching(/^u-/) as string, action: 'retry', files: 'keep' }) })
    await waitFor(() => { expect(window.location.hash).toMatch(/^#\/sessions\/s-new-/) })
    await waitForTranscript('Please work on: Bump vitest to 3.2')
    expect(screen.queryByTestId('rewind-dialog')).toBeNull()
  })

  it('asks about the files first when the last turn changed some', async () => {
    const api = createMockApi()
    const branch = vi.spyOn(api, 'branch')
    await openApp('#/sessions/s-rewind', api)
    fireEvent.click(await screen.findByTestId('msg-retry'))
    const dialog = await screen.findByTestId('rewind-dialog')
    expect(within(dialog).getByRole('heading').textContent).toBe('Retry the last reply')
    expect(branch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('rewind-restore'))
    expect(screen.getByTestId('rewind-limits')).toBeTruthy()
    fireEvent.click(screen.getByTestId('dialog-confirm'))
    await waitFor(() => { expect(branch).toHaveBeenCalledExactlyOnceWith('s-rewind', { userId: 'u2', action: 'retry', files: 'restore' }) })
    await waitFor(() => { expect(window.location.hash).toMatch(/^#\/sessions\/s-new-/) })
  })

  it('retries at once, keeping the files, when the snapshot shows no change', async () => {
    const api = createMockApi()
    api.branchPreview = () => Promise.resolve({ context: 'forked', files: { state: 'unchanged' } })
    const branch = vi.spyOn(api, 'branch')
    await openApp('#/sessions/s-rewind', api)
    fireEvent.click(await screen.findByTestId('msg-retry'))
    await waitFor(() => { expect(branch).toHaveBeenCalledExactlyOnceWith('s-rewind', { userId: 'u2', action: 'retry', files: 'keep' }) })
  })

  it('reports a refused retry in a dialog with the server message', async () => {
    const api = { ...createMockApi(), branch: () => Promise.reject(new ApiRequestError('stop the turn first', 409, 'conflict')) }
    await openApp('#/sessions/s-vitest', api)
    fireEvent.click(await screen.findByTestId('msg-retry'))
    expect((await screen.findByTestId('dialog-error')).textContent).toBe('stop the turn first')
    fireEvent.click(screen.getByTestId('dialog-confirm'))
    expect(screen.queryByTestId('branch-error-dialog')).toBeNull()
  })

  it('has no Retry bar while the last turn is still running', async () => {
    await openApp('#/sessions/s-fix-flaky')
    await waitFor(() => { expect(screen.getAllByTestId('msg-edit').length).toBeGreaterThan(0) })
    expect(screen.queryByTestId('msg-retry')).toBeNull()
  })
})

describe('the branch marker and the version arrows', () => {
  async function branchOffEdit(api: Api, files: 'keep' | 'restore' = 'keep'): Promise<void> {
    await openApp('#/sessions/s-rewind', api)
    await waitForTranscript(SECOND_TURN)
    fireEvent.click(inTurn(SECOND_TURN, 'msg-edit'))
    const input = await screen.findByTestId('edit-input')
    fireEvent.change(input, { target: { value: 'Only write the docs.' } })
    if (files === 'restore') {
      fireEvent.click(screen.getByTestId('edit-restore'))
      await waitFor(() => { expect(screen.getByTestId('edit-files-note').textContent).toContain('files change') })
    }
    fireEvent.click(screen.getByTestId('edit-send'))
    await waitFor(() => { expect(window.location.hash).toMatch(/^#\/sessions\/s-new-/) })
    await waitForTranscript('Only write the docs.')
  }

  it('links the marker to the source session, and says how the memory was rebuilt', async () => {
    await branchOffEdit(createMockApi())
    const marker = screen.getByTestId('branch-marker')
    expect(within(marker).getByTestId('branch-context').textContent).toBe("The agent's memory was cut here")
    expect(within(marker).queryByTestId('branch-files')).toBeNull()
    fireEvent.click(within(marker).getByTestId('branch-source-link'))
    expect(window.location.hash).toBe('#/sessions/s-rewind')
  })

  it('undoes the file restore from the marker, once', async () => {
    const api = createMockApi()
    const undo = vi.spyOn(api, 'undoBranchFiles')
    await branchOffEdit(api, 'restore')
    const marker = screen.getByTestId('branch-marker')
    expect(within(marker).getByTestId('branch-files').textContent).toContain('Files were restored to before this message')
    fireEvent.click(within(marker).getByTestId('branch-undo-files'))
    await waitFor(() => { expect(screen.getByTestId('branch-files').textContent).toBe('Files are back as they were') })
    expect(undo).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^s-new-/) as string)
    expect(screen.queryByTestId('branch-undo-files')).toBeNull()
  })

  it('shows 2/2 under the replacement, and 1/2 under the replaced message in the source, and the arrows move between them', async () => {
    await branchOffEdit(createMockApi())
    const replacement = turnOf('Only write the docs.')
    expect(within(replacement).getByTestId('version-count').textContent).toBe('2/2')
    expect(within(replacement).getByLabelText<HTMLButtonElement>('Next version').disabled).toBe(true)
    fireEvent.click(within(replacement).getByLabelText('Previous version'))

    expect(window.location.hash).toBe('#/sessions/s-rewind')
    await waitForTranscript(SECOND_TURN)
    const replaced = turnOf(SECOND_TURN)
    expect(within(replaced).getByTestId('version-count').textContent).toBe('1/2')
    expect(within(turnOf('List the options that `retry()` accepts.')).queryByTestId('version-switch')).toBeNull()
    fireEvent.click(within(replaced).getByLabelText('Next version'))
    await waitFor(() => { expect(window.location.hash).toMatch(/^#\/sessions\/s-new-/) })
  })

  it('counts every branch as a version', async () => {
    const api = createMockApi()
    await branchOffEdit(api)
    window.location.hash = '#/sessions/s-rewind'
    await waitForTranscript(SECOND_TURN)
    fireEvent.click(inTurn(SECOND_TURN, 'msg-retry'.replace('retry', 'edit')))
    fireEvent.click(await screen.findByTestId('edit-send'))
    await waitFor(() => { expect(window.location.hash).toMatch(/^#\/sessions\/s-new-/) })
    await waitFor(() => { expect(screen.getAllByTestId('version-count').map((count) => count.textContent)).toEqual(['3/3']) })
  })
})

describe('the composer draft', () => {
  it('opens a session with the draft in the box, once, and does not overwrite what was typed', async () => {
    setDraft('s-vitest', 'draft from a rewind')
    await openApp('#/sessions/s-vitest')
    const field = await waitFor(() => {
      const found = screen.getByTestId('composer').querySelector('textarea')
      if (found === null) throw new Error('no composer')
      return found
    })
    expect(field.value).toBe('draft from a rewind')
    fireEvent.change(field, { target: { value: 'typed' } })
    window.location.hash = '#/sessions/s-jitter'
    await waitFor(() => { expect(screen.getByTestId('composer').querySelector('textarea')?.value).toBe('') })
    window.location.hash = '#/sessions/s-vitest'
    await waitFor(() => { expect(screen.getByTestId('composer').querySelector('textarea')?.value).toBe('') })
  })
})
