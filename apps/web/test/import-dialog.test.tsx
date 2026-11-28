import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ImportableResponse } from '@mishu/protocol'
import type { ImportableSession } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import { notSignedInSentence, tooOldSentence } from '../src/api/mock-import.ts'
import { ApiRequestError } from '../src/api/client.ts'
import type { Api } from '../src/api/client.ts'
import { ImportSessionsDialog } from '../src/components/ImportSessionsDialog.tsx'
import { memoryStorage } from './fixtures.ts'

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function open(over: Partial<Api> = {}, props: { initialAgent?: 'claude' | 'codex' | 'pi' | 'opencode'; cwd?: string } = {}) {
  const api: Api = { ...createMockApi(), ...over }
  const onOpen = vi.fn<(id: string) => void>()
  const onClose = vi.fn()
  render(<ImportSessionsDialog api={api} initialAgent={props.initialAgent ?? 'claude'} {...(props.cwd === undefined ? {} : { cwd: props.cwd })} onOpen={onOpen} onClose={onClose} />)
  return { api, onOpen, onClose }
}

const mockList = (): Api['listImportable'] => {
  const mock = createMockApi()
  return (agent, cwd) => mock.listImportable(agent, cwd)
}

const rows = () => screen.getAllByTestId('import-row')
const rowOf = (id: string) => {
  const row = rows().find((candidate) => candidate.dataset['session'] === id)
  if (row === undefined) throw new Error(`no row ${id}`)
  return row
}
const listed = async () => { await screen.findByTestId('import-list') }

const session = (over: Partial<ImportableSession>): ImportableSession => ({
  agentSessionId: 'x1',
  cwd: '/work/app',
  title: 'A session',
  updatedAt: '2026-11-10T12:00:00.000Z',
  imported: null,
  recentlyActive: false,
  ...over,
})

const stubList = (sessions: ImportableSession[], extra: Partial<ImportableResponse> = {}): Partial<Api> => ({
  listImportable: (agent) => Promise.resolve({ agent, sessions, truncated: false, ...extra }),
})

describe('the import dialog', () => {
  it('loads the list of the first agent, newest first, with the home folder shown as ~', async () => {
    open()
    await listed()
    expect(rows().map((row) => row.dataset['session'])).toEqual(['claude-native-1', 'claude-native-2', 'claude-native-3', 'claude-native-zod', 'claude-native-4', 'claude-native-gone'])
    const first = within(rowOf('claude-native-1'))
    expect(first.getByText('Why does the retry test hang on CI')).toBeTruthy()
    const folder = first.getByText('~/code/relay-sdk')
    expect(folder.getAttribute('title')).toBe('/Users/demo/code/relay-sdk')
    expect(first.getByText(/^\d+ minutes ago$/).getAttribute('title')).toMatch(/\d{1,2}:\d{2}/)
    expect(first.getByText('4 messages')).toBeTruthy()
    expect(within(rowOf('claude-native-3')).getByText('Untitled session')).toBeTruthy()
  })

  it('shows the last two path segments with the full path in a title when the home folder is not known', async () => {
    open({ listFolders: () => Promise.reject(new Error('no listing')) })
    await listed()
    const folder = within(rowOf('claude-native-1')).getByText('code/relay-sdk')
    expect(folder.getAttribute('title')).toBe('/Users/demo/code/relay-sdk')
  })

  it('names the agent in the standing note above the list and the caption that says where the sessions are read from', async () => {
    open()
    await listed()
    const note = screen.getByTestId('import-standing-note')
    expect(note.textContent).toBe('If this session is still open in Claude Code, close it there first. Both would write into the same history.')
    expect(screen.getByTestId('import-store').textContent).toBe('Read from /Users/demo/.claude/projects')
    expect(note.compareDocumentPosition(screen.getByTestId('import-list')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(screen.getByTestId('import-agent-codex'))
    await waitFor(() => { expect(screen.getByTestId('import-standing-note').textContent).toContain('open in Codex,') })
  })

  it('offers only installed agents and loads the list of the agent that is chosen', async () => {
    const listImportable = vi.fn<Api['listImportable']>(mockList())
    open({ listImportable })
    await listed()
    expect(screen.queryByTestId('import-agent-dsh')).toBeNull()
    expect(screen.getAllByRole('radio').map((radio) => radio.textContent)).toEqual(['Claude Code', 'Codex', 'OpenCode', 'Pi'])
    expect(screen.getByTestId('import-agent-claude').getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByTestId('import-agent-pi'))
    await waitFor(() => { expect(rows().map((row) => row.dataset['session'])).toEqual(['pi-native-1', 'pi-native-2']) })
    expect(listImportable).toHaveBeenLastCalledWith('pi', undefined)
    expect(screen.getByTestId('import-agent-pi').getAttribute('aria-checked')).toBe('true')
  })

  it('shows a loading line while the list is on its way', async () => {
    open({ listImportable: () => new Promise<ImportableResponse>(() => undefined) })
    expect((await screen.findByTestId('import-loading')).textContent).toBe('Loading the sessions of Claude Code')
    expect(screen.queryByTestId('import-list')).toBeNull()
  })

  it('searches the title, the folder and the id', async () => {
    open()
    await listed()
    const search = screen.getByLabelText('Search sessions')
    fireEvent.change(search, { target: { value: 'tracing' } })
    expect(rows().map((row) => row.dataset['session'])).toEqual(['claude-native-2'])
    fireEvent.change(search, { target: { value: 'infra' } })
    expect(rows().map((row) => row.dataset['session'])).toEqual(['claude-native-4'])
    fireEvent.change(search, { target: { value: 'NATIVE-3' } })
    expect(rows().map((row) => row.dataset['session'])).toEqual(['claude-native-3'])
    fireEvent.change(search, { target: { value: 'untitled' } })
    expect(rows().map((row) => row.dataset['session'])).toEqual(['claude-native-3'])
    fireEvent.change(search, { target: { value: 'nothing like this' } })
    expect(screen.getByTestId('import-empty').textContent).toBe('No session matches.')
    expect(screen.queryByTestId('import-list')).toBeNull()
  })

  it('filters by folder with a select of All folders and the folders of the loaded list', async () => {
    open()
    await listed()
    const select = screen.getByLabelText<HTMLSelectElement>('Folder')
    expect([...select.options].map((option) => option.textContent)).toEqual(['All folders', '~/code/relay-sdk', '~/code/docs-site', '~/code/infra', '~/code/notes'])
    expect(select.options[1]?.title).toBe('/Users/demo/code/relay-sdk')
    fireEvent.change(select, { target: { value: '/Users/demo/code/infra' } })
    expect(rows().map((row) => row.dataset['session'])).toEqual(['claude-native-4'])
    fireEvent.change(select, { target: { value: '' } })
    expect(rows()).toHaveLength(6)
  })

  it('starts on the folder it is opened for, asks the server for that folder only, and widens on All folders', async () => {
    const listImportable = vi.fn<Api['listImportable']>(mockList())
    open({ listImportable }, { cwd: '/Users/demo/code/relay-sdk' })
    await listed()
    expect(listImportable).toHaveBeenLastCalledWith('claude', '/Users/demo/code/relay-sdk')
    expect(screen.getByLabelText<HTMLSelectElement>('Folder').value).toBe('/Users/demo/code/relay-sdk')
    expect(rows().map((row) => row.dataset['session'])).toEqual(['claude-native-1', 'claude-native-2', 'claude-native-zod'])
    fireEvent.change(screen.getByLabelText('Folder'), { target: { value: '' } })
    await waitFor(() => { expect(rows()).toHaveLength(6) })
    expect(listImportable).toHaveBeenLastCalledWith('claude', undefined)
  })

  it('imports a row with its listed title, folder and time, then hands over the new session', async () => {
    const { api, onOpen } = open()
    const importSession = vi.spyOn(api, 'importSession')
    await listed()
    fireEvent.click(within(rowOf('claude-native-2')).getByRole('button', { name: 'Import Add request tracing hooks' }))
    await waitFor(() => { expect(onOpen).toHaveBeenCalledTimes(1) })
    expect(importSession).toHaveBeenCalledTimes(1)
    const request = importSession.mock.calls[0]?.[0]
    expect(request).toEqual({ agent: 'claude', agentSessionId: 'claude-native-2', cwd: '/Users/demo/code/relay-sdk', title: 'Add request tracing hooks', updatedAt: request?.updatedAt })
    expect(request?.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    const created = (await importSession.mock.results[0]?.value) as { session: { id: string }; existing: boolean }
    expect(created.existing).toBe(false)
    expect(onOpen).toHaveBeenCalledWith(created.session.id)
  })

  it('leaves the title out of the request for an untitled session', async () => {
    const { api } = open()
    const importSession = vi.spyOn(api, 'importSession')
    await listed()
    fireEvent.click(within(rowOf('claude-native-3')).getByRole('button', { name: 'Import Untitled session' }))
    await waitFor(() => { expect(importSession).toHaveBeenCalledTimes(1) })
    expect(importSession.mock.calls[0]?.[0]).not.toHaveProperty('title')
  })

  it('shows Open instead of Import for a session that is already in Mishu and opens it without importing', async () => {
    const { api, onOpen } = open()
    const importSession = vi.spyOn(api, 'importSession')
    await listed()
    const row = within(rowOf('claude-native-zod'))
    expect(row.queryByTestId('import-button')).toBeNull()
    fireEvent.click(row.getByRole('button', { name: 'Open Migrate config loader to zod in Mishu' }))
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('s-zod')
    expect(importSession).not.toHaveBeenCalled()
  })

  it('opens the existing session when the server says the session was already imported', async () => {
    const existing = { ...(await createMockApi().listSessions())[0] } as never
    const importSession = vi.fn<Api['importSession']>(() => Promise.resolve({ session: existing, existing: true }))
    const { onOpen } = open({ importSession })
    await listed()
    fireEvent.click(within(rowOf('claude-native-1')).getByTestId('import-button'))
    await waitFor(() => { expect(onOpen).toHaveBeenCalledTimes(1) })
  })

  it('shows the busy state on that row only and disables every other button until the import ends', async () => {
    let finish: (value: Awaited<ReturnType<Api['importSession']>>) => void = () => undefined
    const base = createMockApi()
    const importSession = vi.fn<Api['importSession']>(() => new Promise((resolve) => { finish = resolve }))
    const { onOpen } = open({ importSession })
    await listed()
    fireEvent.click(within(rowOf('claude-native-1')).getByTestId('import-button'))
    await waitFor(() => { expect(within(rowOf('claude-native-1')).getByRole('button').textContent).toBe('Importing') })
    for (const row of rows()) expect(within(row).getByRole('button').hasAttribute('disabled')).toBe(true)
    expect(within(rowOf('claude-native-2')).getByRole('button').textContent).toBe('Import')
    expect(screen.getByTestId('import-agent-codex').hasAttribute('disabled')).toBe(true)
    expect(screen.getByTestId('dialog-cancel').hasAttribute('disabled')).toBe(true)
    finish({ session: (await base.listSessions())[0] as never, existing: false })
    await waitFor(() => { expect(onOpen).toHaveBeenCalledTimes(1) })
  })

  it('shows the server sentence inside the dialog when the import fails, keeps it open and lets the user try again', async () => {
    const { api, onOpen, onClose } = open()
    await listed()
    fireEvent.click(within(rowOf('claude-native-gone')).getByTestId('import-button'))
    const alert = await screen.findByTestId('dialog-error')
    expect(alert.textContent).toBe(tooOldSentence('claude'))
    expect(alert.textContent).toBe('Claude Code no longer has that session. It may have been deleted, or it is too old for Claude Code to load.')
    expect(alert.getAttribute('role')).toBe('alert')
    expect(onOpen).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId('import-dialog')).toBeTruthy()
    expect(within(rowOf('claude-native-gone')).getByRole('button').hasAttribute('disabled')).toBe(false)
    vi.spyOn(api, 'importSession').mockResolvedValueOnce({ session: (await api.listSessions())[0] as never, existing: false })
    fireEvent.click(within(rowOf('claude-native-1')).getByTestId('import-button'))
    await waitFor(() => { expect(onOpen).toHaveBeenCalledTimes(1) })
  })

  it('shows the sentence when an agent cannot list its sessions and Retry asks again', async () => {
    const listImportable = vi.fn<Api['listImportable']>()
      .mockRejectedValueOnce(new ApiRequestError(notSignedInSentence('claude'), 409, 'agent-unavailable'))
      .mockImplementation(mockList())
    open({ listImportable })
    const error = await screen.findByTestId('import-error')
    expect(error.textContent).toBe('Claude Code is not signed in. Open Claude Code in a terminal, sign in, then try again.')
    expect(screen.queryByTestId('import-list')).toBeNull()
    fireEvent.click(screen.getByTestId('import-retry'))
    await listed()
    expect(listImportable).toHaveBeenCalledTimes(2)
    expect(screen.queryByTestId('import-error')).toBeNull()
  })

  it('shows the not signed in sentence of the agent the mock cannot list', async () => {
    open()
    await listed()
    fireEvent.click(screen.getByTestId('import-agent-opencode'))
    expect((await screen.findByTestId('import-error')).textContent).toBe(notSignedInSentence('opencode'))
    fireEvent.click(screen.getByTestId('import-agent-claude'))
    await listed()
  })

  it('warns on a session that was active in the last ten minutes and still allows the import', async () => {
    const { api } = open()
    const importSession = vi.spyOn(api, 'importSession')
    await listed()
    const row = within(rowOf('claude-native-1'))
    expect(row.getByTestId('import-active-tag').textContent).toBe('Active recently')
    expect(row.getByTestId('import-active-note').textContent).toBe('Active in the last 10 minutes. It may still be open in Claude Code.')
    expect(within(rowOf('claude-native-2')).queryByTestId('import-active-note')).toBeNull()
    expect(row.getByTestId('import-button').hasAttribute('disabled')).toBe(false)
    fireEvent.click(row.getByTestId('import-button'))
    await waitFor(() => { expect(importSession).toHaveBeenCalledTimes(1) })
  })

  it('says how many sessions are shown when the list was cut', async () => {
    open(stubList([session({})], { truncated: true }))
    await listed()
    expect(screen.getByTestId('import-truncated').textContent).toBe('Showing the 500 most recent sessions. Search or filter to find older ones.')
  })

  it('does not mention a cut list when the list is whole', async () => {
    open(stubList([session({})]))
    await listed()
    expect(screen.queryByTestId('import-truncated')).toBeNull()
  })

  it('says the agent has nothing to import when its list is empty', async () => {
    open(stubList([]))
    expect((await screen.findByTestId('import-empty')).textContent).toBe('Claude Code has no earlier sessions to import.')
  })

  it('closes with the Close button and with Escape', async () => {
    const { onClose } = open()
    await listed()
    fireEvent.click(screen.getByTestId('dialog-cancel'))
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(screen.getByTestId('import-dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('gives every control an accessible name', async () => {
    open()
    await listed()
    expect(screen.getByRole('dialog', { name: 'Import an earlier session' })).toBeTruthy()
    expect(screen.getByRole('radiogroup', { name: 'Agent' })).toBeTruthy()
    expect(screen.getByRole('searchbox', { name: 'Search sessions' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Folder' })).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Sessions of Claude Code' })).toBeTruthy()
    for (const button of within(screen.getByTestId('import-list')).getAllByRole('button')) expect(button.getAttribute('aria-label')).toMatch(/^(Import|Open) /)
  })
})
