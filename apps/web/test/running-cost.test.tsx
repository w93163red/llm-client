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
  it('carries its own text for the sweep and none for a title that is not plain text', () => {
    render(
      <Trace>
        <TraceLine status="running"><TraceTitle>Run tests</TraceTitle></TraceLine>
        <TraceLine status="running"><TraceTitle>{12}</TraceTitle></TraceLine>
        <TraceLine status="running"><TraceTitle><b>Run</b> tests</TraceTitle></TraceLine>
      </Trace>,
    )
    expect([...document.querySelectorAll('[data-slot="trace-title"]')].map((title) => title.getAttribute('data-text'))).toEqual(['Run tests', '12', null])
  })

  it('sweeps by a property the compositor animates, in both layers and under reduced motion', () => {
    const rule = (selector: string) => css.slice(css.indexOf(selector))
    const running = css.match(/\[data-slot="trace-line"\]\[data-status="running"\] > \[data-slot="trace-title"\]\[data-text\]::after \{[^}]*\}/g) ?? []
    expect(running.length).toBeGreaterThan(0)
    for (const name of ['trace-sweep-wide', 'trace-sweep-narrow']) {
      const body = rule(`@keyframes ${name}`).match(/@keyframes [\w-]+ \{(.*)\}/)?.[1] ?? ''
      expect([...body.matchAll(/([\w-]+):/g)].map((match) => match[1])).toEqual(['clip-path', 'clip-path'])
    }
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{[^@]*content: none; animation: none;/)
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
  it('does not render its toolbar again, and has no :has() rule on its frame', async () => {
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
  })
})
