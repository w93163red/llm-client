import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockApi } from '../src/api/mock.ts'
import type { MockClock } from '../src/api/mock.ts'
import type { Api } from '../src/api/client.ts'
import { NO_ATTACHMENTS } from '../src/attachments/prompt.ts'
import { Composer } from '../src/components/Composer.tsx'
import type { ComposerProps } from '../src/components/Composer.tsx'
import { forgetSendKey, setSendKey } from '../src/composer/sendKey.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { memoryStorage, summary } from './fixtures.ts'

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0'

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  forgetSendKey()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function composer(running: boolean, steerable: boolean, over: Partial<ComposerProps> = {}) {
  const onSend = vi.fn<ComposerProps['onSend']>(() => Promise.resolve())
  render(
    <ApiProvider api={createMockApi()}>
      <Composer session={summary('s', 'S', running ? 'running' : 'idle', { steerable })} usage={null} running={running} onSend={onSend} onStop={() => undefined} {...over} />
    </ApiProvider>,
  )
  const box = screen.getByRole<HTMLTextAreaElement>('combobox', { name: 'Message' })
  fireEvent.change(box, { target: { value: 'next thing' } })
  return { onSend, box }
}

const enter = (box: HTMLElement, init: KeyboardEventInit = {}): boolean => fireEvent.keyDown(box, { key: 'Enter', keyCode: 13, ...init })

describe('the composer while a steerable agent runs', () => {
  it('sends now on Enter and queues on Alt+Enter', () => {
    const { onSend, box } = composer(true, true)
    expect(enter(box)).toBe(false)
    expect(onSend).toHaveBeenLastCalledWith('next thing', NO_ATTACHMENTS, 'now')

    fireEvent.change(box, { target: { value: 'for later' } })
    expect(enter(box, { altKey: true })).toBe(false)
    expect(onSend).toHaveBeenLastCalledWith('for later', NO_ATTACHMENTS, 'queue')
    expect(onSend).toHaveBeenCalledTimes(2)
  })

  it('sends now when the send button is clicked', () => {
    const { onSend } = composer(true, true)
    fireEvent.click(screen.getByTestId('send-button'))
    expect(onSend).toHaveBeenCalledExactlyOnceWith('next thing', NO_ATTACHMENTS, 'now')
  })

  it('says it sends now in the placeholder, the hint and the button, and where Option+Enter goes', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(MAC)
    const { box } = composer(true, true)
    const button = screen.getByTestId('send-button')
    expect(box.placeholder).toBe('Send a message to the running agent now…')
    expect(screen.getByTestId('composer-delivery').textContent).toBe('Sends now. Option+Enter queues it.')
    expect(button.getAttribute('title')).toBe('Send now (Enter). Option+Enter queues it for after this turn')
    expect(button.getAttribute('data-delivery')).toBe('now')
    expect(button.getAttribute('aria-label')).toBe('Send')
  })

  it('names the key Alt+Enter off a Mac', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(LINUX)
    composer(true, true)
    expect(screen.getByTestId('composer-delivery').textContent).toBe('Sends now. Alt+Enter queues it.')
    expect(screen.getByTestId('send-button').getAttribute('title')).toBe('Send now (Enter). Alt+Enter queues it for after this turn')
  })

  it('still sends now with the configured Cmd/Ctrl+Enter key, and queues with Alt+Enter', () => {
    setSendKey('modifier')
    const { onSend, box } = composer(true, true)
    enter(box, { ctrlKey: true })
    expect(onSend).toHaveBeenLastCalledWith('next thing', NO_ATTACHMENTS, 'now')
    fireEvent.change(box, { target: { value: 'later thing' } })
    enter(box, { altKey: true })
    expect(onSend).toHaveBeenLastCalledWith('later thing', NO_ATTACHMENTS, 'queue')
  })

  it('keeps Stop for an empty box and shows the hint', () => {
    composer(true, true)
    fireEvent.change(screen.getByRole('combobox', { name: 'Message' }), { target: { value: '' } })
    expect(screen.getByTestId('stop-button')).toBeTruthy()
    expect(screen.getByTestId('composer-delivery')).toBeTruthy()
  })

  it('puts the text back with the same reason when a send now fails', async () => {
    const { box } = composer(true, true, { onSend: () => Promise.reject(new Error('the agent went away')) })
    enter(box)
    expect((await screen.findByRole('alert')).textContent).toBe('Not sent: the agent went away. Your text is back in the box.')
    expect(box.value).toBe('next thing')
  })
})

describe('the composer while an agent that cannot take input mid-turn runs', () => {
  it('keeps today wording, says it queues, and queues on Enter and on Alt+Enter', () => {
    const { onSend, box } = composer(true, false)
    const button = screen.getByTestId('send-button')
    expect(box.placeholder).toBe('Queue a message for after this turn…')
    expect(button.getAttribute('title')).toBe('Queue for after this turn (Enter)')
    expect(button.getAttribute('data-delivery')).toBe('queue')
    expect(screen.getByTestId('composer-delivery').textContent).toBe('Queues for after this turn.')

    enter(box)
    expect(onSend).toHaveBeenLastCalledWith('next thing', NO_ATTACHMENTS, 'queue')
    fireEvent.change(box, { target: { value: 'again' } })
    enter(box, { altKey: true })
    expect(onSend).toHaveBeenLastCalledWith('again', NO_ATTACHMENTS, 'queue')
  })
})

describe('an idle composer', () => {
  it('shows no delivery hint or data-delivery, and Alt+Enter just sends', () => {
    const { onSend, box } = composer(false, true)
    expect(screen.queryByTestId('composer-delivery')).toBeNull()
    expect(screen.getByTestId('send-button').hasAttribute('data-delivery')).toBe(false)
    expect(box.placeholder).toBe('Ask anything…')

    enter(box, { altKey: true })

    expect(onSend).toHaveBeenCalledExactlyOnceWith('next thing', NO_ATTACHMENTS, 'now')
  })
})

describe('the mock backend', () => {
  function manualClock() {
    let now = 1_700_000_000_000
    const queue: { at: number; task: () => void }[] = []
    const clock: MockClock = { now: () => now, later: (ms, task) => { queue.push({ at: now + ms, task }) } }
    const advance = (ms: number) => {
      const end = now + ms
      for (;;) {
        queue.sort((a, b) => a.at - b.at)
        const next = queue[0]
        if (next === undefined || next.at > end) break
        queue.shift()
        now = next.at
        next.task()
      }
      now = end
    }
    return { clock, advance }
  }

  async function runningSession(agent: 'claude' | 'opencode') {
    const { clock, advance } = manualClock()
    const api = createMockApi(clock)
    const created = await api.createSession({ agent, cwd: '/work' })
    const events: string[] = []
    api.openEvents(created.id, {
      onEvent: (event) => { events.push(event.kind === 'user' ? `user:${event.text}` : event.kind === 'assistant' ? `assistant:${event.text}` : event.kind) },
      onReset: () => undefined, onSynced: () => undefined, onProblem: () => undefined, onCursor: () => undefined,
    })
    advance(1)
    await api.prompt(created.id, 'one')
    const view = async () => (await api.listSessions()).find((session) => session.id === created.id)
    return { api, advance, created, events, view }
  }

  const steerableOf = async (api: Api, agent: 'claude' | 'codex' | 'opencode' | 'pi') => (await api.createSession({ agent, cwd: '/work' })).steerable

  it('marks every agent steerable except OpenCode and Pi', async () => {
    const api = createMockApi(manualClock().clock)
    expect([await steerableOf(api, 'claude'), await steerableOf(api, 'codex'), await steerableOf(api, 'opencode'), await steerableOf(api, 'pi')]).toEqual([true, true, undefined, undefined])
  })

  it('appends a steered prompt at once with a reply in the same turn, and queues nothing', async () => {
    const { api, advance, created, events, view } = await runningSession('claude')

    await api.prompt(created.id, 'two')

    expect(events).toContain('user:two')
    expect((await view())?.unsent).toEqual([])
    advance(20_000)
    expect(events.filter((entry) => entry.startsWith('user:'))).toEqual(['user:one', 'user:two'])
    expect(events).toContain('assistant:Taking "two" into the turn that is already running.')
    expect(events.filter((entry) => entry === 'status')).toHaveLength(2)
    expect((await view())?.status).toBe('idle')
  })

  it('queues a prompt with deliver queue even for a steerable agent, and sends it after the turn', async () => {
    const { api, advance, created, events, view } = await runningSession('claude')

    await api.prompt(created.id, 'two', undefined, 'queue')

    expect(events).not.toContain('user:two')
    expect((await view())?.unsent.map((message) => message.text)).toEqual(['two'])
    advance(20_000)
    expect(events.filter((entry) => entry.startsWith('user:'))).toEqual(['user:one', 'user:two'])
  })

  it('queues for an agent that is not steerable whatever deliver says', async () => {
    const { api, created, events, view } = await runningSession('opencode')

    await api.prompt(created.id, 'two', undefined, 'now')

    expect(events).not.toContain('user:two')
    expect((await view())?.unsent.map((message) => message.text)).toEqual(['two'])
    expect((await view())?.steerable).toBeUndefined()
  })
})
