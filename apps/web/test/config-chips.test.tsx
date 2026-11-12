import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ConfigOption } from '@mishu/protocol'
import type { ConfigChoice } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import { ConfigChips } from '../src/components/ConfigChips.tsx'

const select = (id: string, category: string | undefined, current: string, values: string[], over: Record<string, unknown> = {}) =>
  ConfigOption.parse({ id, name: id, ...(category === undefined ? {} : { category }), source: 'config-option', type: 'select', currentValue: current, options: values.map((value) => ({ value, name: value.toUpperCase() })), ...over })

const OPTIONS = [
  select('model', 'model', 'a', ['a', 'b'], { name: 'Model' }),
  select('reasoning_effort', 'thought_level', 'high', ['low', 'high'], { name: 'Effort' }),
  ConfigOption.parse({ id: 'fast', name: 'Fast mode', category: 'model_config', source: 'config-option', type: 'boolean', currentValue: false }),
  select('collaboration_mode', 'collaboration_mode', 'default', ['default', 'plan'], { name: 'Collaboration' }),
]

function renderChips(onChange?: (id: string, value: ConfigChoice) => Promise<void>, onFailure: (message: string | null) => void = () => undefined, options = OPTIONS) {
  return render(<ConfigChips options={options} {...(onChange === undefined ? {} : { onChange })} onFailure={onFailure} />)
}

describe('ConfigChips', () => {
  it('shows one chip per option in the agent order, whatever the ids are, with a switch for a boolean', () => {
    renderChips(() => Promise.resolve())

    expect([...screen.getByTestId('config-chips').querySelectorAll('[data-testid^="config-chip-"]')].map((chip) => chip.getAttribute('data-testid'))).toEqual([
      'config-chip-model',
      'config-chip-reasoning_effort',
      'config-chip-fast',
      'config-chip-collaboration_mode',
    ])
    expect(screen.getByTestId('config-chip-model').textContent).toBe('A')
    expect(screen.getByTestId('config-chip-reasoning_effort').textContent).toBe('HIGH')
    expect(screen.getByTestId('config-chip-reasoning_effort').dataset['category']).toBe('thought_level')
    expect(screen.getByTestId('config-chip-collaboration_mode').textContent).toBe('DEFAULT')
    expect(screen.getByRole('switch', { name: 'Fast mode' }).getAttribute('aria-checked')).toBe('false')
  })

  it('sends the picked value for the option, and nothing when the current value is picked again', () => {
    const onChange = vi.fn<(id: string, value: ConfigChoice) => Promise<void>>(() => Promise.resolve())
    renderChips(onChange)

    fireEvent.click(screen.getByTestId('config-chip-reasoning_effort'))
    fireEvent.click(screen.getByTestId('config-value-high'))
    fireEvent.click(screen.getByTestId('config-chip-reasoning_effort'))
    fireEvent.click(screen.getByTestId('config-value-low'))

    expect(onChange.mock.calls).toEqual([['reasoning_effort', 'low']])
  })

  it('flips a boolean to the opposite value', () => {
    const onChange = vi.fn<(id: string, value: ConfigChoice) => Promise<void>>(() => Promise.resolve())
    renderChips(onChange)

    fireEvent.click(screen.getByRole('switch', { name: 'Fast mode' }))

    expect(onChange.mock.calls).toEqual([['fast', true]])
  })

  it('reports the failure of a change and clears it on the next one', async () => {
    const onFailure = vi.fn<(message: string | null) => void>()
    renderChips(() => Promise.reject(new Error('the agent said no')), onFailure)

    fireEvent.click(screen.getByTestId('config-chip-model'))
    fireEvent.click(screen.getByTestId('config-value-b'))

    await waitFor(() => { expect(onFailure).toHaveBeenLastCalledWith('Could not change Model: the agent said no') })
    expect(onFailure.mock.calls[0]).toEqual([null])
  })

  it('searches a list of five or more values, and shows groups as sections', () => {
    const many = select('model', 'model', 'v1', ['v1', 'v2', 'v3', 'v4', 'v5'], { name: 'Model' })
    const grouped = ConfigOption.parse({
      id: 'g', name: 'Grouped', source: 'config-option', type: 'select', currentValue: 'x',
      options: [{ group: 'One', name: 'One', options: [{ value: 'x', name: 'Ex' }] }, { group: 'Two', name: 'Two', options: [{ value: 'y', name: 'Why' }] }],
    })
    renderChips(() => Promise.resolve(), () => undefined, [many, grouped])

    fireEvent.click(screen.getByTestId('config-chip-model'))
    fireEvent.change(screen.getByRole('textbox', { name: 'Search Model' }), { target: { value: 'v4' } })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['V4'])

    fireEvent.click(screen.getByTestId('config-chip-g'))
    expect(screen.queryByRole('textbox', { name: 'Search Grouped' })).toBeNull()
    expect(within(screen.getByTestId('config-menu-g')).getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['One', 'Two'])
  })

  it('shows nothing for an agent that advertised no options', () => {
    renderChips(() => Promise.resolve(), () => undefined, [])

    expect(screen.queryByTestId('config-chips')).toBeNull()
  })
})

describe('the composer of a session', () => {
  it('changes the effort through the chips and shows what the server confirmed', async () => {
    render(<App api={createMockApi()} />)

    fireEvent.click(await screen.findByText('Fix flaky retry test', { selector: '[data-testid="session-row"] *' }))
    expect((await screen.findByTestId('config-chip-effort')).textContent).toBe('High')
    fireEvent.click(screen.getByTestId('config-chip-effort'))
    fireEvent.click(screen.getByTestId('config-value-low'))

    await waitFor(() => { expect(screen.getByTestId('config-chip-effort').textContent).toBe('Low') })
  })
})
