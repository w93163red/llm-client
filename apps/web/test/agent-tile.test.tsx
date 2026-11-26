import { render, screen } from '@testing-library/react'
import { AgentId } from '@mishu/protocol'
import { describe, expect, it } from 'vitest'
import { AgentTile } from '../src/components/AgentTile.tsx'

const NAMES = {
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  dsh: 'DeepSeek Harness',
  pi: 'Pi',
  fake: 'Fake agent',
} as const

describe('AgentTile', () => {
  it.each(AgentId.options)('draws %s as an image with its name and no letter', (agent) => {
    render(<AgentTile agent={agent} />)
    const mark = screen.getByRole('img', { name: NAMES[agent] })
    expect(mark.tagName.toLowerCase()).toBe('svg')
    expect(mark.textContent).toBe('')
    expect(mark.getAttribute('fill')).toBe('currentColor')
    expect(mark.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(mark.querySelectorAll('path')).toHaveLength(1)
    expect(mark.querySelector('path')?.getAttribute('d')?.length).toBeGreaterThan(20)
  })

  it('gives each agent its own shape', () => {
    const shapes = AgentId.options.map((agent) => {
      const { container, unmount } = render(<AgentTile agent={agent} />)
      const d = container.querySelector('path')?.getAttribute('d')
      unmount()
      return d
    })
    expect(new Set(shapes).size).toBe(AgentId.options.length)
  })

  it('starts the OpenCode mark with its square outline', () => {
    const { container } = render(<AgentTile agent="opencode" />)
    expect(container.querySelector('path')?.getAttribute('d')).toBe('M16 6H8v12h8V6zm4 16H4V2h16v20z')
  })

  it('draws the Pi mark as its two blocks from lobe-icons', () => {
    const { container } = render(<AgentTile agent="pi" />)
    expect(container.querySelector('path')?.getAttribute('d')).toBe('M1 1h16.5v11H12v5.5H6.5V23H1V1zm5.5 5.5V12H12V6.5H6.5zM17.5 12H23v11h-5.5V12z')
  })

  it('is 16px by default and 13px in the dense rows, whatever a parent sets for its svg', () => {
    const { container } = render(
      <>
        <AgentTile agent="claude" />
        <AgentTile agent="claude" size="sm" />
      </>,
    )
    const sizes = [...container.querySelectorAll('svg')].map((svg) => [svg.style.width, svg.style.height])
    expect(sizes).toEqual([['16px', '16px'], ['13px', '13px']])
  })
})
