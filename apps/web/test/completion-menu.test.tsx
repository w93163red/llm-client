import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentInfo } from '@mishu/protocol'
import type { AgentCommand } from '@mishu/protocol'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { NO_ATTACHMENTS } from '../src/attachments/prompt.ts'
import { promptOutcome } from '../src/attachments/outcome.ts'
import { Composer } from '../src/components/Composer.tsx'
import type { ComposerProps } from '../src/components/Composer.tsx'
import { NewSession } from '../src/components/NewSession.tsx'
import { forgetSendKey } from '../src/composer/sendKey.ts'
import { FILE_DEBOUNCE_MS } from '../src/composer/useFileSuggestions.ts'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { eventStream, memoryStorage, summary, typeFolder } from './fixtures.ts'

const COMMANDS: readonly AgentCommand[] = [
  { name: 'compact', description: 'Summarize the conversation' },
  { name: 'review', description: 'Review the pending changes', hint: 'a file to focus on' },
  { name: 'preview', description: 'Show a preview' },
  { name: 'help', description: 'Explain how to review a change' },
]

const nextTask = (ms = 20) => act(() => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  forgetSendKey()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const session = summary('s', 'S', 'idle', { agent: 'claude' })

function mount(props: Partial<ComposerProps> = {}, api: Api = createMockApi()) {
  const onSend = vi.fn<ComposerProps['onSend']>(() => Promise.resolve())
  const onStop = vi.fn()
  const element = (outcome?: ComposerProps['outcome']) => (
    <ApiProvider api={api}>
      <Composer session={session} usage={null} commands={COMMANDS} running={false} onSend={onSend} onStop={onStop} {...props} {...(outcome === undefined ? {} : { outcome })} />
    </ApiProvider>
  )
  const view = render(element())
  const box = screen.getByRole<HTMLTextAreaElement>('combobox', { name: 'Message' })
  return { onSend, onStop, box, rerenderWith: (outcome: ComposerProps['outcome']) => { view.rerender(element(outcome)) } }
}

function type(box: HTMLTextAreaElement, text: string, caret = text.length) {
  fireEvent.change(box, { target: { value: text } })
  box.setSelectionRange(caret, caret)
  fireEvent.select(box)
}

const key = (box: HTMLElement, name: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(box, { key: name, ...init })
const names = () => screen.queryAllByTestId('completion-option').map((option) => option.querySelector('span')?.textContent)
const activeIndex = () => screen.queryAllByTestId('completion-option').findIndex((option) => option.getAttribute('aria-selected') === 'true')

describe('the slash menu', () => {
  it('opens on a slash at the start, lists the agent commands with the hint, and is a listbox the textarea controls', () => {
    const { box } = mount()
    type(box, '/')

    const menu = screen.getByRole('listbox', { name: 'Commands' })
    expect(within(menu).getAllByRole('option')).toHaveLength(4)
    expect(names()).toEqual(['/compact', '/review', '/preview', '/help'])
    const review = screen.getAllByTestId('completion-option')[1]
    expect(review?.textContent).toBe('/reviewReview the pending changesa file to focus on')
    expect(box.getAttribute('aria-expanded')).toBe('true')
    expect(box.getAttribute('aria-controls')).toBe(menu.id)
    expect(box.getAttribute('aria-activedescendant')).toBe(within(menu).getAllByRole('option')[0]?.id)
    expect(screen.getAllByRole('option')[0]?.getAttribute('aria-selected')).toBe('true')
  })

  it('is closed on the combobox when nothing is typed, and says so', () => {
    const { box } = mount()
    expect(box.getAttribute('aria-expanded')).toBe('false')
    expect(box.getAttribute('aria-controls')).toBeNull()
    expect(screen.queryByTestId('completion-menu')).toBeNull()
  })

  it('filters as the user types: name prefix first, then name substring, then description substring', () => {
    const { box } = mount()
    type(box, '/rev')
    expect(names()).toEqual(['/review', '/preview', '/help'])
    type(box, '/zzz')
    expect(screen.queryByTestId('completion-menu')).toBeNull()
  })

  it('opens only when the message starts with the slash and the caret is still in the first word', () => {
    const { box } = mount()
    type(box, 'run /re')
    expect(screen.queryByTestId('completion-menu')).toBeNull()
    type(box, '/review now')
    expect(screen.queryByTestId('completion-menu')).toBeNull()
    type(box, '/review now', 3)
    expect(names()).toEqual(['/review', '/preview', '/help'])
  })

  it('moves with the arrow keys and wraps at both ends', () => {
    const { box } = mount()
    type(box, '/')
    expect(key(box, 'ArrowDown')).toBe(false)
    expect(activeIndex()).toBe(1)
    expect(box.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1]?.id)
    key(box, 'ArrowDown')
    key(box, 'ArrowDown')
    key(box, 'ArrowDown')
    expect(activeIndex()).toBe(0)
    key(box, 'ArrowUp')
    expect(activeIndex()).toBe(3)
  })

  it('picks on Enter without sending, writes /name and a space, and keeps the caret after it', () => {
    const { box, onSend } = mount()
    type(box, '/re')
    key(box, 'ArrowDown')
    expect(key(box, 'Enter')).toBe(false)
    expect(onSend).not.toHaveBeenCalled()
    expect(box.value).toBe('/preview ')
    expect(box.selectionStart).toBe(9)
    expect(screen.queryByTestId('completion-menu')).toBeNull()
  })

  it('opens above the session composer', () => {
    const { box } = mount()
    type(box, '/')
    expect(screen.getByTestId('completion-menu').getAttribute('data-opens')).toBe('above')
  })

  it('starts on the first row each time a menu opens again, not on the row the last one ended on', () => {
    const { box } = mount()
    type(box, '/')
    key(box, 'ArrowDown')
    expect(activeIndex()).toBe(1)
    key(box, 'Escape')
    type(box, '')
    type(box, '/')
    expect(activeIndex()).toBe(0)
  })

  it('picks on Tab', () => {
    const { box, onSend } = mount()
    type(box, '/co')
    key(box, 'Tab')
    expect(box.value).toBe('/compact ')
    expect(onSend).not.toHaveBeenCalled()
  })

  it('closes on Escape without clearing the text, stopping a running turn or reaching the window', () => {
    const { box, onStop } = mount({ running: true })
    const reached = vi.fn()
    window.addEventListener('keydown', reached)
    type(box, '/re')
    expect(screen.getByTestId('completion-menu')).toBeTruthy()
    key(box, 'Escape')
    window.removeEventListener('keydown', reached)
    expect(screen.queryByTestId('completion-menu')).toBeNull()
    expect(box.value).toBe('/re')
    expect(onStop).not.toHaveBeenCalled()
    expect(reached).not.toHaveBeenCalled()
    type(box, '/rev')
    expect(screen.queryByTestId('completion-menu')).toBeNull()
    type(box, '')
    type(box, '/')
    expect(screen.getByTestId('completion-menu')).toBeTruthy()
  })

  it('follows the mouse and picks on a click without taking the focus away from the box', () => {
    const { box } = mount()
    type(box, '/')
    const options = screen.getAllByTestId('completion-option')
    fireEvent.pointerMove(options[2] as HTMLElement)
    expect(activeIndex()).toBe(2)
    expect(fireEvent.mouseDown(options[2] as HTMLElement)).toBe(false)
    fireEvent.click(options[2] as HTMLElement)
    expect(box.value).toBe('/preview ')
  })

  it('sends on Enter as before when the agent announced no commands, and when nothing matches', () => {
    const none = mount({ commands: [] })
    type(none.box, '/review')
    expect(screen.queryByTestId('completion-menu')).toBeNull()
    key(none.box, 'Enter')
    expect(none.onSend).toHaveBeenCalledExactlyOnceWith('/review', NO_ATTACHMENTS, 'now')
    document.body.replaceChildren()

    const unmatched = mount()
    type(unmatched.box, '/zzz')
    key(unmatched.box, 'Enter')
    expect(unmatched.onSend).toHaveBeenCalledExactlyOnceWith('/zzz', NO_ATTACHMENTS, 'now')
  })

  it('lets Shift+Enter make a line while the menu is open, and does not pick', () => {
    const { box, onSend } = mount()
    type(box, '/re')
    expect(key(box, 'Enter', { shiftKey: true })).toBe(true)
    expect(box.value).toBe('/re')
    expect(onSend).not.toHaveBeenCalled()
  })

  it('does nothing for a key that belongs to the input method, and not for the Enter right after compositionend either', async () => {
    const { box, onSend } = mount()
    type(box, '/re')
    fireEvent.compositionStart(box)
    expect(key(box, 'Enter', { keyCode: 229, isComposing: true })).toBe(true)
    expect(key(box, 'ArrowDown', { keyCode: 229, isComposing: true })).toBe(true)
    expect(activeIndex()).toBe(0)
    fireEvent.compositionEnd(box, { data: '再' })
    expect(key(box, 'Enter', { keyCode: 13 })).toBe(false)
    expect(box.value).toBe('/re')
    expect(onSend).not.toHaveBeenCalled()
    await nextTask()
    key(box, 'Enter', { keyCode: 13 })
    expect(box.value).toBe('/review ')
  })
})

describe('the hint after a picked command', () => {
  it('shows the hint as ghost text while nothing else is typed, and not as part of the text', () => {
    const { box } = mount()
    type(box, '/rev')
    key(box, 'Enter')
    const ghost = screen.getByTestId('completion-ghost')
    expect(ghost.textContent).toBe('/review a file to focus on')
    expect(ghost.getAttribute('aria-hidden')).toBe('true')
    expect(box.value).toBe('/review ')
    type(box, '/review src')
    expect(screen.queryByTestId('completion-ghost')).toBeNull()
  })

  it('shows none for a command without a hint', () => {
    const { box } = mount()
    type(box, '/comp')
    key(box, 'Enter')
    expect(screen.queryByTestId('completion-ghost')).toBeNull()
  })
})

const FILES = ['src/pool.ts', 'packages/client/src/retry.ts', 'README.md']

function filesApi(listFiles: Api['listFiles'] = () => Promise.resolve({ files: FILES, truncated: false })) {
  const spy = vi.fn<Api['listFiles']>(listFiles)
  return { api: { ...createMockApi(), listFiles: spy }, spy }
}

const settle = (ms = FILE_DEBOUNCE_MS) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

describe('the at menu', () => {
  beforeEach(() => { vi.useFakeTimers() })

  it('asks the file route for the session folder and the query once typing pauses, and lists basename and folder', async () => {
    const { api, spy } = filesApi()
    const { box } = mount({}, api)
    type(box, 'look at @re')
    await settle(FILE_DEBOUNCE_MS - 20)
    expect(spy).not.toHaveBeenCalled()
    type(box, 'look at @ret')
    await settle(FILE_DEBOUNCE_MS - 20)
    expect(spy).not.toHaveBeenCalled()
    await settle(20)
    expect(spy).toHaveBeenCalledExactlyOnceWith(session.cwd, 'ret')

    const menu = screen.getByRole('listbox', { name: 'Files' })
    expect(within(menu).getAllByRole('option').map((option) => option.textContent)).toEqual(['pool.tssrc', 'retry.tspackages/client/src', 'README.md'])
    expect(box.getAttribute('aria-expanded')).toBe('true')
  })

  it('does not ask for an email address, nor for a slash word', async () => {
    const { api, spy } = filesApi()
    const { box } = mount({}, api)
    type(box, 'mail me@exa')
    await settle(FILE_DEBOUNCE_MS * 2)
    type(box, '@a b')
    await settle(FILE_DEBOUNCE_MS * 2)
    expect(spy).not.toHaveBeenCalled()
    expect(screen.queryByTestId('completion-menu')).toBeNull()
  })

  it('drops a stale answer that arrives after a newer one, and keeps the old list on screen while the next one loads', async () => {
    const pending = new Map<string, (files: string[]) => void>()
    const { api, spy } = filesApi((_cwd, query) => new Promise((resolve) => { pending.set(query, (files) => { resolve({ files, truncated: false }) }) }))
    const { box } = mount({}, api)
    type(box, '@a')
    await settle()
    await act(async () => { pending.get('a')?.(['alpha.ts']); await Promise.resolve() })
    expect(screen.getAllByTestId('completion-option').map((option) => option.textContent)).toEqual(['alpha.ts'])

    type(box, '@ab')
    await settle()
    expect(spy).toHaveBeenCalledTimes(2)
    expect(screen.getAllByTestId('completion-option').map((option) => option.textContent)).toEqual(['alpha.ts'])

    type(box, '@abc')
    await settle()
    await act(async () => { pending.get('abc')?.(['abc.ts']); await Promise.resolve() })
    await act(async () => { pending.get('ab')?.(['ab-stale.ts']); await Promise.resolve() })
    expect(screen.getAllByTestId('completion-option').map((option) => option.textContent)).toEqual(['abc.ts'])
  })

  it('picks a file on Enter, writes @path and a space, and shows a chip for it', async () => {
    const { api } = filesApi()
    const { box, onSend } = mount({}, api)
    type(box, 'see @po')
    await settle()
    key(box, 'ArrowDown')
    key(box, 'Enter')
    expect(onSend).not.toHaveBeenCalled()
    expect(box.value).toBe('see @packages/client/src/retry.ts ')
    expect(box.selectionStart).toBe(box.value.length)
    expect(screen.queryByTestId('completion-menu')).toBeNull()
    const strip = screen.getByTestId('mention-strip')
    expect(within(strip).getAllByTestId('mention-chip').map((chip) => chip.textContent)).toEqual(['packages/client/src/retry.ts'])
  })

  it('sends the recorded mentions with the text, and clears the chips', async () => {
    const { api } = filesApi()
    const { box, onSend } = mount({}, api)
    type(box, 'read @po')
    await settle()
    key(box, 'Tab')
    type(box, `${box.value}now`)
    fireEvent.click(screen.getByTestId('send-button'))
    expect(onSend).toHaveBeenCalledExactlyOnceWith('read @src/pool.ts now', { images: [], files: [], mentions: ['src/pool.ts'] }, 'now')
    expect(screen.queryByTestId('mention-strip')).toBeNull()
  })

  it('removes the token from the text with the chip, and sends no mention for it', async () => {
    const { api } = filesApi()
    const { box, onSend } = mount({}, api)
    type(box, 'read @po')
    await settle()
    key(box, 'Enter')
    type(box, `${box.value}please`)
    fireEvent.click(screen.getByLabelText('Remove mention of src/pool.ts'))
    expect(box.value).toBe('read please')
    expect(screen.queryByTestId('mention-strip')).toBeNull()
    fireEvent.click(screen.getByTestId('send-button'))
    expect(onSend).toHaveBeenCalledExactlyOnceWith('read please', NO_ATTACHMENTS, 'now')
  })

  it('drops a mention whose token the user edited away, and its chip with it', async () => {
    const { api } = filesApi()
    const { box, onSend } = mount({}, api)
    type(box, '@po')
    await settle()
    key(box, 'Enter')
    expect(screen.getByTestId('mention-strip')).toBeTruthy()
    type(box, '@src/pool.t')
    expect(screen.queryByTestId('mention-strip')).toBeNull()
    fireEvent.click(screen.getByTestId('send-button'))
    expect(onSend).toHaveBeenCalledExactlyOnceWith('@src/pool.t', NO_ATTACHMENTS, 'now')
  })

  it('puts the mentions back, with the text, when the server refuses the prompt', async () => {
    const { api } = filesApi()
    const { box } = mount({ onSend: () => Promise.reject(new Error('down')) }, api)
    type(box, 'read @po')
    await settle()
    key(box, 'Enter')
    fireEvent.click(screen.getByTestId('send-button'))
    await settle(0)
    expect(box.value).toBe('read @src/pool.ts')
    expect(within(screen.getByTestId('mention-strip')).getAllByTestId('mention-chip')).toHaveLength(1)
  })

  it('puts the mentions back, with the text, when the turn is rejected before any output', async () => {
    const { api } = filesApi()
    const mounted = mount({}, api)
    type(mounted.box, 'read @po')
    await settle()
    key(mounted.box, 'Enter')
    fireEvent.click(screen.getByTestId('send-button'))
    expect(screen.queryByTestId('mention-strip')).toBeNull()

    const next = eventStream()
    const state = [
      { kind: 'user', id: 'u1', text: 'read @src/pool.ts', images: [], mentions: ['src/pool.ts'] },
      { kind: 'status', status: { state: 'running' } },
      { kind: 'error', message: 'cannot read that file', source: 'prompt' },
      { kind: 'status', status: { state: 'idle', stopReason: 'failed' } },
    ].reduce((all, body) => conversationReducer(all, { type: 'event', event: next(body) }), initialConversation)
    mounted.rerenderWith(promptOutcome(state))

    await settle(0)
    expect(mounted.box.value).toBe('read @src/pool.ts')
    expect(within(screen.getByTestId('mention-strip')).getAllByTestId('mention-chip')).toHaveLength(1)
  })

  it('shows nothing for an empty list, and one muted row when a non-empty query matches nothing, that Enter does not take', async () => {
    const { api } = filesApi(() => Promise.resolve({ files: [], truncated: false }))
    const { box, onSend } = mount({}, api)
    type(box, '@')
    await settle()
    expect(screen.queryByTestId('completion-menu')).toBeNull()
    expect(screen.queryByTestId('completion-note')).toBeNull()

    type(box, '@zzz')
    expect(screen.queryByTestId('completion-note')).toBeNull()
    await settle()
    expect(screen.getByTestId('completion-note').textContent).toBe('No matching files')
    expect(box.getAttribute('aria-expanded')).toBe('false')
    key(box, 'Enter')
    expect(onSend).toHaveBeenCalledExactlyOnceWith('@zzz', NO_ATTACHMENTS, 'now')
  })

  it('closes on Escape and asks for nothing more while it stays closed', async () => {
    const { api, spy } = filesApi()
    const { box } = mount({}, api)
    type(box, '@po')
    await settle()
    key(box, 'Escape')
    expect(screen.queryByTestId('completion-menu')).toBeNull()
    type(box, '@pool')
    await settle(FILE_DEBOUNCE_MS * 2)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('completion-menu')).toBeNull()
  })

  it('closes when the box loses focus', async () => {
    const { api } = filesApi()
    const { box } = mount({}, api)
    type(box, '@po')
    await settle()
    expect(screen.getByTestId('completion-menu')).toBeTruthy()
    fireEvent.blur(box)
    expect(screen.queryByTestId('completion-menu')).toBeNull()
  })
})

describe('the menus on the welcome screen', () => {
  const agent = (id: 'claude' | 'codex') => AgentInfo.parse({ id, command: id, args: [], envDropPatterns: [], strictMode: { via: 'agent-config' }, installed: true })

  function welcome(over: Partial<Api> = {}) {
    const created = summary('s9', 'New session', 'idle')
    const prompt = vi.fn<Api['prompt']>(() => Promise.resolve())
    const agentCommands = vi.fn<Api['agentCommands']>((id) => Promise.resolve(id === 'claude' ? [{ name: 'compact', description: 'Claude only' }] : [{ name: 'fix', description: 'Codex only' }]))
    const api: Api = { ...createMockApi(), listAgents: () => Promise.resolve([agent('claude'), agent('codex')]), createSession: () => Promise.resolve(created), prompt, agentCommands, ...over }
    const onCreated = vi.fn()
    render(
      <ApiProvider api={api}>
        <NewSession api={api} sessions={[]} onCreated={onCreated} onOpenSession={() => undefined} />
      </ApiProvider>,
    )
    return { prompt, agentCommands, onCreated, api }
  }

  it('uses Codex skill announcements in the session composer and keeps slash commands separate', () => {
    const { box, onSend } = mount({
      session: summary('s', 'S', 'idle', { agent: 'codex' }),
      commands: [...COMMANDS, { name: '$pstack:poteto-mode', description: 'A skill' }],
    })
    type(box, '/')
    expect(names()).toEqual(['/compact', '/review', '/preview', '/help'])
    type(box, 'use $poteto')
    expect(names()).toEqual(['$pstack:poteto-mode'])
    key(box, 'Enter')
    expect(onSend).not.toHaveBeenCalled()
    expect(box.value).toBe('use $pstack:poteto-mode ')
  })

  it('lists the commands of the chosen agent, and the commands of the other agent after it is picked', async () => {
    const { agentCommands } = welcome()
    await screen.findByText('Claude Code')
    const box = screen.getByRole<HTMLTextAreaElement>('combobox', { name: 'Message' })
    await waitFor(() => { expect(agentCommands).toHaveBeenCalledWith('claude') })
    type(box, '/')
    await waitFor(() => { expect(names()).toEqual(['/compact']) })
    expect(screen.getByTestId('completion-menu').getAttribute('data-opens')).toBe('above')

    fireEvent.click(screen.getByTestId('session-settings'))
    fireEvent.click(screen.getByTestId('agent-picker'))
    fireEvent.click(screen.getByTestId('agent-option-codex'))
    await waitFor(() => { expect(agentCommands).toHaveBeenCalledWith('codex') })
    type(box, '/')
    await waitFor(() => { expect(names()).toEqual(['/fix']) })
  })

  it('offers Codex skills before a session exists and sends the chosen skill in the first message', async () => {
    const codexSkills = vi.fn<Api['codexSkills']>((cwd) => Promise.resolve([
      { name: cwd === undefined ? 'global-skill' : 'pstack:poteto-mode', description: 'A skill' },
    ]))
    const { prompt, onCreated } = welcome({ codexSkills })
    await screen.findByText('Claude Code')
    const box = screen.getByRole<HTMLTextAreaElement>('combobox', { name: 'Message' })
    type(box, '$')
    expect(codexSkills).not.toHaveBeenCalled()
    expect(names()).toEqual([])

    fireEvent.click(screen.getByTestId('session-settings'))
    fireEvent.click(screen.getByTestId('agent-picker'))
    fireEvent.click(screen.getByTestId('agent-option-codex'))
    fireEvent.focus(box)
    await waitFor(() => { expect(names()).toEqual(['$global-skill']) })

    typeFolder('/work/app')
    type(box, 'please $pot')
    await screen.findByRole('option', { name: /\$pstack:poteto-mode/ })
    key(box, 'Tab')
    expect(box.value).toBe('please $pstack:poteto-mode ')
    expect(codexSkills.mock.calls).toEqual([[undefined], ['/work/app']])
    fireEvent.click(screen.getByTestId('start-button'))
    await waitFor(() => { expect(onCreated).toHaveBeenCalledOnce() })
    expect(prompt).toHaveBeenCalledExactlyOnceWith('s9', 'please $pstack:poteto-mode', NO_ATTACHMENTS)
  })

  it('has no at menu until a folder is chosen, then asks about that folder, and sends the mention with the first prompt', async () => {
    const listFiles = vi.fn<Api['listFiles']>(() => Promise.resolve({ files: ['src/pool.ts'], truncated: false }))
    const { prompt, onCreated } = welcome({ listFiles })
    await screen.findByText('Claude Code')
    const box = screen.getByRole<HTMLTextAreaElement>('combobox', { name: 'Message' })
    vi.useFakeTimers()

    type(box, '@po')
    await settle(FILE_DEBOUNCE_MS * 2)
    expect(listFiles).not.toHaveBeenCalled()
    expect(screen.queryByTestId('completion-menu')).toBeNull()

    typeFolder('/work/app')
    type(box, '@po')
    await settle()
    expect(listFiles).toHaveBeenCalledExactlyOnceWith('/work/app', 'po')
    key(box, 'Enter')
    expect(box.value).toBe('@src/pool.ts ')
    vi.useRealTimers()
    fireEvent.click(screen.getByTestId('start-button'))
    await waitFor(() => { expect(onCreated).toHaveBeenCalledOnce() })
    expect(prompt).toHaveBeenCalledExactlyOnceWith('s9', '@src/pool.ts', { images: [], files: [], mentions: ['src/pool.ts'] })
  })
})
