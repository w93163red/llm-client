import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentInfo, ConfigOption } from '@mishu/protocol'
import type { SessionView } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import { Composer } from '../src/components/Composer.tsx'
import { Trace, TraceLine, TraceTitle } from '../src/components/ui/trace.tsx'
import { ApiProvider } from '../src/state/api-context.tsx'
import { stubObjectUrls, summary } from './fixtures.ts'

const settingsRenders = vi.hoisted(() => ({ count: 0 }))

vi.mock('../src/components/ConfigSettings.tsx', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/components/ConfigSettings.tsx')>()
  return {
    ...real,
    ConfigSettings: (props: Parameters<typeof real.ConfigSettings>[0]) => {
      settingsRenders.count += 1
      return real.ConfigSettings(props)
    },
  }
})

const SRC = join(__dirname, '../src')
const css = readFileSync(join(SRC, 'styles/globals.css'), 'utf8')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? sourceFiles(path) : /\.(tsx?|css)$/.test(name) ? [path] : []
  })
}

describe('the running Trace title', () => {
  it('carries a sweep copy of its text only while it runs and only when the title is plain text', () => {
    render(
      <Trace>
        <TraceLine status="running"><TraceTitle>Run tests</TraceTitle></TraceLine>
        <TraceLine status="running"><TraceTitle>{12}</TraceTitle></TraceLine>
        <TraceLine status="running"><TraceTitle><b>Run</b> tests</TraceTitle></TraceLine>
        <TraceLine status="pending"><TraceTitle>Waiting</TraceTitle></TraceLine>
        <TraceLine><TraceTitle>Done</TraceTitle></TraceLine>
      </Trace>,
    )
    expect([...document.querySelectorAll('[data-slot="trace-title"]')].map((title) => title.querySelector('[data-slot="trace-sweep"]')?.getAttribute('data-text') ?? null)).toEqual(['Run tests', '12', null, null, null])
    expect(screen.getAllByText('Run tests')).toHaveLength(1)
  })

  it('sweeps by transform alone, in both layers, and not at all under reduced motion', () => {
    const body = (name: string) => css.slice(css.indexOf(`@keyframes ${name}`)).match(/@keyframes [\w-]+ \{(.*)\}/)?.[1] ?? ''
    for (const name of ['trace-sweep-window', 'trace-sweep-text']) {
      expect([...body(name).matchAll(/([\w-]+):/g)].map((match) => match[1])).toEqual(['transform', 'transform'])
    }
    expect(css).toMatch(/\[data-slot="trace-sweep"\] \{[^}]*animation: trace-sweep-window/)
    expect(css).toMatch(/\[data-slot="trace-sweep"\]::before \{[^}]*animation: trace-sweep-text/)
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{ \[data-slot="trace-sweep"\] \{ display: none; \}/)
  })

  it('has no running row that repaints text on the main thread', () => {
    const using = sourceFiles(SRC).filter((path) => /(?<![-\w])shimmer(?![-\w])/.test(readFileSync(path, 'utf8')))
    expect(using.map((path) => path.slice(SRC.length + 1))).toEqual(['components/ui/attachment.tsx'])
  })
})

const claude = AgentInfo.parse({ id: 'claude', command: 'claude', args: [], envDropPatterns: [], strictMode: { via: 'agent-config' }, installed: true, capabilities: { promptCapabilities: { image: true } } })
const session: SessionView = {
  ...summary('s', 'S', 'idle', { agent: 'claude' }),
  configOptions: [ConfigOption.parse({ id: 'model', name: 'Model', category: 'model', source: 'config-option', type: 'select', currentValue: 'a', options: [{ value: 'a', name: 'A' }] })],
}

beforeEach(() => { stubObjectUrls() })
afterEach(() => { vi.unstubAllGlobals() })

describe('the composer while the user types', () => {
  it('does not render its toolbar again, and its frame has no :has() rule and no transition to repaint under a keystroke', async () => {
    render(
      <ApiProvider api={{ ...createMockApi(), listAgents: () => Promise.resolve([claude]) }}>
        <Composer session={session} usage={null} running={false} onSend={() => Promise.resolve()} onStop={() => undefined} />
      </ApiProvider>,
    )
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
    const field = screen.getByLabelText<HTMLTextAreaElement>('Message')
    fireEvent.change(field, { target: { value: 'a' } })
    const before = settingsRenders.count
    for (const value of ['ab', 'abc', 'abcd']) fireEvent.change(field, { target: { value } })
    expect(field.value).toBe('abcd')
    expect(settingsRenders.count - before).toBe(0)

    const frame = screen.getByTestId('composer').querySelector('[data-slot="input-group"]')
    expect([...(frame?.classList ?? [])].filter((name) => name.startsWith('has-[') || name.includes('group/input-group'))).toEqual([])
    expect(frame?.querySelectorAll('.group\\/input-group').length).toBe(0)
    expect(frame?.className.split(' ')).toContain('**:transition-none')
    expect((frame?.className ?? '').split(' ').filter((name) => /^transition(-|$)/.test(name))).toEqual([])
  })
})
