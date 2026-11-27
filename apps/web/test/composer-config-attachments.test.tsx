import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentInfo, ConfigOption } from '@mishu/protocol'
import type { SessionView } from '@mishu/protocol'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import { Composer } from '../src/components/Composer.tsx'
import type { ComposerProps } from '../src/components/Composer.tsx'
import { ApiProvider } from '../src/state/api-context.tsx'
import { paste, png, stubObjectUrls, summary } from './fixtures.ts'

vi.mock('../src/attachments/normalize.ts', async (importOriginal) => (await import('./fixtures.ts')).withPassThroughNormalize(await importOriginal<typeof import('../src/attachments/normalize.ts')>()))

const claude = AgentInfo.parse({ id: 'claude', command: 'claude', args: [], envDropPatterns: [], strictMode: { via: 'agent-config' }, installed: true, capabilities: { promptCapabilities: { image: true } } })

const session: SessionView = {
  ...summary('s', 'S', 'idle', { agent: 'claude' }),
  configOptions: [
    ConfigOption.parse({
      id: 'model', name: 'Model', category: 'model', source: 'config-option', type: 'select', currentValue: 'a',
      options: [{ value: 'a', name: 'A' }, { value: 'b', name: 'B' }],
    }),
  ],
}

function mount(api: Api, onConfig: NonNullable<ComposerProps['onConfig']>) {
  const onSend = vi.fn<ComposerProps['onSend']>(() => Promise.resolve())
  render(
    <ApiProvider api={api}>
      <Composer session={session} usage={null} running={false} onSend={onSend} onStop={() => undefined} onConfig={onConfig} />
    </ApiProvider>,
  )
  return { onSend }
}

beforeEach(() => { stubObjectUrls() })
afterEach(() => { vi.unstubAllGlobals() })

describe('the composer with config chips and attachments', () => {
  it('keeps the chips usable while a failed upload blocks Send', async () => {
    const uploadAttachment = vi.fn<Api['uploadAttachment']>(() => Promise.reject(new Error('too large')))
    const onConfig = vi.fn<NonNullable<ComposerProps['onConfig']>>(() => Promise.resolve())
    mount({ ...createMockApi(), listAgents: () => Promise.resolve([claude]), uploadAttachment }, onConfig)
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })

    paste([png('big.png')])
    await waitFor(() => { expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('failed') })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'hi' } })
    expect(screen.getByTestId<HTMLButtonElement>('send-button').disabled).toBe(true)

    fireEvent.click(screen.getByTestId('config-settings'))
    fireEvent.click(screen.getByTestId('config-row-model'))
    fireEvent.click(screen.getByTestId('config-value-b'))
    expect(onConfig.mock.calls).toEqual([['model', 'b']])
    expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('failed')
  })

  it('shows a refused change in the composer next to the tray and leaves the attachment alone', async () => {
    const uploadAttachment = vi.fn<Api['uploadAttachment']>(() => Promise.resolve({ id: 'a'.repeat(64), mimeType: 'image/png', bytes: 3 }))
    mount({ ...createMockApi(), listAgents: () => Promise.resolve([claude]), uploadAttachment }, () => Promise.reject(new Error('the agent said no')))
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('attach-button').disabled).toBe(false) })
    paste([png()])
    await waitFor(() => { expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('ready') })

    fireEvent.click(screen.getByTestId('config-settings'))
    fireEvent.click(screen.getByTestId('config-row-model'))
    fireEvent.click(screen.getByTestId('config-value-b'))

    expect((await screen.findByRole('alert')).textContent).toBe('Could not change Model: the agent said no')
    expect(screen.getByTestId('attachment').getAttribute('data-state')).toBe('ready')
    expect(screen.getByTestId<HTMLButtonElement>('send-button').disabled).toBe(false)
  })
})
