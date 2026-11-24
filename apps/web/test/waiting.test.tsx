import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionView } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import { ActiveList } from '../src/components/ActiveList.tsx'
import { SessionRow } from '../src/components/SessionRow.tsx'
import { activeSessions } from '../src/sessions/active.ts'
import { dotKind } from '../src/sessions/dots.ts'
import { App } from '../src/components/App.tsx'
import { memoryStorage, NOW, summary } from './fixtures.ts'

describe('a session a plugin marks as waiting for the user', () => {
  it('is in the needs-you group of the Active list whether it is idle, closed or running, ahead of running work', () => {
    const sessions = [
      summary('busy', 'Busy', 'running', { runningAgo: 30 }),
      summary('idle', 'Idle run', 'idle', { waitingFor: 'new data' }),
      summary('closed', 'Closed run', 'closed', { waitingFor: 'budget spent' }),
      summary('chatting', 'Run in a turn', 'running', { runningAgo: 5, waitingFor: 'stalled' }),
    ]
    expect(activeSessions(sessions).map((s) => s.id)).toEqual(['idle', 'closed', 'chatting', 'busy'])
  })

  it('reads waiting with the reason on the Active row, and a warning dot', () => {
    render(<ActiveList sessions={[summary('run', 'Paper run: gated.pdf', 'idle', { unseen: true, waitingFor: 'new data' })]} selectedId={null} now={NOW} onSelect={() => undefined} />)
    const row = screen.getByTestId('active-row')
    expect(row.textContent).toBe('Paper run: gated.pdfwaiting, new dataClaude Code, relay-sdk')
    expect(row.getAttribute('data-group')).toBe('needs-you')
    expect(row.getAttribute('title')).toBe('Waiting for you: new data')
  })

  it('reads the reason in the folder list in place of the age', () => {
    const run = summary('run', 'Paper run: gated.pdf', 'idle', { waitingFor: 'input changed' })
    render(<SessionRow session={run} selected={false} subagents={[]} now={NOW} onSelect={() => undefined} onOpenChildren={() => undefined} onDelete={() => undefined} />)
    expect(screen.getByTestId('session-waiting').textContent).toBe('input changed')
    expect(screen.getByTestId('session-waiting').getAttribute('title')).toBe('Waiting for you: input changed')
    expect(dotKind(run)).toBe('warn')
  })

  it('keeps the age on a session that is not waiting', () => {
    render(<SessionRow session={summary('plain', 'Plain', 'idle')} selected={false} subagents={[]} now={NOW} onSelect={() => undefined} onOpenChildren={() => undefined} onDelete={() => undefined} />)
    expect(screen.queryByTestId('session-waiting')).toBeNull()
  })
})

describe('opening a waiting session from the sidebar', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage())
    window.location.hash = ''
  })
  afterEach(() => { vi.unstubAllGlobals() })

  const world = () => {
    const base = createMockApi()
    const mark = (session: SessionView): SessionView => (session.id === 's-jitter' ? { ...session, status: 'idle', waitingFor: 'new data', waitingAt: '#/page/paper-pipeline/runs/r1/decision' } : session)
    return { ...base, listSessions: async () => (await base.listSessions()).map(mark) }
  }

  const rowOf = async (testId: string, id: string): Promise<HTMLElement> => {
    const row = (await screen.findAllByTestId(testId)).find((r) => r.getAttribute('data-session-id') === id)
    if (row === undefined) throw new Error(`no ${testId} for ${id}`)
    return row
  }
  const buttonOf = (row: HTMLElement): HTMLElement => {
    const button = row.querySelector('button')
    if (button === null) throw new Error('the row has no button')
    return button
  }

  it('goes to the page the plugin named from the Active row', async () => {
    render(<App api={world()} />)
    fireEvent.click(await rowOf('active-row', 's-jitter'))
    expect(window.location.hash).toBe('#/page/paper-pipeline/runs/r1/decision')
  })

  it('goes to the same page from the folder row', async () => {
    render(<App api={world()} />)
    fireEvent.click(buttonOf(await rowOf('session-row', 's-jitter')))
    expect(window.location.hash).toBe('#/page/paper-pipeline/runs/r1/decision')
  })

  it('opens the chat for a session no plugin named a page for', async () => {
    render(<App api={world()} />)
    fireEvent.click(buttonOf(await rowOf('session-row', 's-vitest')))
    expect(window.location.hash).toBe('#/sessions/s-vitest')
  })
})
