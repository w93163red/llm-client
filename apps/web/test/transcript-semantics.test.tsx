import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Transcript } from '../src/components/Transcript.tsx'
import { EMPTY_VIEW, viewOfBodies } from './conversation-view.ts'

const open = (state = EMPTY_VIEW) => render(<Transcript state={state} agent="claude" onOpenSubagent={() => undefined} onOpenShells={() => undefined} />)

describe('the transcript as a screen reader meets it', () => {
  it('is a region named Messages that holds a log of the rows added', () => {
    open()
    const region = screen.getByRole('region', { name: 'Messages' })
    expect(region.getAttribute('data-testid')).toBe('transcript')
    const log = screen.getByRole('log')
    expect(region.contains(log)).toBe(true)
    expect(log.getAttribute('aria-relevant')).toBe('additions')
  })

  it('is busy while a turn runs and not busy otherwise', () => {
    const view = open()
    expect(screen.getByRole('log').getAttribute('aria-busy')).toBe('false')
    view.unmount()
    open(viewOfBodies([{ kind: 'status', status: { state: 'running' } }]))
    expect(screen.getByRole('log').getAttribute('aria-busy')).toBe('true')
  })
})
