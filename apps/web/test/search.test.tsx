import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MARK_CLOSE, MARK_OPEN, TranscriptEvent } from '@mishu/protocol'
import type { SearchResponse } from '@mishu/protocol'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { Transcript } from '../src/components/Transcript.tsx'
import { SEARCH_DEBOUNCE_MS } from '../src/state/useSearch.ts'
import { Rail } from '../src/components/Rail.tsx'
import { railProps } from './fixtures.ts'
import { SearchPalette } from '../src/components/SearchPalette.tsx'

const TS = '2026-11-11T10:00:00.000Z'
const scrolled: Element[] = []
const jumped = (): Element[] => scrolled.filter((element) => element.closest('[data-slot="command"]') === null)

function apiReturning(search: Api['search']): Api {
  return { ...createMockApi(), search }
}

function response(...snippets: string[]): SearchResponse {
  return {
    indexing: false,
    groups: [
      {
        sessionId: 's1',
        title: 'First session',
        titleSnippet: null,
        hits: snippets.map((snippet, i) => ({ seq: i + 1, kind: 'user', ts: TS, anchor: `user:u${String(i)}`, snippet })),
      },
      { sessionId: 's2', title: 'Second session', titleSnippet: `Second ${MARK_OPEN}session${MARK_CLOSE}`, hits: [] },
    ],
  }
}

function type(text: string) {
  fireEvent.change(screen.getByTestId('search-input'), { target: { value: text } })
}

beforeEach(() => {
  window.location.hash = ''
  scrolled.length = 0
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this)
  }
})
afterEach(() => {
  vi.useRealTimers()
})

describe('SearchPalette', () => {
  it('waits for a pause in typing, then sends one request and renders results grouped by session', async () => {
    vi.useFakeTimers()
    const search = vi.fn<Api['search']>(() => Promise.resolve(response(`fix the ${MARK_OPEN}login${MARK_CLOSE} page`)))
    render(<SearchPalette api={apiReturning(search)} onClose={() => undefined} onPick={() => undefined} />)

    type('lo')
    await act(() => vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 50))
    type('login')
    await act(() => vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 50))
    expect(search).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(50))

    expect(search).toHaveBeenCalledTimes(1)
    expect(search.mock.calls[0]?.[0]).toBe('login')
    const results = screen.getAllByTestId('search-result')
    expect(screen.getAllByTestId('search-group').map((group) => group.textContent)).toEqual(['First session', 'Second session'])
    expect(results.map((row) => [row.getAttribute('data-session-id'), row.getAttribute('data-anchor'), row.textContent])).toEqual([
      ['s1', 'user:u0', 'Youfix the login page'],
      ['s2', null, 'Session'],
    ])
    expect(within(results[0] as HTMLElement).getByText('login').tagName).toBe('MARK')
  })

  it('shows a snippet that looks like HTML as plain text', async () => {
    const hostile = `${MARK_OPEN}<img src=x onerror=alert(1)>${MARK_CLOSE} <b>bold</b>`
    render(<SearchPalette api={apiReturning(() => Promise.resolve(response(hostile)))} onClose={() => undefined} onPick={() => undefined} />)

    type('img')
    const [row] = await screen.findAllByTestId('search-result')

    expect(row?.querySelector('img, b')).toBeNull()
    expect(row?.textContent).toBe('You<img src=x onerror=alert(1)> <b>bold</b>')
  })

  it('aborts the request of an older query when the user types again', async () => {
    const signals: AbortSignal[] = []
    const search: Api['search'] = (_query, signal) => {
      if (signal) signals.push(signal)
      return new Promise<SearchResponse>(() => undefined)
    }
    render(<SearchPalette api={apiReturning(search)} onClose={() => undefined} onPick={() => undefined} />)

    type('first')
    await waitFor(() => { expect(signals).toHaveLength(1) })
    type('second')

    expect(signals[0]?.aborted).toBe(true)
    await waitFor(() => { expect(signals).toHaveLength(2) })
    expect(signals[1]?.aborted).toBe(false)
  })

  it('moves with the arrow keys, wraps around, and opens the highlighted result with Enter', async () => {
    const onPick = vi.fn()
    render(<SearchPalette api={apiReturning(() => Promise.resolve(response('one', 'two')))} onClose={() => undefined} onPick={onPick} />)
    type('x')
    const [, second] = await screen.findAllByTestId('search-result')
    const input = screen.getByTestId('search-input')

    fireEvent.keyDown(input, { key: 'ArrowDown' })
    await waitFor(() => { expect(input.getAttribute('aria-activedescendant')).toBe(second?.id) })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onPick).toHaveBeenLastCalledWith('s1', 'user:u1')

    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onPick).toHaveBeenLastCalledWith('s2', null)

    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(screen.getAllByRole('option').map((option) => option.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true'])
  })

  it('ignores Enter while an IME composition is in progress', async () => {
    const onPick = vi.fn()
    render(<SearchPalette api={apiReturning(() => Promise.resolve(response('one')))} onClose={() => undefined} onPick={onPick} />)
    type('登录')
    await screen.findAllByTestId('search-result')

    fireEvent.keyDown(screen.getByTestId('search-input'), { key: 'Enter', isComposing: true })

    expect(onPick).not.toHaveBeenCalled()
  })

  it('closes on Escape and on a click outside', () => {
    const onClose = vi.fn()
    render(<SearchPalette api={apiReturning(() => Promise.resolve(response()))} onClose={onClose} onPick={() => undefined} />)

    fireEvent.keyDown(screen.getByTestId('search-input'), { key: 'Escape' })
    fireEvent.pointerDown(document.querySelector('[data-slot="dialog-overlay"]') as HTMLElement)
    fireEvent.click(document.querySelector('[data-slot="dialog-overlay"]') as HTMLElement)

    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('reports a failed search and an empty result', async () => {
    const search = vi.fn<Api['search']>()
    search.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({ indexing: false, groups: [] })
    render(<SearchPalette api={apiReturning(search)} onClose={() => undefined} onPick={() => undefined} />)

    type('abc')
    expect((await screen.findByRole('alert')).textContent).toBe('Search failed: boom')
    type('abcd')
    expect(await screen.findByText('No matches')).toBeTruthy()
  })
})

function conversationOf(...bodies: Record<string, unknown>[]): ConversationState {
  const synced = bodies.reduce<ConversationState>((state, body, seq) => conversationReducer(state, { type: 'event', event: TranscriptEvent.parse({ seq, ts: TS, ...body }) }), initialConversation)
  return conversationReducer(synced, { type: 'synced' })
}

describe('Transcript jump', () => {
  const user = (id: string) => ({ kind: 'user', id, text: `message ${id}`, images: [] })
  const first = conversationOf(user('a1'))
  const second = conversationOf(user('b1'), user('b2'))
  const props = { agent: 'claude', now: 0, onOpenShells: () => undefined } as const

  it('scrolls to the anchored event once the new session has loaded', () => {
    const { rerender } = render(<Transcript onOpenSubagent={() => undefined} {...props} state={first} sessionId="a" />)

    rerender(<Transcript onOpenSubagent={() => undefined} {...props} state={initialConversation} sessionId="b" jump={{ anchor: 'user:b2', nonce: 1 }} />)
    expect(scrolled).toEqual([])

    rerender(<Transcript onOpenSubagent={() => undefined} {...props} state={second} sessionId="b" jump={{ anchor: 'user:b2', nonce: 1 }} />)
    expect(scrolled.map((element) => element.getAttribute('data-anchor'))).toEqual(['user:b2'])
  })

  it('scrolls at once when the session is already open, and again for a new request', () => {
    const { rerender } = render(<Transcript onOpenSubagent={() => undefined} {...props} state={second} sessionId="c" />)

    rerender(<Transcript onOpenSubagent={() => undefined} {...props} state={second} sessionId="c" jump={{ anchor: 'user:b1', nonce: 7 }} />)
    rerender(<Transcript onOpenSubagent={() => undefined} {...props} state={second} sessionId="c" jump={{ anchor: 'user:b2', nonce: 8 }} />)
    rerender(<Transcript onOpenSubagent={() => undefined} {...props} state={second} sessionId="c" jump={{ anchor: 'user:b2', nonce: 8 }} />)

    expect(scrolled.map((element) => element.getAttribute('data-anchor'))).toEqual(['user:b1', 'user:b2'])
  })
})

describe('Transcript jump after the transcript mounts again', () => {
  it('does not apply a search jump a second time when the user returns to the session from another page', () => {
    const second = conversationOf({ kind: 'user', id: 'r1', text: 'message r1', images: [] }, { kind: 'user', id: 'r2', text: 'message r2', images: [] })
    const props = { agent: 'claude', now: 0, onOpenShells: () => undefined, sessionId: 'returns', jump: { anchor: 'user:r2', nonce: 41 } } as const
    const before = scrolled.length
    const view = render(<Transcript onOpenSubagent={() => undefined} {...props} state={second} />)
    view.unmount()
    render(<Transcript onOpenSubagent={() => undefined} {...props} state={second} />)

    expect(scrolled.length - before).toBe(1)
  })
})

describe('Rail', () => {
  it('opens the search from its button', () => {
    const onOpenSearch = vi.fn()
    render(<Rail {...railProps({ theme: 'system', onOpenSearch })} />)

    fireEvent.click(screen.getByRole('button', { name: 'Search' }))

    expect(onOpenSearch).toHaveBeenCalledTimes(1)
  })
})

describe('search in the app, against the mock backend', () => {
  it('opens with Cmd+K, finds a message, and opens its session scrolled to the message', async () => {
    window.location.hash = '#/sessions/s-tracing'
    render(<App api={createMockApi()} />)
    await screen.findByTestId('transcript')

    act(() => { fireEvent.keyDown(window, { key: 'k', metaKey: true }) })
    type('flaky one')
    const result = await screen.findByTestId('search-result')
    expect(result.getAttribute('data-anchor')).toBe('user:u2')
    await waitFor(() => { expect(result.getAttribute('aria-selected')).toBe('true') })
    fireEvent.keyDown(screen.getByTestId('search-input'), { key: 'Enter' })

    await waitFor(() => { expect(window.location.hash).toBe('#/sessions/s-fix-flaky') })
    await waitFor(() => {
      expect(jumped().at(-1)?.getAttribute('data-anchor')).toBe('user:u2')
    })
    expect(screen.queryByTestId('search-palette')).toBeNull()
  })

  it('returns at most three hits per session', async () => {
    const { groups } = await createMockApi().search('e')

    expect(Math.max(...groups.map((group) => group.hits.length))).toBe(3)
  })

  it('opens from the rail button and closes with Ctrl+K', async () => {
    render(<App api={createMockApi()} />)
    await screen.findByTestId('rail-search')

    fireEvent.click(screen.getByTestId('rail-search'))
    expect(screen.getByTestId('search-palette')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'K', ctrlKey: true })
    expect(screen.queryByTestId('search-palette')).toBeNull()
  })
})
