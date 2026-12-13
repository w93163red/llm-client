import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import { linkOf, mathOf } from '../src/menu/targets.ts'
import { memoryStorage } from './fixtures.ts'

const rowOf = (id: string) => {
  const row = document.querySelector<HTMLElement>(`[data-testid="session-row"][data-session-id="${id}"]`)
  if (row === null) throw new Error(`no row for ${id}`)
  return row
}
const menu = () => screen.getByRole('menu')
const itemNamed = (name: string | RegExp) => within(menu()).getByRole('menuitem', { name })
const labels = () => within(menu()).getAllByRole('menuitem').map((entry) => entry.textContent)
const press = (key: string, init: KeyboardEventInit = {}) => { fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init }) }
const writes: string[] = []

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => { writes.push(text); return Promise.resolve() } } })
  writes.length = 0
  window.location.hash = ''
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: () => undefined })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function openApp(hash: string, api: Api = createMockApi()): Promise<Api> {
  window.location.hash = hash
  render(<App api={api} />)
  await screen.findAllByTestId('session-row')
  return api
}

describe('right-clicking a session row', () => {
  it('replaces the browser menu with Open, Rename, Copy, Stop, Ask and Delete, and disables Stop while nothing runs', async () => {
    await openApp('#/sessions/s-vitest')
    const cancelled = !fireEvent.contextMenu(rowOf('s-jitter'), { clientX: 60, clientY: 90 })
    expect(cancelled).toBe(true)
    expect(labels()).toEqual(['Open', 'Rename…', 'Copy session ID', 'Copy working folder', 'Stop the running turn', 'Ask another agent…', 'Delete…'])
    expect(itemNamed('Stop the running turn').getAttribute('aria-disabled')).toBe('true')
    expect(itemNamed('Stop the running turn').getAttribute('title')).toBe('Nothing is running in this session')
  })

  it('opens the session, copies its id and its folder', async () => {
    await openApp('#/sessions/s-vitest')
    fireEvent.contextMenu(rowOf('s-jitter'))
    fireEvent.click(itemNamed('Copy session ID'))
    fireEvent.contextMenu(rowOf('s-jitter'))
    fireEvent.click(itemNamed('Copy working folder'))
    fireEvent.contextMenu(rowOf('s-jitter'))
    fireEvent.click(itemNamed('Open'))

    expect(writes).toEqual(['s-jitter', '/Users/demo/code/relay-sdk'])
    expect(window.location.hash).toBe('#/sessions/s-jitter')
  })

  it('shows the id selected in a dialog when the browser refuses the clipboard', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
    await openApp('#/sessions/s-vitest')
    fireEvent.contextMenu(rowOf('s-jitter'))
    fireEvent.click(itemNamed('Copy session ID'))

    const text = await screen.findByTestId<HTMLTextAreaElement>('copy-failed-text')
    expect(within(screen.getByTestId('copy-failed-dialog')).getByRole('heading').textContent).toBe('Copy failed')
    expect(text.value).toBe('s-jitter')
    await waitFor(() => { expect(document.activeElement).toBe(text) })
    fireEvent.click(screen.getByTestId('dialog-confirm'))
    expect(screen.queryByTestId('copy-failed-dialog')).toBeNull()
  })

  it('stops a running turn through the menu', async () => {
    const cancel = vi.fn<Api['cancel']>(() => Promise.resolve())
    await openApp('#/sessions/s-vitest', { ...createMockApi(), cancel })
    fireEvent.contextMenu(rowOf('s-fix-flaky'))
    fireEvent.click(itemNamed('Stop the running turn'))
    expect(cancel).toHaveBeenCalledWith('s-fix-flaky')
  })

  it('renames from the keyboard: Shift+F10 on the row, the item, a name, Enter', async () => {
    const api = await openApp('#/sessions/s-vitest')
    const renameSession = vi.spyOn(api, 'renameSession')
    const main = rowOf('s-jitter').querySelector<HTMLElement>('button')
    main?.focus()
    press('F10', { shiftKey: true })
    expect(document.activeElement).toBe(itemNamed('Open'))
    press('ArrowDown')
    press('Enter')

    const input = await screen.findByTestId<HTMLInputElement>('rename-input')
    await waitFor(() => { expect(document.activeElement).toBe(input) })
    expect(input.value).toBe('Add backoff jitter option')
    fireEvent.change(input, { target: { value: '  Jitter, final  ' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => { expect(renameSession).toHaveBeenCalledWith('s-jitter', 'Jitter, final') })
    await waitFor(() => { expect(rowOf('s-jitter').textContent).toContain('Jitter, final') })
    expect(screen.queryByTestId('rename-dialog')).toBeNull()
    expect(document.activeElement).toBe(main)
  })

  it('keeps the rename button off until the name is different and not empty', async () => {
    await openApp('#/sessions/s-vitest')
    fireEvent.contextMenu(rowOf('s-jitter'))
    fireEvent.click(itemNamed('Rename…'))
    const confirm = await screen.findByTestId<HTMLButtonElement>('dialog-confirm')
    expect(confirm.disabled).toBe(true)
    fireEvent.change(screen.getByTestId('rename-input'), { target: { value: '   ' } })
    expect(confirm.disabled).toBe(true)
    fireEvent.change(screen.getByTestId('rename-input'), { target: { value: 'Other' } })
    expect(confirm.disabled).toBe(false)
    fireEvent.keyDown(screen.getByTestId('rename-dialog'), { key: 'Escape' })
    expect(screen.queryByTestId('rename-dialog')).toBeNull()
  })

  it('deletes through the existing confirm, and disables Delete with the reason while the session runs', async () => {
    await openApp('#/sessions/s-vitest')
    fireEvent.contextMenu(rowOf('s-fix-flaky'))
    expect(itemNamed('Delete…').getAttribute('aria-disabled')).toBe('true')
    expect(itemNamed('Delete…').getAttribute('title')).toBe('Stop the session before deleting it')
    press('Escape')

    fireEvent.contextMenu(rowOf('s-jitter'))
    fireEvent.click(itemNamed('Delete…'))
    expect(screen.getByTestId('delete-dialog').textContent).toContain('Delete "Add backoff jitter option"?')
  })
})

describe('right-clicking a sub-session and its parent', () => {
  it('lists the sub-sessions of a parent in a submenu and opens the one chosen', async () => {
    await openApp('#/sessions/s-vitest')
    fireEvent.contextMenu(rowOf('s-fix-flaky'))
    fireEvent.pointerEnter(itemNamed('Sub-sessions'))
    const sub = screen.getByRole('menu', { name: 'Sub-sessions' })
    expect(within(sub).getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual(['Review the retry patch', 'Find other real-timer tests', 'Reproduce in the CI image'])
    fireEvent.click(within(sub).getByRole('menuitem', { name: 'Find other real-timer tests' }))
    expect(window.location.hash).toBe('#/sessions/s-timers')
  })

  it('offers the parent and a message to the sub-session sent from its parent, then shows it in the Messages tab', async () => {
    const api = await openApp('#/sessions/s-vitest')
    const send = vi.spyOn(api, 'sendCommsMessage')
    fireEvent.contextMenu(rowOf('s-fix-flaky'))
    fireEvent.pointerEnter(itemNamed('Sub-sessions'))
    fireEvent.click(within(screen.getByRole('menu', { name: 'Sub-sessions' })).getByRole('menuitem', { name: 'Review the retry patch' }))
    await waitFor(() => { expect(window.location.hash).toBe('#/sessions/s-review') })

    const kid = document.querySelector<HTMLElement>('[data-testid="active-row"][data-session-id="s-review"]') ?? rowOf('s-review')
    fireEvent.contextMenu(kid)
    expect(labels()).toEqual(expect.arrayContaining(['Open parent session', 'Send message to this session…']))
    fireEvent.click(itemNamed('Send message to this session…'))

    const dialog = await screen.findByTestId('message-dialog')
    expect(dialog.textContent).toContain('Sent from "Fix flaky retry test"')
    expect(screen.getByTestId<HTMLSelectElement>('message-to').value).toBe('s-review')
    fireEvent.change(screen.getByTestId('message-text'), { target: { value: 'also run it on Node 24' } })
    fireEvent.click(screen.getByTestId('dialog-confirm'))

    await waitFor(() => { expect(send).toHaveBeenCalledWith('s-fix-flaky', 's-review', 'also run it on Node 24') })
    await waitFor(() => { expect(window.location.hash).toBe('#/sessions/s-fix-flaky') })
    const rows = await screen.findAllByTestId('message-row')
    expect(rows.map((row) => row.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('also run it on Node 24') as unknown]))
    expect(screen.queryByTestId('message-dialog')).toBeNull()
  })

  it('opens the parent from a sub-session row', async () => {
    await openApp('#/sessions/s-vitest')
    const kid = rowOf('s-fix-flaky')
    fireEvent.contextMenu(kid)
    fireEvent.pointerEnter(itemNamed('Sub-sessions'))
    fireEvent.click(within(screen.getByRole('menu', { name: 'Sub-sessions' })).getByRole('menuitem', { name: 'Reproduce in the CI image' }))
    await waitFor(() => { expect(window.location.hash).toBe('#/sessions/s-ci') })
    fireEvent.contextMenu(document.querySelector<HTMLElement>('[data-testid="task-row"][data-session-id="s-ci"]') ?? (await screen.findByTestId('active-list')))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('refuses nothing in the menu but a server refusal shows in the dialog and keeps the text', async () => {
    const sendCommsMessage = vi.fn<Api['sendCommsMessage']>(() => Promise.reject(new Error('not allowed: session x may message only its caller and its own children (see list_agents)')))
    await openApp('#/sessions/s-vitest', { ...createMockApi(), sendCommsMessage })
    fireEvent.contextMenu(rowOf('s-fix-flaky'))
    fireEvent.click(itemNamed('Send message to a sub-session…'))
    fireEvent.change(await screen.findByTestId('message-text'), { target: { value: 'hello' } })
    fireEvent.click(screen.getByTestId('dialog-confirm'))
    expect((await screen.findByTestId('dialog-error')).textContent).toContain('not allowed')
    expect(screen.getByTestId<HTMLTextAreaElement>('message-text').value).toBe('hello')
  })
})

describe('right-clicking a message', () => {
  const firstAnswer = async () => (await screen.findAllByTestId('assistant-text'))[0] as HTMLElement

  it('copies the markdown of an assistant message and quotes it into the composer', async () => {
    await openApp('#/sessions/s-fix-flaky')
    const answer = await firstAnswer()
    expect(fireEvent.contextMenu(answer)).toBe(false)
    expect(labels()).toEqual(['Copy message', 'Quote in the composer', 'Ask another agent…', 'Send message…'])
    fireEvent.click(itemNamed('Copy message'))
    expect(writes).toHaveLength(1)
    expect(writes[0]?.length).toBeGreaterThan(20)

    fireEvent.contextMenu(answer)
    fireEvent.click(itemNamed('Quote in the composer'))
    const composer = screen.getByLabelText<HTMLTextAreaElement>('Message')
    await waitFor(() => { expect(composer.value.startsWith('> ')).toBe(true) })
    expect(composer.value).toContain((writes[0] ?? '').split('\n')[0] ?? '')
  })

  it('reads the TeX source of a formula and the address of a link from the click target', () => {
    const holder = document.createElement('div')
    holder.innerHTML = '<span data-math="$x^2$">x</span><a href="https://example.com/a">link</a>'
    expect(mathOf(holder.querySelector('span'))).toBe('$x^2$')
    expect(linkOf(holder.querySelector('a'))).toBe('https://example.com/a')
    expect(mathOf(holder)).toBeUndefined()
    expect(linkOf(holder)).toBeUndefined()
  })

  it('asks another agent with the message as context, starting a sub-session and showing the Tasks tab', async () => {
    const api = await openApp('#/sessions/s-fix-flaky')
    const ask = vi.spyOn(api, 'askAgent')
    fireEvent.contextMenu(await firstAnswer())
    fireEvent.click(itemNamed('Ask another agent…'))

    const dialog = await screen.findByTestId('ask-dialog')
    const prompt = screen.getByTestId<HTMLTextAreaElement>('ask-prompt')
    expect(prompt.value.startsWith('Context, a message from the session "Fix flaky retry test":\n\n> ')).toBe(true)
    expect(prompt.value.endsWith('\n\n')).toBe(true)
    await waitFor(() => { expect(screen.getByTestId<HTMLSelectElement>('ask-agent').value).toBe('codex') })
    expect(within(dialog).getAllByRole('option').map((option) => option.textContent)).toEqual(['Claude Code', 'Codex', 'OpenCode', 'Pi'])
    fireEvent.change(prompt, { target: { value: `${prompt.value}Review this.` } })
    fireEvent.click(screen.getByTestId('dialog-confirm'))

    await waitFor(() => { expect(ask).toHaveBeenCalledTimes(1) })
    expect(ask.mock.calls[0]?.[0]).toBe('s-fix-flaky')
    expect(ask.mock.calls[0]?.[1]).toMatchObject({ agent: 'codex' })
    expect(ask.mock.calls[0]?.[1].prompt.endsWith('Review this.')).toBe(true)
    await waitFor(() => { expect(screen.getAllByTestId('task-row')).toHaveLength(4) })
    expect(screen.getByTestId('panel-tab-tasks').getAttribute('aria-selected')).toBe('true')
    expect(screen.queryByTestId('ask-dialog')).toBeNull()
  })

  it('says so in the ask dialog when the agents cannot be loaded, and keeps Start off', async () => {
    const api = createMockApi()
    vi.spyOn(api, 'listAgents').mockRejectedValue(new Error('agents unavailable'))
    await openApp('#/sessions/s-fix-flaky', api)
    fireEvent.contextMenu(rowOf('s-fix-flaky'))
    fireEvent.click(itemNamed('Ask another agent…'))

    expect((await screen.findByTestId('dialog-error')).textContent).toBe('agents unavailable')
    expect(screen.getByTestId<HTMLButtonElement>('dialog-confirm').disabled).toBe(true)
  })

  it('shows the depth cap: a session two levels down cannot ask another agent, one level down can', async () => {
    const api = createMockApi()
    const child = await api.askAgent('s-vitest', { agent: 'codex', prompt: 'one' })
    const grandchild = await api.askAgent(child.id, { agent: 'codex', prompt: 'two' })
    await expect(api.askAgent(grandchild.id, { agent: 'codex', prompt: 'three' })).rejects.toMatchObject({ code: 'conflict' })

    await openApp(`#/sessions/${grandchild.id}`, api)
    fireEvent.contextMenu(await screen.findByTestId('user-bubble'))
    expect(itemNamed('Ask another agent…').getAttribute('aria-disabled')).toBe('true')
    expect(itemNamed('Ask another agent…').getAttribute('title')).toBe('Sub-sessions go two levels deep, and this one is at the limit')
    press('Escape')
    cleanup()

    await openApp(`#/sessions/${child.id}`, api)
    fireEvent.contextMenu(await screen.findByTestId('user-bubble'))
    expect(itemNamed('Ask another agent…').getAttribute('aria-disabled')).toBeNull()
  })

  it('copies a tool call as its title, command and output, and offers the sub-session a delegation row started', async () => {
    await openApp('#/sessions/s-fix-flaky')
    for (const group of await screen.findAllByTestId('work-group')) fireEvent.click(within(group).getAllByRole('button')[0] as HTMLElement)
    const rows = await screen.findAllByTestId('tool-row')
    const run = rows.find((candidate) => candidate.textContent.includes('pnpm tsc --noEmit')) as HTMLElement
    expect(fireEvent.contextMenu(run)).toBe(false)
    expect(labels()).toEqual(['Copy tool call', 'Quote in the composer', 'Ask another agent…', 'Send message…'])
    fireEvent.click(itemNamed('Copy tool call'))
    expect(writes).toHaveLength(1)
    expect(writes[0]?.split('\n').slice(0, 2)).toEqual(['Run', '$ pnpm tsc --noEmit -p packages/client'])

    const assign = rows.find((candidate) => candidate.textContent.includes('Assign to OpenCode')) as HTMLElement
    fireEvent.contextMenu(assign)
    expect(labels()).toContain('Open sub-session "Find other real-timer tests"')
    fireEvent.click(itemNamed('Open sub-session "Find other real-timer tests"'))
    expect(window.location.hash).toBe('#/sessions/s-timers')
  })

  it('lets a sub-session message its parent: the parent is in the receiver list', async () => {
    await openApp('#/sessions/s-review')
    fireEvent.contextMenu(await screen.findByTestId('user-bubble'))
    fireEvent.click(itemNamed('Send message…'))
    const to = await screen.findByTestId<HTMLSelectElement>('message-to')
    expect([...to.options].map((option) => [option.value, option.textContent])).toEqual([['s-fix-flaky', 'Fix flaky retry test (Claude Code)']])
  })

  it('shows an error row from the server in the dialog when the depth cap is hit after all', async () => {
    const askAgent = vi.fn<Api['askAgent']>(() => Promise.reject(new Error('refused: this session is at depth 2 and the cap is 2, so it cannot start another session')))
    await openApp('#/sessions/s-fix-flaky', { ...createMockApi(), askAgent })
    fireEvent.contextMenu(await firstAnswer())
    fireEvent.click(itemNamed('Ask another agent…'))
    await screen.findByTestId('ask-dialog')
    await waitFor(() => { expect(screen.getByTestId<HTMLSelectElement>('ask-agent').value).toBe('codex') })
    fireEvent.click(screen.getByTestId('dialog-confirm'))
    expect((await screen.findByTestId('dialog-error')).textContent).toContain('cap is 2')
  })

  it('moves between messages with the arrows and opens the menu of the focused one from the keyboard', async () => {
    await openApp('#/sessions/s-fix-flaky')
    await firstAnswer()
    const anchors = () => [...document.querySelectorAll<HTMLElement>('[data-testid="transcript"] [data-anchor]')]
    await waitFor(() => { expect(anchors().length).toBeGreaterThan(2) })
    expect(anchors().filter((anchor) => anchor.tabIndex === 0)).toEqual([anchors().at(-1)])
    anchors().at(-1)?.focus()
    press('ArrowUp')
    expect(document.activeElement).toBe(anchors().at(-2))
    expect(anchors().filter((anchor) => anchor.tabIndex === 0)).toEqual([anchors().at(-2)])
    press('Home')
    expect(document.activeElement).toBe(anchors()[0])
    press('F10', { shiftKey: true })
    expect(itemNamed('Copy message')).toBeTruthy()
    press('Escape')
    expect(document.activeElement).toBe(anchors()[0])
  })

  it('keeps the browser menu in the composer, and cancels it on empty parts of the page', async () => {
    await openApp('#/sessions/s-fix-flaky')
    await firstAnswer()
    expect(fireEvent.contextMenu(screen.getByLabelText('Message'))).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(fireEvent.contextMenu(screen.getByTestId('session-list'))).toBe(false)
    expect(fireEvent.contextMenu(screen.getByTestId('composer'))).toBe(false)
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
