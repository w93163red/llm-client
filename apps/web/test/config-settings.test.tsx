import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ConfigOption } from '@mishu/protocol'
import type { ConfigChoice } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import { App } from '../src/components/App.tsx'
import { ConfigSettings } from '../src/components/ConfigSettings.tsx'
import { settingsSummary } from '../src/sessions/settingsSummary.ts'

const select = (id: string, category: string | undefined, current: string, values: string[], over: Record<string, unknown> = {}) =>
  ConfigOption.parse({ id, name: id, ...(category === undefined ? {} : { category }), source: 'config-option', type: 'select', currentValue: current, options: values.map((value) => ({ value, name: value.toUpperCase() })), ...over })

const OPTIONS = [
  select('model', 'model', 'a', ['a', 'b'], { name: 'Model' }),
  select('reasoning_effort', 'thought_level', 'high', ['low', 'high'], { name: 'Effort' }),
  ConfigOption.parse({ id: 'fast', name: 'Fast mode', category: 'model_config', source: 'config-option', type: 'boolean', currentValue: false }),
  select('collaboration_mode', 'collaboration_mode', 'default', ['default', 'plan'], { name: 'Collaboration' }),
]

function renderSettings(onChange?: (id: string, value: ConfigChoice) => Promise<void>, onFailure: (message: string | null) => void = () => undefined, options = OPTIONS) {
  return render(<ConfigSettings options={options} {...(onChange === undefined ? {} : { onChange })} onFailure={onFailure} />)
}

const openSettings = () => { fireEvent.click(screen.getByTestId('config-settings')) }

describe('ConfigSettings', () => {
  it('shows one control that names the model and the effort, and every option only inside its popover', () => {
    renderSettings(() => Promise.resolve())

    expect(screen.getByTestId('config-settings').textContent).toBe('A, HIGH')
    expect(screen.queryByTestId('config-popover')).toBeNull()
    expect(screen.queryByTestId('config-row-fast')).toBeNull()

    openSettings()

    expect([...screen.getByTestId('config-popover').querySelectorAll('[data-testid^="config-row-"]')].map((row) => row.getAttribute('data-testid'))).toEqual([
      'config-row-model',
      'config-row-reasoning_effort',
      'config-row-fast',
      'config-row-collaboration_mode',
    ])
    expect(screen.getByTestId('config-current-reasoning_effort').textContent).toBe('HIGH')
    expect(screen.getByTestId('config-row-reasoning_effort').dataset['category']).toBe('thought_level')
    expect(screen.getByTestId('config-current-collaboration_mode').textContent).toBe('DEFAULT')
    expect(screen.getByRole('switch', { name: 'Fast mode' }).getAttribute('aria-checked')).toBe('false')
  })

  it('sends the picked value for the option, and nothing when the current value is picked again', () => {
    const onChange = vi.fn<(id: string, value: ConfigChoice) => Promise<void>>(() => Promise.resolve())
    renderSettings(onChange)
    openSettings()

    fireEvent.click(screen.getByTestId('config-row-reasoning_effort'))
    fireEvent.click(screen.getByTestId('config-value-high'))
    fireEvent.click(screen.getByTestId('config-row-reasoning_effort'))
    fireEvent.click(screen.getByTestId('config-value-low'))

    expect(onChange.mock.calls).toEqual([['reasoning_effort', 'low']])
  })

  it('goes back to the list of options after a pick, so the next option can be changed without reopening', () => {
    renderSettings(() => Promise.resolve())
    openSettings()

    fireEvent.click(screen.getByTestId('config-row-model'))
    fireEvent.click(screen.getByTestId('config-value-b'))

    expect(screen.getByTestId('config-popover')).toBeTruthy()
    expect(screen.getByTestId('config-row-reasoning_effort')).toBeTruthy()
  })

  it('flips a boolean to the opposite value', () => {
    const onChange = vi.fn<(id: string, value: ConfigChoice) => Promise<void>>(() => Promise.resolve())
    renderSettings(onChange)
    openSettings()

    fireEvent.click(screen.getByRole('switch', { name: 'Fast mode' }))

    expect(onChange.mock.calls).toEqual([['fast', true]])
  })

  it('reports the failure of a change and clears it on the next one', async () => {
    const onFailure = vi.fn<(message: string | null) => void>()
    renderSettings(() => Promise.reject(new Error('the agent said no')), onFailure)
    openSettings()

    fireEvent.click(screen.getByTestId('config-row-model'))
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
    renderSettings(() => Promise.resolve(), () => undefined, [many, grouped])
    openSettings()

    fireEvent.click(screen.getByTestId('config-row-model'))
    fireEvent.change(screen.getByRole('combobox', { name: 'Search Model' }), { target: { value: 'v4' } })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['V4'])

    fireEvent.click(screen.getByTestId('settings-back'))
    fireEvent.click(screen.getByTestId('config-row-g'))
    expect(screen.queryByRole('combobox', { name: 'Search Grouped' })).toBeNull()
    const menu = within(screen.getByTestId('config-menu-g'))
    expect(menu.getAllByRole('group').map((g) => g.getAttribute('aria-labelledby')).map((id) => document.getElementById(id ?? '')?.textContent)).toEqual(['One', 'Two'])
  })

  it('shows nothing for an agent that advertised no options', () => {
    renderSettings(() => Promise.resolve(), () => undefined, [])

    expect(screen.queryByTestId('config-settings')).toBeNull()
  })

  it('is disabled when nothing can change the options, and disables the row of the option being changed', async () => {
    const { unmount } = renderSettings()
    expect(screen.getByTestId<HTMLButtonElement>('config-settings').disabled).toBe(true)
    unmount()

    let finish: () => void = () => undefined
    renderSettings(() => new Promise<void>((resolve) => { finish = resolve }))
    openSettings()
    fireEvent.click(screen.getByRole('switch', { name: 'Fast mode' }))
    expect(screen.getByTestId<HTMLButtonElement>('config-row-fast').disabled).toBe(true)
    expect(screen.getByTestId<HTMLButtonElement>('config-row-model').disabled).toBe(false)
    finish()
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>('config-row-fast').disabled).toBe(false) })
  })

  describe('keyboard', () => {
    it('Escape goes back from a list of values, then closes the popover and returns focus to the control', () => {
      renderSettings(() => Promise.resolve())
      openSettings()
      fireEvent.click(screen.getByTestId('config-row-model'))
      expect(screen.getByTestId('config-menu-model')).toBeTruthy()

      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByTestId('config-menu-model')).toBeNull()
      expect(document.activeElement).toBe(screen.getByTestId('config-row-model'))

      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByTestId('config-popover')).toBeNull()
      expect(document.activeElement).toBe(screen.getByTestId('config-settings'))
    })

    it('puts focus on the first option when it opens and moves it with the arrow keys, wrapping around', () => {
      renderSettings(() => Promise.resolve())
      openSettings()
      const popover = screen.getByTestId('config-popover')

      expect(document.activeElement).toBe(screen.getByTestId('config-row-model'))
      fireEvent.keyDown(popover, { key: 'ArrowDown' })
      expect(document.activeElement).toBe(screen.getByTestId('config-row-reasoning_effort'))
      fireEvent.keyDown(popover, { key: 'ArrowUp' })
      fireEvent.keyDown(popover, { key: 'ArrowUp' })
      expect(document.activeElement).toBe(screen.getByTestId('config-row-collaboration_mode'))
    })

    it('focuses the search box of a long list and the arrow keys then reach its values', () => {
      const many = select('model', 'model', 'v1', ['v1', 'v2', 'v3', 'v4', 'v5'], { name: 'Model' })
      renderSettings(() => Promise.resolve(), () => undefined, [many])
      openSettings()
      fireEvent.click(screen.getByTestId('config-row-model'))

      const search = screen.getByRole('combobox', { name: 'Search Model' })
      expect(document.activeElement).toBe(search)
      expect(screen.getByTestId('config-value-v1').getAttribute('aria-selected')).toBe('true')
      fireEvent.keyDown(search, { key: 'ArrowDown' })
      expect(screen.getByTestId('config-value-v2').getAttribute('aria-selected')).toBe('true')
      expect(search.getAttribute('aria-activedescendant')).toBe(screen.getByTestId('config-value-v2').id)
    })

    it('closes on a press outside', () => {
      renderSettings(() => Promise.resolve())
      openSettings()

      fireEvent.pointerDown(document.body)

      expect(screen.queryByTestId('config-popover')).toBeNull()
    })
  })
})

describe('settingsSummary', () => {
  it('joins the model and the effort found by category, whatever their ids are', () => {
    expect(settingsSummary(OPTIONS)).toBe('A, HIGH')
    expect(settingsSummary([OPTIONS[1] ?? OPTIONS[0] ?? select('x', undefined, 'a', ['a'])])).toBe('HIGH')
  })

  it('says Settings when the agent has neither a model nor an effort', () => {
    expect(settingsSummary([select('collaboration_mode', 'collaboration_mode', 'default', ['default'])])).toBe('Settings')
  })
})

describe('the composer of a session', () => {
  it('shows the model and effort on the control and changes the effort through the popover, showing what the server confirmed', async () => {
    render(<App api={createMockApi()} />)

    fireEvent.click(await screen.findByText('Fix flaky retry test', { selector: '[data-testid="session-row"] *' }))
    await waitFor(() => { expect(screen.getByTestId('config-settings').textContent).toContain('High') })
    fireEvent.click(screen.getByTestId('config-settings'))
    fireEvent.click(screen.getByTestId('config-row-effort'))
    fireEvent.click(screen.getByTestId('config-value-low'))

    await waitFor(() => { expect(screen.getByTestId('config-settings').textContent).toContain('Low') })
    expect(screen.getByTestId('config-current-effort').textContent).toBe('Low')
  })
})
