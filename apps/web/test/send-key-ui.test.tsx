import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentInfo } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import type { Api } from '../src/api/client.ts'
import { Composer } from '../src/components/Composer.tsx'
import type { ComposerProps } from '../src/components/Composer.tsx'
import { NewSession } from '../src/components/NewSession.tsx'
import { SettingsDialog } from '../src/components/settings/SettingsDialog.tsx'
import { NO_ATTACHMENTS } from '../src/attachments/prompt.ts'
import { forgetSendKey, setSendKey } from '../src/composer/sendKey.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { memoryStorage, summary } from './fixtures.ts'

const nextTask = (ms = 20) => act(() => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  forgetSendKey()
})

afterEach(() => { vi.unstubAllGlobals() })

function composer(over: Partial<ComposerProps> = {}) {
  const onSend = vi.fn<ComposerProps['onSend']>(() => Promise.resolve())
  render(
    <ApiProvider api={createMockApi()}>
      <Composer session={summary('s', 'S', 'idle')} usage={null} running={false} onSend={onSend} onStop={() => undefined} {...over} />
    </ApiProvider>,
  )
  const box = screen.getByRole<HTMLTextAreaElement>('combobox', { name: 'Message' })
  fireEvent.change(box, { target: { value: '你好' } })
  return { onSend, box }
}

const enter = (box: HTMLElement, init: KeyboardEventInit = {}): boolean => fireEvent.keyDown(box, { key: 'Enter', keyCode: 13, ...init })

describe('the composer in Enter mode', () => {
  it('sends on Enter, keeps Shift+Enter as a new line and says so in the button title', () => {
    const { onSend, box } = composer()
    expect(screen.getByTestId('send-button').getAttribute('title')).toBe('Send (Enter)')
    expect(box.placeholder).toBe('Ask anything…')
    expect(enter(box, { shiftKey: true })).toBe(true)
    expect(onSend).not.toHaveBeenCalled()
    expect(enter(box)).toBe(false)
    expect(onSend).toHaveBeenCalledExactlyOnceWith('你好', NO_ATTACHMENTS)
  })

  it('does not send or break a line for the Enter that confirms a Chinese candidate in Chrome order', () => {
    const { onSend, box } = composer()
    fireEvent.compositionStart(box)
    expect(enter(box, { keyCode: 229, isComposing: true })).toBe(true)
    fireEvent.compositionEnd(box, { data: '你好' })
    expect(onSend).not.toHaveBeenCalled()
  })

  it('does not send and cancels the line break for the Enter WebKit delivers after compositionend, then sends on the next Enter', async () => {
    const { onSend, box } = composer()
    fireEvent.compositionStart(box)
    fireEvent.compositionEnd(box, { data: '你好' })
    expect(enter(box)).toBe(false)
    expect(onSend).not.toHaveBeenCalled()
    await nextTask()
    expect(enter(box)).toBe(false)
    expect(onSend).toHaveBeenCalledExactlyOnceWith('你好', NO_ATTACHMENTS)
  })

  it('leaves Enter alone while a composition is open and the event itself does not say so', () => {
    const { onSend, box } = composer()
    fireEvent.compositionStart(box)
    expect(enter(box)).toBe(true)
    expect(onSend).not.toHaveBeenCalled()
  })

  it('leaves a key with keyCode 229 alone when nothing else says it is composing', () => {
    const { onSend, box } = composer()
    expect(enter(box, { keyCode: 229 })).toBe(true)
    expect(onSend).not.toHaveBeenCalled()
  })

  it('forgets a composition that lost focus before it ended, so the next Enter sends', () => {
    const { onSend, box } = composer()
    fireEvent.compositionStart(box)
    fireEvent.blur(box)
    expect(enter(box)).toBe(false)
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it('does nothing for Enter on an empty box while a turn runs, and puts no line break in it', () => {
    const { onSend, box } = composer({ running: true })
    fireEvent.change(box, { target: { value: '' } })
    expect(enter(box)).toBe(false)
    expect(onSend).not.toHaveBeenCalled()
  })
})

describe('the composer in ⌘Enter mode', () => {
  beforeEach(() => { setSendKey('modifier') })

  it('lets Enter make a new line, sends on ⌘Enter and Ctrl+Enter, and says so in the button title', () => {
    const { onSend, box } = composer()
    expect(screen.getByTestId('send-button').getAttribute('title')).toMatch(/^Send \((⌘Enter|Ctrl\+Enter)\)$/)
    expect(box.placeholder).toMatch(/^Ask anything… \((⌘Enter|Ctrl\+Enter) to send\)$/)
    expect(enter(box)).toBe(true)
    expect(onSend).not.toHaveBeenCalled()
    expect(enter(box, { metaKey: true })).toBe(false)
    expect(onSend).toHaveBeenCalledTimes(1)
    box.focus()
    fireEvent.change(box, { target: { value: 'again' } })
    expect(enter(box, { ctrlKey: true })).toBe(false)
    expect(onSend).toHaveBeenLastCalledWith('again', NO_ATTACHMENTS)
  })

  it('cancels the new line of the Enter that WebKit delivers after compositionend, and then lets Enter make a line again', async () => {
    const { onSend, box } = composer()
    fireEvent.compositionStart(box)
    fireEvent.compositionEnd(box, { data: '你好' })
    expect(enter(box)).toBe(false)
    await nextTask()
    expect(enter(box)).toBe(true)
    expect(onSend).not.toHaveBeenCalled()
  })

  it('does not send for ⌘Enter pressed while a candidate is open', () => {
    const { onSend, box } = composer()
    fireEvent.compositionStart(box)
    expect(enter(box, { metaKey: true, isComposing: true, keyCode: 229 })).toBe(true)
    expect(onSend).not.toHaveBeenCalled()
  })
})

describe('the new-session composer', () => {
  const agent = AgentInfo.parse({ id: 'claude', command: 'claude-acp', args: [], envDropPatterns: [], strictMode: { via: 'session-mode', modeId: 'default' }, installed: true })

  async function start() {
    const created = { ...summary('s9', 'New session', 'idle'), cwd: '/work/app' }
    const createSession = vi.fn<Api['createSession']>(() => Promise.resolve(created))
    const prompt = vi.fn<Api['prompt']>(() => Promise.resolve())
    render(<NewSession api={{ ...createMockApi(), listAgents: () => Promise.resolve([agent]), createSession, prompt }} sessions={[]} onCreated={() => undefined} onOpenSession={() => undefined} />)
    const folder = await screen.findByRole('textbox', { name: /folder/i })
    fireEvent.change(folder, { target: { value: '/work/app' } })
    const box = screen.getByRole('combobox', { name: 'Message' })
    fireEvent.change(box, { target: { value: '写一个函数' } })
    return { box, prompt }
  }

  it('shares the handler: the WebKit-order Enter after compositionend starts nothing in Enter mode', async () => {
    const { box, prompt } = await start()
    fireEvent.compositionStart(box)
    fireEvent.compositionEnd(box, { data: '写一个函数' })
    expect(enter(box)).toBe(false)
    await nextTask()
    expect(prompt).not.toHaveBeenCalled()
    expect(enter(box)).toBe(false)
    await waitFor(() => { expect(prompt).toHaveBeenCalledExactlyOnceWith('s9', '写一个函数', NO_ATTACHMENTS) })
  })

  it('needs ⌘Enter in ⌘Enter mode and shows the key on the button', async () => {
    setSendKey('modifier')
    const { box, prompt } = await start()
    expect(screen.getByTestId('start-button').getAttribute('data-send-key')).toBe('modifier')
    expect(enter(box)).toBe(true)
    expect(prompt).not.toHaveBeenCalled()
    expect(enter(box, { metaKey: true })).toBe(false)
    await waitFor(() => { expect(prompt).toHaveBeenCalledTimes(1) })
  })
})

describe('the send key setting', () => {
  it('is chosen on the General page, reaches an open composer at once and is read again from storage', () => {
    const { box } = composer()
    render(
      <ApiProvider api={createMockApi()}>
        <SettingsDialog entries={[]} route={{ page: 'general', skill: null }} onClose={() => undefined} />
      </ApiProvider>,
    )
    const group = screen.getByRole('radiogroup', { name: 'Send key' })
    expect(within(group).getByRole('radio', { name: 'Enter to send' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(within(group).getByRole('radio', { name: /^(⌘Enter|Ctrl\+Enter) to send$/ }))
    expect(window.localStorage.getItem('mishu.sendKey')).toBe('modifier')
    expect(screen.getByTestId('send-button').getAttribute('data-send-key')).toBe('modifier')
    expect(enter(box)).toBe(true)
    forgetSendKey()
    expect(screen.getByTestId('send-button').getAttribute('data-send-key')).toBe('modifier')
  })

  it('falls back to Enter when the stored value is not one of the two', () => {
    window.localStorage.setItem('mishu.sendKey', 'ctrl')
    forgetSendKey()
    composer()
    expect(screen.getByTestId('send-button').getAttribute('data-send-key')).toBe('enter')
  })
})
