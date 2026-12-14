import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Button } from '@/components/ui/button'
import { Workflow } from 'lucide-react'
import { Trace, TraceDescription, traceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'

describe('components/ui through the @ alias', () => {
  it('renders a Button with its slot, its variant classes and a working click', () => {
    const onClick = vi.fn()
    render(
      <Button variant="outline" size="sm" onClick={onClick}>
        Save changes
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Save changes' })
    expect(button.textContent).toBe('Save changes')
    expect(button.getAttribute('data-slot')).toBe('button')
    expect(button.className).toContain('h-7')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('renders a Trace line with its title, description and status', () => {
    render(
      <Trace>
        <TraceLine status="running">
          <Workflow {...traceIcon()} />
          <TraceTitle>Run tests</TraceTitle>
          <TraceDescription>3 of 12 files</TraceDescription>
        </TraceLine>
      </Trace>,
    )
    const line = document.querySelector('[data-slot="trace-line"]')
    expect(document.querySelector('[data-slot="trace"]')).not.toBeNull()
    expect(line?.getAttribute('data-status')).toBe('running')
    expect(document.querySelector('[data-slot="trace-title"]')?.textContent).toBe('Run tests')
    expect(document.querySelector('[data-slot="trace-description"]')?.textContent).toBe('3 of 12 files')
    expect(document.querySelector('[data-slot="trace-icon"]')).not.toBeNull()
  })
})
