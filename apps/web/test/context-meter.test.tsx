import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Context, formatTokens } from '../src/components/ai/context.tsx'

describe('Context', () => {
  it('names the share of the window in the trigger', () => {
    render(<Context used={14000} size={100000} />)

    const meter = screen.getByTestId('context-meter')
    expect(meter.textContent).toBe('Context 14%')
    expect(meter.getAttribute('aria-label')).toBe('Context window used')
  })

  it('stops at 100% when the agent reports more tokens than the window', () => {
    render(<Context used={250000} size={200000} />)

    expect(screen.getByTestId('context-meter').textContent).toBe('Context 100%')
  })

  it('shows 0% for a window of unknown size instead of dividing by zero', () => {
    render(<Context used={5} size={0} />)

    expect(screen.getByTestId('context-meter').textContent).toBe('Context 0%')
  })
})

describe('formatTokens', () => {
  it('writes thousands as k with at most one decimal', () => {
    expect([999, 1000, 1500, 12345, 200000].map(formatTokens)).toEqual(['999', '1k', '1.5k', '12.3k', '200k'])
  })
})
