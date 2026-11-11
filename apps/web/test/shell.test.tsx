// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Session } from '@mishu/protocol'
import { SessionSummary } from '../src/api/types.ts'
import type { LiveStatus } from '../src/api/types.ts'
import { ActiveList } from '../src/components/ActiveList.tsx'
import { Rail } from '../src/components/Rail.tsx'
import { applyTheme, initialTheme, nextTheme, readStoredTheme } from '../src/state/theme.ts'

const NOW = Date.parse('2026-11-10T12:00:00.000Z')

function summary(id: string, title: string, status: LiveStatus, over: { agent?: string; parent?: string; unseen?: boolean; runningAgo?: number; updatedAgo?: number } = {}) {
  const iso = (agoSeconds: number) => new Date(NOW - agoSeconds * 1000).toISOString()
  return SessionSummary.parse({
    ...Session.parse({
      id,
      agent: over.agent ?? 'claude',
      owner: 'local',
      cwd: '/Users/demo/code/relay-sdk',
      extraDirs: [],
      appMode: 'code',
      config: {},
      title,
      titleLocked: true,
      firstMessageSent: true,
      unsent: [],
      gone: false,
      archivedAt: null,
      ...(over.parent === undefined ? {} : { parent: over.parent }),
      createdAt: iso(1000),
      updatedAt: iso(over.updatedAgo ?? 10),
    }),
    status,
    unseen: over.unseen ?? false,
    ...(over.runningAgo === undefined ? {} : { runningSince: iso(over.runningAgo) }),
  })
}

afterEach(cleanup)

describe('ActiveList', () => {
  it('renders needs-you first, then running, then unseen, with the second line and status text', () => {
    const sessions = [
      summary('fin', 'Find other real-timer tests', 'idle', { agent: 'opencode', parent: 'main', unseen: true }),
      summary('main', 'Fix flaky retry test', 'running', { runningAgo: 192 }),
      summary('bad', 'Reproduce in the CI image', 'failed', { agent: 'codex', parent: 'main', unseen: true, updatedAgo: 5 }),
      summary('ask', 'Add request tracing hooks', 'needs-permission'),
    ]
    render(<ActiveList sessions={sessions} selectedId="main" now={NOW} onSelect={() => undefined} />)
    const rows = screen.getAllByTestId('active-row')
    expect(rows.map((row) => row.textContent)).toEqual([
      'Add request tracing hooksneeds youCClaude Code, relay-sdk',
      'Fix flaky retry test3mCClaude Code, relay-sdk',
      'Reproduce in the CI imagefailedXCodex, from Fix flaky retry test',
      'Find other real-timer testsdoneOOpenCode, from Fix flaky retry test',
    ])
    expect(screen.getByRole('region', { name: 'Active' }).textContent).toContain('Active4')
  })

  it('selects a session when its row is clicked', () => {
    const onSelect = vi.fn()
    render(<ActiveList sessions={[summary('ask', 'Add request tracing hooks', 'needs-permission')]} selectedId={null} now={NOW} onSelect={onSelect} />)
    fireEvent.click(within(screen.getByTestId('active-list')).getByText('Add request tracing hooks'))
    expect(onSelect).toHaveBeenCalledWith('ask')
  })
})

function memoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear: () => { data.clear() },
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => { data.delete(key) },
    setItem: (key, value) => { data.set(key, value) },
  }
}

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
    render(<Rail theme="light" onCycleTheme={onCycle} />)
    const toggle = screen.getByTestId('theme-toggle')
    expect(toggle.getAttribute('aria-label')).toBe('Theme: light')
    fireEvent.click(toggle)
    expect(onCycle).toHaveBeenCalledOnce()
  })
})
