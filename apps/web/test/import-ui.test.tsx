import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentInfo, SessionView } from '@mishu/protocol'
import type { BranchPreviewResponse } from '@mishu/protocol'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import { ImportedMarker, IMPORTED_FILES_NOTE, importedSentence } from '../src/components/ImportedMarker.tsx'
import { NewSession } from '../src/components/NewSession.tsx'
import { RewindDialog } from '../src/components/RewindDialog.tsx'
import { Transcript } from '../src/components/Transcript.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import { formatAgo } from '../src/lib/format.ts'
import { memoryStorage, eventStream, NOW, summary } from './fixtures.ts'

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  window.location.hash = ''
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: () => undefined })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const AGO = new Date(NOW - 3 * 60 * 60 * 1000).toISOString()

describe('the imported event in the conversation state', () => {
  it('becomes an imported block after the replayed messages, with the agent, the count and the last activity', () => {
    const next = eventStream()
    const state = [
      { kind: 'user', id: 'u1', text: 'earlier question', images: [] },
      { kind: 'assistant', messageId: 'm1', text: 'earlier answer' },
      { kind: 'imported', agent: 'codex', messages: 2, lastActivity: AGO },
    ].reduce((current, body) => conversationReducer(current, { type: 'event', event: next(body) }), initialConversation)
    expect(state.blocks.map((block) => block.type)).toEqual(['user', 'assistant', 'imported'])
    expect(state.blocks[2]).toEqual({ type: 'imported', agent: 'codex', messages: 2, lastActivity: AGO })
  })

  it('leaves the last activity out when the event has none', () => {
    const state = conversationReducer(initialConversation, { type: 'event', event: eventStream()({ kind: 'imported', agent: 'pi', messages: 0 }) })
    expect(state.blocks).toEqual([{ type: 'imported', agent: 'pi', messages: 0 }])
  })
})

describe('how long ago', () => {
  it('counts in minutes, hours, days and months with the singular for one', () => {
    expect([30, 60, 120, 3600, 7200, 86400, 172800, 60 * 86400, 95 * 86400].map(formatAgo)).toEqual([
      'just now', '1 minute ago', '2 minutes ago', '1 hour ago', '2 hours ago', '1 day ago', '2 days ago', '2 months ago', '3 months ago',
    ])
  })
})

describe('the imported marker in the transcript', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }) })
  afterEach(() => { vi.useRealTimers() })

  const block = { type: 'imported', agent: 'claude', messages: 12, lastActivity: AGO } as const

  it('says where the history came from, how much of it there is and when it was last active', () => {
    render(<ImportedMarker block={block} />)
    expect(screen.getByTestId('imported-summary').textContent).toBe('Imported from Claude Code: 12 earlier turns, last active 3 hours ago.')
    expect(screen.getByTestId('imported-summary').getAttribute('title')).toBe(new Date(AGO).toLocaleString())
    expect(screen.getByTestId('imported-files-note').textContent).toBe('Files changed before this point cannot be restored. You can still rewind the conversation to any earlier message.')
    expect(IMPORTED_FILES_NOTE).toBe(screen.getByTestId('imported-files-note').textContent)
  })

  it('drops the time when it is not known and says message in the singular', () => {
    expect(importedSentence({ type: 'imported', agent: 'pi', messages: 1 }, NOW)).toBe('Imported from Pi: 1 earlier turn.')
  })

  it('is drawn by the transcript where the event sits', () => {
    const next = eventStream()
    const state = [
      { kind: 'user', id: 'u1', text: 'earlier question', images: [] },
      { kind: 'assistant', messageId: 'm1', text: 'earlier answer' },
      { kind: 'imported', agent: 'codex', messages: 2, lastActivity: AGO },
    ].reduce((current, body) => conversationReducer(current, { type: 'event', event: next(body) }), initialConversation)
    render(<Transcript onOpenSubagent={() => undefined} state={state} agent="codex" onOpenShells={() => undefined} />)
    const marker = screen.getByTestId('imported-marker')
    expect(marker.textContent).toContain('Imported from Codex: 2 earlier turns, last active 3 hours ago.')
    expect(screen.getByTestId('user-bubble').compareDocumentPosition(marker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('rewinding a message from before the import', () => {
  const why = 'This message is from before the session was imported. Mishu did not watch the files then, so only the conversation can be rewound.'

  it('shows the sentence of the server as the reason and offers the conversation only', async () => {
    const preview: BranchPreviewResponse = { context: 'replayed', files: { state: 'unavailable', why } }
    const onSubmit = vi.fn(() => Promise.resolve())
    render(<RewindDialog mode="rewind" session={SessionView.parse({ ...summary('s1', 'Imported', 'idle'), imported: { at: AGO, messages: 4 } })} userId="u1" snapshot={false} load={() => Promise.resolve(preview)} onSubmit={onSubmit} onCancel={() => undefined} />)
    await waitFor(() => { expect(screen.getByTestId('rewind-restore-reason').textContent).toBe(why) })
    expect(screen.getByTestId('rewind-restore').hasAttribute('data-disabled')).toBe(true)
    expect(screen.getByTestId('rewind-keep').getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByTestId('dialog-confirm'))
    await waitFor(() => { expect(onSubmit).toHaveBeenCalledExactlyOnceWith('keep') })
  })
})

const agent = (id: 'claude' | 'codex', installed: boolean) =>
  AgentInfo.parse({ id, command: `${id}-acp`, args: [], envDropPatterns: [], strictMode: { via: 'session-mode', modeId: 'default' }, installed })

describe('the New session entry', () => {
  const render_ = (over: Partial<Api> = {}, onOpenSession: (id: string) => void = () => undefined) => {
    const api: Api = { ...createMockApi(), listAgents: () => Promise.resolve([agent('claude', true), agent('codex', true)]), agentModel: () => Promise.resolve(null), ...over }
    render(<NewSession api={api} sessions={[]} onCreated={() => undefined} onOpenSession={onOpenSession} />)
    return api
  }

  it('has a visible Import an earlier session button that opens the dialog for the chosen agent', async () => {
    render_()
    const entry = await screen.findByRole('button', { name: 'Import an earlier session' })
    await waitFor(() => { expect(entry.hasAttribute('disabled')).toBe(false) })
    expect(screen.queryByTestId('import-dialog')).toBeNull()
    fireEvent.click(entry)
    await screen.findByTestId('import-list')
    expect(screen.getByTestId('import-agent-claude').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('import-standing-note').textContent).toContain('open in Claude Code,')
  })

  it('opens the dialog on the agent picked in the session settings', async () => {
    render_()
    fireEvent.click(await screen.findByTestId('session-settings'))
    fireEvent.click(screen.getByTestId('agent-picker'))
    fireEvent.click(screen.getByTestId('agent-option-codex'))
    fireEvent.click(screen.getByRole('button', { name: 'Import an earlier session' }))
    await screen.findByTestId('import-list')
    expect(screen.getByTestId('import-agent-codex').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('import-standing-note').textContent).toContain('open in Codex,')
  })

  it('reports the imported session to the app and closes the dialog', async () => {
    const onOpenSession = vi.fn<(id: string) => void>()
    render_({}, onOpenSession)
    const entry = await screen.findByRole('button', { name: 'Import an earlier session' })
    await waitFor(() => { expect(entry.hasAttribute('disabled')).toBe(false) })
    fireEvent.click(entry)
    await screen.findByTestId('import-list')
    fireEvent.click(screen.getByRole('button', { name: 'Import Add request tracing hooks' }))
    await waitFor(() => { expect(onOpenSession).toHaveBeenCalledTimes(1) })
    expect(onOpenSession.mock.calls[0]?.[0]).toMatch(/^s-new-/)
    expect(screen.queryByTestId('import-dialog')).toBeNull()
  })

  it('is disabled while no agent is available', async () => {
    render_({ listAgents: () => Promise.resolve([agent('claude', false)]) })
    expect((await screen.findByRole('button', { name: 'Import an earlier session' })).hasAttribute('disabled')).toBe(true)
  })
})

async function openApp(hash: string, api: Api = createMockApi()): Promise<Api> {
  window.location.hash = hash
  render(<App api={api} />)
  await screen.findAllByTestId('session-row')
  return api
}

const folderGroup = (name: string) => {
  const group = screen.getAllByTestId('folder-group').find((candidate) => candidate.querySelector('button[aria-expanded]')?.textContent.startsWith(name) === true)
  if (group === undefined) throw new Error(`no folder ${name}`)
  return group
}

describe('new sessions from the sidebar', () => {
  it('keeps an entry in the sidebar when all sessions are archived', async () => {
    const api = createMockApi()
    const archived = (await api.listSessions()).map((session) => ({ ...session, archivedAt: AGO }))
    vi.spyOn(api, 'listSessions').mockResolvedValue(archived)
    window.location.hash = '#/sessions/s-vitest'
    render(<App api={api} />)
    expect(await screen.findByTestId('session-title')).toBeTruthy()

    const sidebar = within(screen.getByRole('complementary', { name: 'Sessions' }))
    fireEvent.click(sidebar.getByRole('button', { name: 'New session' }))
    expect(await screen.findByTestId('new-session')).toBeTruthy()
  })

  it('prefills the chosen folder and creates the session there after sending', async () => {
    const api = createMockApi()
    const createSession = vi.spyOn(api, 'createSession')
    await openApp('#/sessions/s-vitest', api)

    fireEvent.click(within(folderGroup('docs-site')).getByRole('button', { name: 'New session in docs-site' }))
    expect(await screen.findByRole('button', { name: 'Folder: /Users/demo/code/docs-site' })).toBeTruthy()
    expect(createSession).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Review the docs' } })
    await waitFor(() => { expect(screen.getByTestId('start-button').hasAttribute('disabled')).toBe(false) })
    fireEvent.click(screen.getByTestId('start-button'))
    await waitFor(() => {
      expect(createSession).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/Users/demo/code/docs-site' }))
    })
  })
})

describe('the sidebar folder menu', () => {
  it('has Import sessions from this folder, reachable by right click and by the folder actions button', async () => {
    await openApp('#/sessions/s-vitest')
    const group = folderGroup('infra')
    fireEvent.contextMenu(group.querySelector('button[aria-expanded]') as Element, { clientX: 40, clientY: 40 })
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual(['Import sessions from this folder', 'Copy folder path'])
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByRole('menu')).toBeNull() })
    fireEvent.click(within(group).getByRole('button', { name: 'Folder actions for infra' }))
    expect(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Import sessions from this folder' })).toBeTruthy()
  })

  it('opens the import dialog filtered to that folder, on the agent of its newest session', async () => {
    const api = createMockApi()
    const listImportable = vi.spyOn(api, 'listImportable')
    await openApp('#/sessions/s-vitest', api)
    fireEvent.click(within(folderGroup('docs-site')).getByRole('button', { name: 'Folder actions for docs-site' }))
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Import sessions from this folder' }))
    await screen.findByTestId('import-error')
    expect(listImportable).toHaveBeenCalledWith('opencode', '/Users/demo/code/docs-site')
    expect(screen.getByTestId('import-agent-opencode').getAttribute('aria-checked')).toBe('true')
  })

  it('opens the import dialog on the folder and agent of the folder, then selects the session it imported', async () => {
    const api = createMockApi()
    await openApp('#/sessions/s-vitest', api)
    fireEvent.click(within(folderGroup('infra')).getByRole('button', { name: 'Folder actions for infra' }))
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Import sessions from this folder' }))
    await screen.findByTestId('import-list')
    expect(screen.getByLabelText<HTMLSelectElement>('Folder').value).toBe('/Users/demo/code/infra')
    expect(screen.getAllByTestId('import-row')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Import Rotate the staging keys' }))
    await waitFor(() => { expect(window.location.hash).toMatch(/^#\/sessions\/s-new-/) })
    expect(screen.queryByTestId('import-dialog')).toBeNull()
    expect(await screen.findByTestId('imported-marker')).toBeTruthy()
  })

  it('copies the folder path', async () => {
    const writes: string[] = []
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => { writes.push(text); return Promise.resolve() } } })
    await openApp('#/sessions/s-vitest')
    fireEvent.click(within(folderGroup('infra')).getByRole('button', { name: 'Folder actions for infra' }))
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Copy folder path' }))
    await waitFor(() => { expect(writes).toEqual(['/Users/demo/code/infra']) })
  })
})

describe('the New session screen in the app', () => {
  it('imports from the entry button and opens the imported session with its history and marker', async () => {
    await openApp('#/new')
    const entry = await screen.findByRole('button', { name: 'Import an earlier session' })
    await waitFor(() => { expect(entry.hasAttribute('disabled')).toBe(false) })
    fireEvent.click(entry)
    await screen.findByTestId('import-list')
    fireEvent.click(screen.getByTestId('import-agent-claude'))
    fireEvent.click(await screen.findByRole('button', { name: 'Import Add request tracing hooks' }))
    await waitFor(() => { expect(window.location.hash).toMatch(/^#\/sessions\/s-new-/) })
    expect(await screen.findByTestId('imported-marker')).toBeTruthy()
    expect(screen.queryByTestId('import-dialog')).toBeNull()
  })

  it('opens the Mishu session of a row that is already imported without importing again', async () => {
    const api = await openApp('#/new')
    const importSession = vi.spyOn(api, 'importSession')
    const entry = await screen.findByRole('button', { name: 'Import an earlier session' })
    await waitFor(() => { expect(entry.hasAttribute('disabled')).toBe(false) })
    fireEvent.click(entry)
    await screen.findByTestId('import-list')
    fireEvent.click(screen.getByTestId('import-agent-claude'))
    fireEvent.click(await screen.findByRole('button', { name: 'Open Migrate config loader to zod in Mishu' }))
    await waitFor(() => { expect(window.location.hash).toBe('#/sessions/s-zod') })
    expect(importSession).not.toHaveBeenCalled()
  })
})

describe('an imported session in the mock app', () => {
  it('replays the past conversation, ends it with the imported marker, and answers a new prompt with that history', async () => {
    const api = createMockApi()
    const imported = await api.importSession({ agent: 'claude', agentSessionId: 'claude-native-2', cwd: '/Users/demo/code/relay-sdk', title: 'Add request tracing hooks' })
    expect(imported.existing).toBe(false)
    expect(imported.session.imported?.messages).toBe(3)
    await openApp(`#/sessions/${imported.session.id}`, api)
    await waitFor(() => { expect(screen.getAllByTestId('user-bubble').map((bubble) => bubble.textContent)).toEqual([
      'Add an onRequest and onResponse hook to the client options.',
      'Document them in docs/hooks.md.',
      'Thanks. Add a test for the throwing case.',
    ]) })
    expect(screen.getByTestId('imported-summary').textContent).toMatch(/^Imported from Claude Code: 3 earlier turns, last active /)
    expect(screen.queryAllByTestId('user-time'), 'the replayed messages show no clock').toHaveLength(0)
    const field = screen.getByTestId('composer').querySelector('textarea') as HTMLTextAreaElement
    fireEvent.change(field, { target: { value: 'continue please' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => { expect(screen.getByText(/Going by the earlier conversation, which began with "Add an onRequest/)).toBeTruthy() }, { timeout: 3000 })
    expect(screen.getAllByTestId('user-time'), 'the message sent after the import keeps its time').toHaveLength(1)
  })

  it('imports a native session once: the second import returns the same session as existing', async () => {
    const api = createMockApi()
    const request = { agent: 'codex', agentSessionId: 'codex-native-2', cwd: '/Users/demo/code/infra' } as const
    const first = await api.importSession(request)
    const second = await api.importSession(request)
    expect(second).toMatchObject({ existing: true })
    expect(second.session.id).toBe(first.session.id)
    const listing = await api.listImportable('codex')
    expect(listing.sessions.find((entry) => entry.agentSessionId === 'codex-native-2')?.imported).toBe(first.session.id)
  })

  it('answers the rewind preview of a message from before the import with the sentence about unwatched files', async () => {
    const api = createMockApi()
    const imported = await api.importSession({ agent: 'claude', agentSessionId: 'claude-native-2', cwd: '/Users/demo/code/relay-sdk' })
    await openApp(`#/sessions/${imported.session.id}`, api)
    await waitFor(() => { expect(screen.getAllByTestId('msg-rewind').length).toBe(3) })
    fireEvent.click(screen.getAllByTestId('msg-rewind')[0] as Element)
    await screen.findByTestId('rewind-dialog')
    await waitFor(() => { expect(screen.getByTestId('rewind-restore-reason').textContent).toBe('This message is from before the session was imported. Mishu did not watch the files then, so only the conversation can be rewound.') })
    expect(screen.getByTestId('rewind-restore').hasAttribute('data-disabled')).toBe(true)
  })
})

describe('the clock of a replayed message', () => {
  const at = '2026-11-28T10:00:00.000Z'
  const user = (replayed: boolean) => ({ kind: 'user' as const, seq: 1, ts: at, id: 'u1', text: 'hello', images: [], ...(replayed ? { replayed: true as const } : {}) })

  it('marks a replayed user message so the transcript can leave its time out, and keeps the time of any other', () => {
    expect(conversationReducer(initialConversation, { type: 'event', event: user(true) }).blocks[0]).toMatchObject({ type: 'user', replayed: true, at })
    expect(conversationReducer(initialConversation, { type: 'event', event: user(false) }).blocks[0]).not.toHaveProperty('replayed')
  })
})
