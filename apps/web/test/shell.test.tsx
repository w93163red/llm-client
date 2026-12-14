import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ActiveList } from '../src/components/ActiveList.tsx'
import { Rail } from '../src/components/Rail.tsx'
import { memoryStorage, NOW, railProps, summary } from './fixtures.ts'
import { applyTheme, initialTheme, nextTheme, readStoredTheme } from '../src/state/theme.ts'

describe('ActiveList', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW }) })
  afterEach(() => { vi.useRealTimers() })

  it('renders needs-you first, then running, and folds finished child sessions under their parent', () => {
    const sessions = [
      summary('fin', 'Find other real-timer tests', 'idle', { agent: 'opencode', parent: 'main', unseen: true }),
      summary('main', 'Fix flaky retry test', 'running', { runningAgo: 192 }),
      summary('bad', 'Reproduce in the CI image', 'failed', { agent: 'codex', parent: 'main', unseen: true, updatedAgo: 5 }),
      summary('ask', 'Add request tracing hooks', 'needs-permission'),
    ]
    render(<ActiveList sessions={sessions} selectedId="main" onSelect={() => undefined} />)
    const rows = screen.getAllByTestId('active-row')
    expect(rows.map((row) => row.textContent)).toEqual([
      'Add request tracing hooksneeds youClaude Code, relay-sdk',
      'Fix flaky retry test3mClaude Code, 2 sessions, relay-sdk',
    ])
    expect(rows.map((row) => row.querySelector('svg[role="img"]')?.getAttribute('data-agent'))).toEqual(['claude', 'claude'])
    expect(screen.getByTestId('active-folded').textContent).toBe('2 finished, not opened yet')
    expect(screen.getByRole('region', { name: 'Active' }).textContent).toContain('Active2')

    fireEvent.click(screen.getByTestId('active-folded'))
    expect(screen.getAllByTestId('active-row').map((row) => row.textContent)).toEqual([
      'Add request tracing hooksneeds youClaude Code, relay-sdk',
      'Fix flaky retry test3mClaude Code, 2 sessions, relay-sdk',
      'Reproduce in the CI imagefailedCodex, from Fix flaky retry test',
      'Find other real-timer testsdoneOpenCode, from Fix flaky retry test',
    ])
    expect(screen.getByTestId('active-folded').textContent).toBe('Hide finished sessions')
  })

  it('keeps one row for a run with forty role sessions and shows only the working one under it', () => {
    const kids = Array.from({ length: 40 }, (_, n) => summary(`k${String(n)}`, `Role ${String(n)}`, n === 7 ? 'running' : 'idle', { parent: 'run', unseen: n !== 7, runningAgo: 20 }))
    render(<ActiveList sessions={[summary('run', 'Paper run: target.pdf', 'running', { runningAgo: 900 }), ...kids]} selectedId={null} onSelect={() => undefined} />)
    expect(screen.getAllByTestId('active-row').map((row) => row.textContent)).toEqual([
      'Paper run: target.pdf15mClaude Code, 40 sessions, relay-sdk',
      'Role 720sClaude Code, from Paper run: target.pdf',
    ])
    expect(screen.getByTestId('active-folded').textContent).toBe('39 finished, not opened yet')
  })

  it('selects a session when its row is clicked', () => {
    const onSelect = vi.fn()
    render(<ActiveList sessions={[summary('ask', 'Add request tracing hooks', 'needs-permission')]} selectedId={null} onSelect={onSelect} />)
    fireEvent.click(within(screen.getByTestId('active-list')).getByText('Add request tracing hooks'))
    expect(onSelect).toHaveBeenCalledWith('ask')
  })
})

describe('theme', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage())
    delete document.documentElement.dataset['theme']
  })

  it('cycles system, light, dark and back', () => {
    expect([nextTheme('system'), nextTheme('light'), nextTheme('dark')]).toEqual(['light', 'dark', 'system'])
  })

  it('sets data-theme for light and dark and removes it for system', () => {
    applyTheme('dark')
    expect(document.documentElement.dataset['theme']).toBe('dark')
    applyTheme('system')
    expect(document.documentElement.dataset['theme']).toBeUndefined()
  })

  it('reads the saved preference and ignores junk', () => {
    localStorage.setItem('mishu.theme', 'dark')
    expect(readStoredTheme()).toBe('dark')
    localStorage.setItem('mishu.theme', 'purple')
    expect(readStoredTheme()).toBe('system')
  })

  it('lets a ?theme= query win without reading storage', () => {
    localStorage.setItem('mishu.theme', 'dark')
    expect(initialTheme('?theme=light')).toBe('light')
    expect(initialTheme('?mock=1')).toBe('dark')
  })

  it('falls back to system when storage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
    })
    expect(readStoredTheme()).toBe('system')
  })

  it('saves the choice when the rail toggle is clicked', () => {
    const onCycle = vi.fn()
    render(<Rail {...railProps({ onCycleTheme: onCycle })} />)
    const toggle = screen.getByTestId('theme-toggle')
    expect(toggle.getAttribute('aria-label')).toBe('Theme: light')
    fireEvent.click(toggle)
    expect(onCycle).toHaveBeenCalledOnce()
  })
})
