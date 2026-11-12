import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MARK_CLOSE, MARK_OPEN } from '@mishu/protocol'
import type { SearchResponse } from '@mishu/protocol'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import { Rail } from '../src/components/Rail.tsx'
import { SearchPalette } from '../src/components/SearchPalette.tsx'

const TS = '2026-11-11T10:00:00.000Z'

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
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('SearchPalette', () => {
  it('debounces typing into one request and renders results grouped by session', async () => {
    const search = vi.fn<Api['search']>(() => Promise.resolve(response(`fix the ${MARK_OPEN}login${MARK_CLOSE} page`)))
    render(<SearchPalette api={apiReturning(search)} onClose={() => undefined} onPick={() => undefined} />)

    type('lo')
    type('log')
    type('login')
    expect(search).not.toHaveBeenCalled()

    const results = await screen.findAllByTestId('search-result')
    expect(search).toHaveBeenCalledTimes(1)
    expect(search.mock.calls[0]?.[0]).toBe('login')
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
    await screen.findAllByTestId('search-result')
    const input = screen.getByTestId('search-input')

    expect(input.getAttribute('aria-activedescendant')).toBe('search-option-0')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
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
    fireEvent.mouseDown(screen.getByTestId('search-palette').parentElement as HTMLElement)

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

describe('Rail', () => {
  it('opens the search from its button', () => {
    const onOpenSearch = vi.fn()
    render(<Rail theme="system" onCycleTheme={() => undefined} settingsOpen={false} onOpenSettings={() => undefined} onOpenSearch={onOpenSearch} />)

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
    fireEvent.keyDown(screen.getByTestId('search-input'), { key: 'Enter' })

    await waitFor(() => { expect(window.location.hash).toBe('#/sessions/s-fix-flaky') })
    await waitFor(() => {
      const scrolled = vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)
      expect((scrolled as HTMLElement | undefined)?.getAttribute('data-anchor')).toBe('user:u2')
    })
    expect(screen.queryByTestId('search-palette')).toBeNull()
  })

  it('toggles with Cmd+K and Ctrl+K, and opens from the rail button', async () => {
    render(<App api={createMockApi()} />)
    await screen.findByTestId('rail-search')

    fireEvent.click(screen.getByTestId('rail-search'))
    expect(screen.getByTestId('search-palette')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'K', ctrlKey: true })
    expect(screen.queryByTestId('search-palette')).toBeNull()
  })
})
