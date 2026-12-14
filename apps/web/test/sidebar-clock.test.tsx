import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Sidebar } from '../src/components/Sidebar.tsx'
import { NOW, summary } from './fixtures.ts'

const rows = vi.hoisted(() => ({ rendered: 0 }))

vi.mock('../src/components/DeleteSessionButton.tsx', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/components/DeleteSessionButton.tsx')>()
  return {
    ...real,
    DeleteSessionButton: (props: Parameters<typeof real.DeleteSessionButton>[0]) => {
      rows.rendered += 1
      return real.DeleteSessionButton(props)
    },
  }
})

beforeEach(() => {
  rows.rendered = 0
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'], now: NOW })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the sidebar while the clock ticks', () => {
  it('moves the age labels without rendering a session row again', () => {
    const sessions = [summary('a', 'Alpha', 'idle', { updatedAgo: 7 }), summary('b', 'Beta', 'idle', { updatedAgo: 59 * 60 })]
    render(
      <Sidebar sessions={sessions} error={null} selectedId={null} drafting={false} showChildren={false} onNewSession={() => undefined} onSelect={() => undefined} onOpenChildren={() => undefined} onCollapse={() => undefined} onDismissOverlay={() => undefined} onDelete={() => undefined} />,
    )
    const ages = () => screen.getAllByTestId('session-row').map((row) => row.querySelector('span.tabular-nums')?.textContent)
    expect(ages()).toEqual(['7s', '59m'])
    const before = rows.rendered
    for (let second = 0; second < 3; second++) act(() => { vi.advanceTimersByTime(1000) })
    expect(ages()).toEqual(['10s', '59m'])
    expect(rows.rendered - before).toBe(0)
  })
})
