import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentInfo } from '@mishu/protocol'
import type { FolderListing } from '@mishu/protocol'
import { ApiRequestError, createHttpApi } from '../src/api/client.ts'
import type { Api, NativeFolderChoice } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { FolderBrowser } from '../src/components/FolderBrowser.tsx'
import { NewSession } from '../src/components/NewSession.tsx'
import { recentFolders } from '../src/sessions/newSession.ts'
import { summary } from './fixtures.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

const claude = AgentInfo.parse({ id: 'claude', command: 'claude-acp', args: [], envDropPatterns: [], strictMode: { via: 'session-mode', modeId: 'default' }, installed: true })

const listing = (path: string, folders: string[], over: Partial<FolderListing> = {}): FolderListing => ({
  path,
  parent: path === '/' ? null : path.slice(0, path.lastIndexOf('/')) || '/',
  home: '/Users/demo',
  folders,
  truncated: false,
  ...over,
})

function stubApi(over: Partial<Api> = {}): Api {
  return { ...createMockApi(), listAgents: () => Promise.resolve([claude]), ...over }
}

const chosen = (path: string): NativeFolderChoice => ({ kind: 'chosen', path })
const trigger = () => screen.getByTestId('folder-trigger')
const folderOf = () => trigger().getAttribute('aria-label')
const names = () => screen.queryAllByTestId('folder-entry').map((entry) => entry.textContent)
const openPopover = () => {
  if (screen.queryByTestId('folder-popover') === null) fireEvent.click(trigger())
  return screen.getByTestId('folder-popover')
}
const folderInput = () => within(openPopover()).getByLabelText<HTMLInputElement>('Folder path')
const showNewSession = (over: Partial<Api> = {}, sessions: ComponentProps<typeof NewSession>['sessions'] = []) => render(<NewSession api={stubApi(over)} sessions={sessions} onCreated={() => undefined} onOpenSession={() => undefined} />)

describe('recentFolders', () => {
  it('lists each folder once, most recently used first, at most five', () => {
    const at = (id: string, cwd: string, updatedAgo: number) => ({ ...summary(id, id, 'idle', { updatedAgo }), cwd })
    const sessions = [at('a', '/w/a', 900), at('b', '/w/b', 10), at('c', '/w/a', 5), at('d', '/w/d', 50), at('e', '/w/e', 60), at('f', '/w/f', 70), at('g', '/w/g', 80)]
    expect(recentFolders(sessions)).toEqual(['/w/a', '/w/b', '/w/d', '/w/e', '/w/f'])
  })
})

describe('the folder selector of the new session composer', () => {
  it('sits in the composer bar between the attach button and the settings control, and says Choose folder when there is none', async () => {
    showNewSession()
    await screen.findByText('Claude Code')
    const bar = screen.getByTestId('start-button').parentElement as HTMLElement
    const order = [...bar.querySelectorAll('button')].map((button) => button.getAttribute('data-testid'))
    expect(order).toEqual(['attach-button', 'folder-trigger', 'session-settings', 'start-button'])
    expect(trigger().textContent).toBe('Choose folder')
    expect(folderOf()).toBe('Choose folder')
    expect(screen.queryByTestId('folder-popover')).toBeNull()
  })

  it('shows the folder name on the selector, the full path as its label and title, and the path in a labelled input', async () => {
    const at = (id: string, cwd: string, updatedAgo: number) => ({ ...summary(id, id, 'idle', { updatedAgo }), cwd })
    showNewSession({}, [at('a', '/Users/demo/code/llm-client', 30)])
    await screen.findByText('Claude Code')
    expect(trigger().textContent).toBe('llm-client')
    expect(folderOf()).toBe('Folder: /Users/demo/code/llm-client')
    expect(trigger().getAttribute('title')).toBe('/Users/demo/code/llm-client')
    expect(folderInput().value).toBe('/Users/demo/code/llm-client')
    expect(folderInput().placeholder).toBe('/absolute/path/to/your/project')
  })

  it('puts the folder the native chooser returns on the selector, and passes the typed folder as the start', async () => {
    const pickFolder = vi.fn<Api['pickFolder']>(() => Promise.resolve(chosen('/Users/demo/code/relay')))
    showNewSession({ pickFolder })
    await screen.findByText('Claude Code')

    fireEvent.change(folderInput(), { target: { value: '/work/app' } })
    fireEvent.click(within(openPopover()).getByTestId('folder-browse'))

    await waitFor(() => { expect(folderOf()).toBe('Folder: /Users/demo/code/relay') })
    expect(pickFolder).toHaveBeenCalledExactlyOnceWith('/work/app')
    expect(screen.queryByTestId('folder-browser')).toBeNull()
    expect(screen.queryByTestId('folder-popover')).toBeNull()
  })

  it('leaves the folder as it was when the native chooser is cancelled', async () => {
    const pickFolder = vi.fn<Api['pickFolder']>(() => Promise.resolve({ kind: 'cancelled' }))
    showNewSession({ pickFolder })
    await screen.findByText('Claude Code')

    fireEvent.change(folderInput(), { target: { value: '/work/app' } })
    fireEvent.click(within(openPopover()).getByTestId('folder-browse'))

    await waitFor(() => { expect(pickFolder).toHaveBeenCalledOnce() })
    expect(folderOf()).toBe('Folder: /work/app')
    expect(folderInput().value).toBe('/work/app')
    expect(screen.queryByTestId('folder-browser')).toBeNull()
  })

  it('opens the in-page browser at the home folder when there is no native chooser, and choosing there sets the folder', async () => {
    const listFolders = vi.fn<Api['listFolders']>((path) => Promise.resolve(path === undefined ? listing('/Users/demo', ['code', 'Documents']) : listing(path, ['relay'])))
    showNewSession({ listFolders })
    await screen.findByText('Claude Code')

    fireEvent.click(within(openPopover()).getByTestId('folder-browse'))
    await screen.findByTestId('folder-browser')
    await waitFor(() => { expect(names()).toEqual(['code', 'Documents']) })
    expect(listFolders).toHaveBeenLastCalledWith(undefined, false)

    fireEvent.click(screen.getAllByTestId('folder-entry')[0] as HTMLElement)
    await waitFor(() => { expect(screen.getByTestId('folder-path').textContent).toBe('/Users/demo/code') })
    fireEvent.click(screen.getByTestId('folder-choose'))

    expect(folderOf()).toBe('Folder: /Users/demo/code')
    expect(screen.queryByTestId('folder-browser')).toBeNull()
  })

  it('leaves the folder as it was when the in-page browser is cancelled, by the button and by Escape, and returns focus to the selector', async () => {
    showNewSession()
    await screen.findByText('Claude Code')
    fireEvent.change(folderInput(), { target: { value: '/work/app' } })

    fireEvent.click(within(openPopover()).getByTestId('folder-browse'))
    await screen.findByTestId('folder-browser')
    fireEvent.click(screen.getByTestId('folder-cancel'))
    expect(screen.queryByTestId('folder-browser')).toBeNull()
    expect(folderOf()).toBe('Folder: /work/app')
    expect(document.activeElement).toBe(trigger())

    fireEvent.click(within(openPopover()).getByTestId('folder-browse'))
    fireEvent.keyDown(await screen.findByTestId('folder-browser'), { key: 'Escape' })
    expect(screen.queryByTestId('folder-browser')).toBeNull()
    expect(folderOf()).toBe('Folder: /work/app')
  })

  it('lists the folders of the existing sessions under Recent, newest first, with the full path and a check on the current one, and picking one closes the popover', async () => {
    const at = (id: string, cwd: string, updatedAgo: number) => ({ ...summary(id, id, 'idle', { updatedAgo }), cwd })
    const sessions = [at('a', '/work/api', 400), at('b', '/work/web', 30), at('c', '/other/web', 90)]
    showNewSession({}, sessions)
    await screen.findByText('Claude Code')

    expect(trigger().textContent).toBe('work/web')
    const popover = openPopover()
    expect(within(popover).getByText('Recent')).toBeTruthy()
    const rows = () => within(screen.getByTestId('recent-folders')).getAllByTestId('recent-folder')
    expect(rows().map((row) => [within(row).getByTestId('recent-folder-name').textContent, within(row).getByTestId('recent-folder-path').textContent, row.getAttribute('aria-checked')])).toEqual([
      ['work/web', '/work/web', 'true'],
      ['other/web', '/other/web', 'false'],
      ['api', '/work/api', 'false'],
    ])
    expect(rows()[0]?.querySelector('svg')).not.toBeNull()
    expect(rows()[1]?.querySelector('svg')).toBeNull()

    fireEvent.click(within(screen.getByTestId('recent-folders')).getByText('api'))
    expect(folderOf()).toBe('Folder: /work/api')
    expect(screen.queryByTestId('folder-popover')).toBeNull()
    openPopover()
    expect(rows().map((row) => row.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true'])
  })

  it('has no Recent section when there are no sessions', async () => {
    showNewSession()
    await screen.findByText('Claude Code')
    expect(within(openPopover()).queryByText('Recent')).toBeNull()
    expect(screen.queryByTestId('recent-folders')).toBeNull()
  })

  it('still lets the user type a path by hand, and Enter closes the popover', async () => {
    showNewSession()
    await screen.findByText('Claude Code')
    fireEvent.change(folderInput(), { target: { value: '/typed/by/hand' } })
    expect(folderInput().value).toBe('/typed/by/hand')
    expect(folderOf()).toBe('Folder: /typed/by/hand')
    fireEvent.keyDown(folderInput(), { key: 'Enter' })
    expect(screen.queryByTestId('folder-popover')).toBeNull()
  })

  it('shows a path that is not absolute in the error color with the reason as its title', async () => {
    showNewSession()
    await screen.findByText('Claude Code')
    fireEvent.change(folderInput(), { target: { value: 'relative/dir' } })
    expect(trigger().querySelector('[data-testid="folder-name"][data-problem]')).not.toBeNull()
    expect(trigger().getAttribute('title')).toBe('relative/dir\nThe folder must be an absolute path, starting with /.')
    fireEvent.change(folderInput(), { target: { value: '/abs' } })
    expect(trigger().querySelector('[data-testid="folder-name"][data-problem]')).toBeNull()
  })
})

describe('the in-page folder browser', () => {
  const tree: Record<string, FolderListing> = {
    '/Users/demo': listing('/Users/demo', ['code']),
    '/Users/demo/code': listing('/Users/demo/code', []),
    '/Users': listing('/Users', ['demo', 'Shared']),
  }
  const listFolders = vi.fn<Api['listFolders']>((path = '/Users/demo', hidden = false) => {
    const found = tree[path]
    if (found === undefined) return Promise.reject(new ApiRequestError(`${path} is not a folder`, 404, 'not-found'))
    return Promise.resolve(hidden ? { ...found, folders: ['.cache', ...found.folders] } : found)
  })

  const show = () => render(<FolderBrowser api={stubApi({ listFolders })} onChoose={vi.fn()} onCancel={vi.fn()} />)

  it('goes up, goes home, and has no way up from the root of the disk', async () => {
    listFolders.mockClear()
    tree['/'] = listing('/', ['Users'])
    show()
    await waitFor(() => { expect(screen.getByTestId('folder-path').textContent).toBe('/Users/demo') })

    fireEvent.click(screen.getByTestId('folder-up'))
    await waitFor(() => { expect(screen.getByTestId('folder-path').textContent).toBe('/Users') })
    expect(names()).toEqual(['demo', 'Shared'])

    fireEvent.click(screen.getByTestId('folder-home'))
    await waitFor(() => { expect(screen.getByTestId('folder-path').textContent).toBe('/Users/demo') })

    fireEvent.click(screen.getByTestId('folder-up'))
    await waitFor(() => { expect(screen.getByTestId('folder-path').textContent).toBe('/Users') })
    fireEvent.click(screen.getByTestId('folder-up'))
    await waitFor(() => { expect(screen.getByTestId('folder-path').textContent).toBe('/') })
    expect(screen.getByTestId<HTMLButtonElement>('folder-up').disabled).toBe(true)
  })

  it('hides hidden folders until asked and keeps the current folder when it reloads', async () => {
    listFolders.mockClear()
    show()
    await waitFor(() => { expect(names()).toEqual(['code']) })
    fireEvent.click(screen.getAllByTestId('folder-entry')[0] as HTMLElement)
    await waitFor(() => { expect(screen.getByTestId('folder-path').textContent).toBe('/Users/demo/code') })

    fireEvent.click(screen.getByTestId('folder-hidden'))
    await waitFor(() => { expect(names()).toEqual(['.cache']) })
    expect(listFolders).toHaveBeenLastCalledWith('/Users/demo/code', true)
  })

  it('says a folder could not be listed and keeps the last good listing', async () => {
    tree['/Users/demo'] = listing('/Users/demo', ['gone'])
    show()
    await waitFor(() => { expect(names()).toEqual(['gone']) })
    fireEvent.click(screen.getAllByTestId('folder-entry')[0] as HTMLElement)

    expect((await screen.findByRole('alert')).textContent).toBe('/Users/demo/gone is not a folder')
    expect(screen.getByTestId('folder-path').textContent).toBe('/Users/demo')
    expect(screen.getByTestId<HTMLButtonElement>('folder-choose').disabled).toBe(false)
    tree['/Users/demo'] = listing('/Users/demo', ['code'])
  })

  it('is a modal dialog named Choose a folder, with focus guards at both ends that keep Tab inside (the real Tab key is in the folder-picker scenario)', async () => {
    show()
    await waitFor(() => { expect(names()).toEqual(['code']) })
    const dialog = screen.getByRole('dialog', { name: 'Choose a folder' })
    expect(dialog).toBe(screen.getByTestId('folder-browser'))
    expect(document.querySelectorAll('[data-base-ui-focus-guard]')).toHaveLength(2)
    expect(document.body.style.overflow).toBe('hidden')
  })

  it('chooses the folder it is showing', async () => {
    const onChoose = vi.fn()
    render(<FolderBrowser api={stubApi({ listFolders })} onChoose={onChoose} onCancel={vi.fn()} />)
    await waitFor(() => { expect(screen.getByTestId('folder-path').textContent).toBe('/Users/demo') })
    fireEvent.click(screen.getByTestId('folder-choose'))
    expect(onChoose).toHaveBeenCalledExactlyOnceWith('/Users/demo')
  })
})

describe('the http client for folders', () => {
  const stubFetch = (response: () => Response) => {
    const stub = vi.fn<typeof fetch>(() => Promise.resolve(response()))
    vi.stubGlobal('fetch', stub)
    return stub
  }

  it('lists a folder with the path and the hidden flag in the query', async () => {
    const stub = stubFetch(() => new Response(JSON.stringify(listing('/a b', ['c'])), { status: 200 }))
    expect(await createHttpApi().listFolders('/a b', true)).toEqual(listing('/a b', ['c']))
    await createHttpApi().listFolders()
    expect(stub.mock.calls.map((call) => call[0])).toEqual(['/api/folders?path=%2Fa+b&hidden=1', '/api/folders?'])
  })

  it('asks the shell for its native chooser and maps the three answers', async () => {
    const stub = stubFetch(() => new Response('{"path":"/Users/demo/x"}', { status: 200 }))
    expect(await createHttpApi().pickFolder('/Users/demo')).toEqual({ kind: 'chosen', path: '/Users/demo/x' })
    expect(stub).toHaveBeenCalledExactlyOnceWith('/__mishu/pick-folder', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"start":"/Users/demo"}' })

    stubFetch(() => new Response('{"path":null}', { status: 200 }))
    expect(await createHttpApi().pickFolder()).toEqual({ kind: 'cancelled' })
  })

  it('treats a missing route, a refusal, a page and a network failure as no native chooser', async () => {
    for (const response of [new Response('Not found', { status: 404 }), new Response('{"error":"x"}', { status: 501 }), new Response('<!doctype html>', { status: 200 })]) {
      stubFetch(() => response)
      expect(await createHttpApi().pickFolder()).toEqual({ kind: 'unavailable' })
    }
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(() => Promise.reject(new TypeError('Failed to fetch'))))
    expect(await createHttpApi().pickFolder()).toEqual({ kind: 'unavailable' })
  })
})
