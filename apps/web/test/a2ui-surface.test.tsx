import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MessageProcessor } from '@a2ui/web_core'
import type { A2uiAction, ActionSummary, UiMessage } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import type { Api } from '../src/api/client.ts'
import { UiSurface } from '../src/a2ui/UiSurface.tsx'
import type { UiBlock } from '../src/conversation/reducer.ts'
import { ApiProvider } from '../src/state/api-context.tsx'

const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'

const create: UiMessage = { version: '1.0', createSurface: { surfaceId: 'form', catalogId: CATALOG } }

const components: UiMessage = {
  version: '1.0',
  updateComponents: {
    surfaceId: 'form',
    components: [
      { id: 'root', component: 'Card', child: 'column' },
      { id: 'column', component: 'Column', children: ['title', 'name', 'flavour', 'send'] },
      { id: 'title', component: 'Text', text: '**Order** a cone' },
      { id: 'name', component: 'TextField', label: 'Your name', value: { '@path': '/name' } },
      {
        id: 'flavour',
        component: 'ChoicePicker',
        label: 'Flavour',
        variant: 'mutuallyExclusive',
        options: [{ label: 'Vanilla', value: 'v' }, { label: 'Mint', value: 'm' }],
        value: { '@path': '/flavour' },
      },
      { id: 'sendLabel', component: 'Text', text: 'Order now' },
      {
        id: 'send',
        component: 'Button',
        variant: 'primary',
        child: 'sendLabel',
        action: { event: { name: 'order', context: { name: { '@path': '/name' }, flavour: { '@path': '/flavour' } } } },
      },
    ],
  },
}

const block = (messages: UiMessage[], deleted = false): UiBlock => ({ type: 'ui', since: 1, surfaceId: 'form', messages, placement: 'inline', deleted })

function view(ui: UiBlock, a2uiAction: Api['a2uiAction'] = () => Promise.resolve({ ok: true })) {
  const api = { ...createMockApi(), a2uiAction }
  const ui$ = (current: UiBlock) => (
    <ApiProvider api={api}>
      <UiSurface block={current} sessionId="s1" />
    </ApiProvider>
  )
  const result = render(ui$(ui))
  return { ...result, update: (next: UiBlock) => { result.rerender(ui$(next)) } }
}

describe('an A2UI surface in the transcript', () => {
  it('renders the components, types into a field, picks a choice and sends the resolved context on click', async () => {
    const sent: [string, A2uiAction, ActionSummary | undefined][] = []
    view(block([create, components]), (sessionId, action, summary) => {
      sent.push([sessionId, action, summary])
      return Promise.resolve({ ok: true })
    })

    const surface = await screen.findByTestId('a2ui-surface')
    await waitFor(() => { expect(surface.querySelector('a2ui-basic-textfield input')).not.toBeNull() })
    expect(surface.querySelector('strong')?.textContent).toBe('Order')

    const input = surface.querySelector('input[type="text"]')
    if (!(input instanceof HTMLInputElement)) throw new Error('the text field did not render an input')
    fireEvent.input(input, { target: { value: 'Ling' } })
    const mint = [...surface.querySelectorAll('a2ui-choicepicker label')].find((label) => label.textContent.includes('Mint'))
    const radio = mint?.querySelector('input')
    if (!(radio instanceof HTMLInputElement)) throw new Error('the choice picker did not render Mint')
    fireEvent.click(radio)
    const button = [...surface.querySelectorAll('button')].find((candidate) => candidate.textContent.includes('Order now'))
    if (button === undefined) throw new Error('the button did not render')
    fireEvent.click(button)

    await waitFor(() => { expect(sent).toHaveLength(1) })
    expect(sent[0]).toEqual([
      's1',
      { name: 'order', surfaceId: 'form', sourceComponentId: 'send', context: { name: 'Ling', flavour: ['m'] } },
      { label: 'Order now', fields: [{ label: 'Your name', value: 'Ling' }, { label: 'Flavour', value: 'Mint' }] },
    ])
    await waitFor(() => { expect(screen.getByTestId('a2ui-status').textContent).toBe('Sent to the agent') })
    expect(screen.getByTestId('a2ui-surface')).toBeTruthy()
  })

  it('shows the error text when the request fails and keeps the surface usable', async () => {
    const send = vi.fn<Api['a2uiAction']>(() => Promise.reject(new Error('the agent is gone')))
    view(block([create, components]), send)
    const surface = await screen.findByTestId('a2ui-surface')
    await waitFor(() => { expect(surface.querySelector('button')).not.toBeNull() })
    fireEvent.click(surface.querySelector('button') as HTMLButtonElement)

    await waitFor(() => { expect(screen.getByTestId('a2ui-status').textContent).toBe('the agent is gone') })
    fireEvent.click(surface.querySelector('button') as HTMLButtonElement)
    await waitFor(() => { expect(send).toHaveBeenCalledTimes(2) })
  })

  it('feeds only the new messages when the block grows, so typed input survives an update', async () => {
    const { update } = view(block([create, components]))
    const surface = await screen.findByTestId('a2ui-surface')
    await waitFor(() => { expect(surface.querySelector('input[type="text"]')).not.toBeNull() })
    fireEvent.input(surface.querySelector('input[type="text"]') as HTMLInputElement, { target: { value: 'Ling' } })

    update(block([create, components, { version: '1.0', updateComponents: { surfaceId: 'form', components: [{ id: 'title', component: 'Text', text: 'Changed title' }] } }]))

    await waitFor(() => { expect(surface.textContent).toContain('Changed title') })
    expect((surface.querySelector('input[type="text"]') as HTMLInputElement).value).toBe('Ling')
    expect(screen.queryByTestId('a2ui-problem')).toBeNull()
  })

  it('names the problem in an inline line when a batch is rejected, instead of crashing', async () => {
    view(block([create, { version: '1.0', updateComponents: { surfaceId: 'form', components: [{ id: 'bad-id', component: 'Text', text: 'x' }] } }]))
    const problem = await screen.findByTestId('a2ui-problem')
    expect(problem.textContent).toContain('could not be shown')
    expect(problem.textContent.length).toBeGreaterThan('This interface could not be shown completely: '.length)
  })

  it('disposes its processor when it unmounts', async () => {
    const dispose = vi.spyOn(MessageProcessor.prototype, 'dispose')
    const { unmount } = view(block([create, components]))
    await screen.findByTestId('a2ui-surface')
    expect(dispose).not.toHaveBeenCalled()

    unmount()

    expect(dispose).toHaveBeenCalledOnce()
    dispose.mockRestore()
  })

  it('renders nothing once the surface is deleted', async () => {
    const { update } = view(block([create, components]))
    await screen.findByTestId('a2ui-surface')
    update(block([create, components, { version: '1.0', deleteSurface: { surfaceId: 'form' } }], true))
    await waitFor(() => { expect(screen.queryByTestId('a2ui-block')).toBeNull() })
  })
})
