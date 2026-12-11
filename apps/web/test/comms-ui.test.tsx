import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import { MainHeader } from '../src/components/MainHeader.tsx'
import { SessionRow } from '../src/components/SessionRow.tsx'
import { useComms } from '../src/state/useComms.ts'
import { memoryStorage, NOW, summary } from './fixtures.ts'

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  window.location.hash = ''
})
afterEach(() => { vi.unstubAllGlobals() })

const tabNames = () => within(screen.getByRole('tablist')).getAllByRole('tab').map((tab) => tab.getAttribute('aria-label'))

describe('agent-comms in the app, against the mock backend', () => {
  it('opens the Tasks tab from the child-count chip and lists each delegated session with its caller', async () => {
    window.location.hash = '#/sessions/s-fix-flaky'
    render(<App api={createMockApi()} />)

    const chip = await screen.findByTestId('child-chip')
    expect(chip.getAttribute('title')).toBe('3 subagents: 1 running, 1 done, 1 failed')
    fireEvent.click(chip)

    const rows = await screen.findAllByTestId('task-row')
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^Review the retry patchhandoffCodex, from Fix flaky retry testrunning20m \d+s$/) as unknown,
      'Find other real-timer testsassignOpenCode, from Fix flaky retry testdone',
      'Reproduce in the CI imageassignCodex, from Fix flaky retry testfailed',
    ])
    expect(rows.map((row) => row.querySelector('svg[role="img"]')?.getAttribute('data-agent'))).toEqual(['codex', 'opencode', 'codex'])
    expect(rows.map((row) => row.getAttribute('href'))).toEqual(['#/sessions/s-review', '#/sessions/s-timers', '#/sessions/s-ci'])
    expect(screen.getByTestId('tasks-view').textContent).toContain('1 running, 1 failed, 1 done')
  })

  it('shows Tasks and Messages only for a session in a team', async () => {
    window.location.hash = '#/sessions/s-fix-flaky'
    render(<App api={createMockApi()} />)
    await waitFor(() => { expect(tabNames()).toEqual(['Work, 3', 'Review, 1', 'Files', 'Tasks, 3', 'Messages, 1']) })
    cleanup()

    window.location.hash = '#/sessions/s-tracing'
    render(<App api={createMockApi()} />)
    await screen.findByTestId('panel-tab-files')
    await waitFor(() => { expect(tabNames()).toEqual(['Work', 'Review, 1', 'Files']) })
  })

  it('lists the queue for the session with its state and both parties', async () => {
    window.location.hash = '#/sessions/s-fix-flaky'
    render(<App api={createMockApi()} />)
    fireEvent.click(await screen.findByTestId('panel-tab-messages'))

    const rows = await screen.findAllByTestId('message-row')
    expect(rows.map((row) => [row.getAttribute('data-state'), row.textContent])).toEqual([
      ['queued', expect.stringMatching(/^Fix flaky retry testReview the retry patch\d\d:\d\dAlso check packages\/client\/test\/poll\.test\.ts before you finish\.Queued until Review the retry patch is idle$/) as unknown],
      ['delivered', expect.stringMatching(/^Find other real-timer testsFix flaky retry test\d\d:\d\dTwo other tests wait on real timers: pool\.test\.ts and stream\.test\.ts\.Delivered$/) as unknown],
    ])
    expect(rows.map((row) => [...row.querySelectorAll('svg[role="img"]')].map((mark) => mark.getAttribute('data-agent')))).toEqual([['claude', 'codex'], ['opencode', 'claude']])
  })

  it('links a handoff row to the child session and the child back to its parent', async () => {
    window.location.hash = '#/sessions/s-fix-flaky'
    render(<App api={createMockApi()} />)

    const links = await screen.findAllByTestId('child-link')
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['#/sessions/s-timers', '#/sessions/s-review'])
    expect(screen.getByText('Handoff to Codex')).toBeTruthy()
    expect(screen.getByText('Assign to OpenCode')).toBeTruthy()

    act(() => { window.location.hash = '#/sessions/s-review' })
    const back = await screen.findByTestId('parent-link')
    expect(back.textContent).toBe('from Fix flaky retry test')
    expect(back.querySelector('svg[role="img"]')?.getAttribute('data-agent')).toBe('claude')
    expect(back.getAttribute('href')).toBe('#/sessions/s-fix-flaky')
    expect(screen.getByTestId('session-title').textContent).toBe('Review the retry patch')
  })
})

describe('child-count chip', () => {
  const kids = [summary('c1', 'Child one', 'running', { parent: 'main' }), summary('c2', 'Child two', 'failed', { parent: 'main' })]
  const row = (subagents: typeof kids) => (
    <SessionRow session={summary('main', 'Main', 'running')} selected={false} subagents={subagents} now={NOW} onSelect={() => undefined} onOpenChildren={() => undefined} onDelete={() => undefined} />
  )

  it('shows the count with a tooltip of states, and nothing when there are no children', () => {
    const { rerender } = render(row(kids))
    const chip = screen.getByTestId('child-chip')
    expect(chip.textContent).toBe('2')
    expect(chip.getAttribute('title')).toBe('2 subagents: 1 running, 0 done, 1 failed')
    rerender(row([]))
    expect(screen.queryByTestId('child-chip')).toBeNull()
  })
})

describe('MainHeader', () => {
  it('shows the cwd crumb for a root session and a "from" link for a child', () => {
    const props = { drafting: false, title: null, sidebarOpen: true, panelOpen: true, onShowSidebar: () => undefined, onNewSession: () => undefined, onTogglePanel: () => undefined, onOpenReview: () => undefined, onDelete: () => undefined }
    const parent = summary('main', 'Fix flaky retry test', 'running')
    const child = summary('kid', 'Review the retry patch', 'running', { agent: 'codex', parent: 'main' })
    const { rerender } = render(<MainHeader session={parent} parent={null} {...props} />)
    expect(screen.queryByTestId('parent-link')).toBeNull()
    expect(screen.getByText('relay-sdk')).toBeTruthy()
    rerender(<MainHeader session={child} parent={parent} {...props} />)
    expect(screen.getByTestId('parent-link').textContent).toBe('from Fix flaky retry test')
    expect(screen.getByTestId('parent-link').querySelector('svg[role="img"]')?.getAttribute('data-agent')).toBe('claude')
  })
})

describe('useComms', () => {
  it('fetches again when the refresh key changes, and clears when the server has no comms routes', async () => {
    const api = createMockApi()
    const teams = vi.spyOn(api, 'commsTeams')
    const { result, rerender } = renderHook(({ key }) => useComms(api, 's-fix-flaky', key), { initialProps: { key: 'a' } })
    await waitFor(() => { expect(result.current.teams).toHaveLength(1) })
    expect(teams).toHaveBeenCalledTimes(1)
    rerender({ key: 'b' })
    await waitFor(() => { expect(teams).toHaveBeenCalledTimes(2) })

    teams.mockRejectedValueOnce(new Error('404'))
    rerender({ key: 'c' })
    await waitFor(() => { expect(result.current).toEqual({ teams: [], messages: [] }) })
  })
})
